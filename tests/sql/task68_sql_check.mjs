// Task 68: runs docs/Task68_Schema_Changes.sql on a throwaway in-memory Postgres (PGlite) and
// checks every rule. It can never touch Supabase: no connection string, no .env, no network code.
//
// PGlite is not a dependency of this project. Install it in any folder outside the repo:
//     npm install @electric-sql/pglite
// Then, from the repo root (PGLITE_DIR = the folder where you ran npm install):
//     PGLITE_DIR=C:/some/folder node tests/sql/task68_sql_check.mjs            the checks
//     PGLITE_DIR=C:/some/folder node tests/sql/task68_sql_check.mjs --mutate   break each rule in turn
//     (--mutate=1/4 to --mutate=4/4 run a quarter each)
//
// Not covered: two calls at the very same moment (PGlite has one connection; the unique indexes
// that decide it are checked directly) and Supabase itself (its Storage service checks the size
// and type limits of the bucket).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
if (!process.env.PGLITE_DIR) {
  console.error('Set PGLITE_DIR to the folder where @electric-sql/pglite is installed.');
  process.exit(2);
}
const { PGlite } = await import(
  pathToFileURL(join(process.env.PGLITE_DIR, 'node_modules/@electric-sql/pglite/dist/index.js')).href
);
const read = (p) => readFileSync(join(here, p), 'utf8').replace(/\r\n/g, '\n');
const BASE = read('task68_base.sql');
const FILE = read('../../docs/Task68_Schema_Changes.sql');
const between = (a, b) => FILE.slice(FILE.indexOf(a), FILE.indexOf(b));
const CHECKS_A = between('-- A1.', '-- PART B.');
const CHANGE = between('BEGIN;\n', '-- PART C.');
const CHECKS_C = between('-- C1.', '-- C3.');
const start = FILE.indexOf('/*\nDO $$');
const SELF_TEST = FILE.slice(start + 3, FILE.indexOf('*/', start));
const ROLLBACK = FILE.slice(FILE.indexOf('-- BEGIN;', FILE.indexOf('-- PART D.'))).replace(/^-- ?/gm, '');

const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const USERS = { staff: U(1), asha: U(2), ben: U(3), nobody: U(4) };
const SEED = `
INSERT INTO auth.users VALUES ${Object.entries(USERS).map(([n, id]) => `('${id}', '${n}@example.test')`).join(', ')};
INSERT INTO "Staff_User" VALUES ('${USERS.staff}');
INSERT INTO "Customer" ("FirstName", "LastName", "Email", "AuthUserID") VALUES
  ('Asha', 'Ram', 'a@example.test', '${USERS.asha}'), ('Ben', 'Li', 'b@example.test', '${USERS.ben}');
INSERT INTO "Brand" ("Brand_Name") VALUES ('Yamaha');
INSERT INTO "Model" ("Description", "Brand_Brand_ID") VALUES ('MT-07', 1);
INSERT INTO "Stock" ("QOH") VALUES (5);
`;

const DENIED = (f) => `permission denied for function ${f}`;
const names = 'create_bike_reservation cancel_bike_reservation finalize_online_order record_online_bill_payment'.split(' ');

async function run(change, verbose) {
  const db = await PGlite.create();
  const failed = [];
  let count = 0;
  let seq = 0;
  const eq = (name, got, want) => {
    count += 1;
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) failed.push(name);
    if (verbose) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`}`);
  };
  const one = async (sql) => Object.values((await db.query(sql)).rows[0] ?? {})[0];
  const all = async (sql) => (await db.query(sql)).rows;
  /** Rows as a Supabase role and user, or the error message. */
  const rowsAs = async (role, user, sql) => {
    await db.exec(`SET request.jwt.claims = '${user ? JSON.stringify({ sub: USERS[user] }) : ''}'; SET ROLE ${role};`);
    try {
      return (await db.query(sql)).rows;
    } catch (e) {
      return e.message;
    } finally {
      await db.exec(`RESET ROLE; SET request.jwt.claims = '';`);
    }
  };
  const as = async (role, user, sql) => {
    const r = await rowsAs(role, user, sql);
    return typeof r === 'string' ? r : (Object.values(r[0] ?? {})[0] ?? null);
  };
  const user = (who, sql) => as('authenticated', who, sql);
  const hook = (sql) => as('service_role', null, sql);

  const bike = (status = 'Available', price = 10000) =>
    one(`INSERT INTO "New_MotorBike" ("Status", "Model_Model_No", "Year", "Color_Color", "Price") VALUES ('${status}', 1, 2026, 'Blue', ${price}) RETURNING "NB_ID"`);
  const upload = async (who, { folder = USERS[who], type = 'application/pdf', bucket = 'reservation-documents' } = {}) => {
    const name = `${folder}/${++seq}.pdf`;
    const r = await rowsAs('authenticated', who, `INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('${bucket}', '${name}', '{"mimetype": "${type}"}')`);
    return typeof r === 'string' ? r : name;
  };
  const apply = async (who, id, a, b) =>
    user(who, `SELECT submit_reservation_application(${id}, '${a ?? (await upload(who))}', '${b ?? (await upload(who))}')`);
  const approve = async (app) => (await user('staff', `SELECT approve_reservation_application(${app}) IS NOT NULL`));
  const reject = (app, why = 'Documents not readable', who = 'staff') => user(who, `SELECT reject_reservation_application(${app}, '${why}')`);
  const late = (app, col) => db.exec(`UPDATE "Reservation_Application" SET "${col}" = now() - interval '1 second' WHERE "ApplicationID" = ${app}`);
  /** Starts the deposit: the order id, or the error message. */
  const start = async (who, id) => {
    const r = await user(who, `SELECT create_bike_reservation(${id})`);
    if (typeof r === 'string') return r;
    await user(who, `SELECT attach_checkout_session(${r.order_id}, 'cs_${r.order_id}')`);
    return r.order_id;
  };
  const payDeposit = (order, pi = `pi_dep_${order}`) => hook(`SELECT finalize_online_order(${order}, 'cs_${order}', '${pi}')`);
  const payBalance = (order, amount, pi) => hook(`SELECT record_online_bill_payment('Reservation', ${order}, ${amount}, '${pi}')`);
  const cash = (sale, amount) =>
    db.exec(`INSERT INTO "Payment" ("PaymentDate", "AmountPaid", "PaymentMethod", "PaymentType", "Sale_SaleID") VALUES ('2026-12-24', ${amount}, 'Cash', 'Instalment', ${sale})`);
  const saleOf = (order) => one(`SELECT "Sale_SaleID" FROM "Online_Order" WHERE "OrderID" = ${order}`);
  const orderStatus = (order) => one(`SELECT "Status" FROM "Online_Order" WHERE "OrderID" = ${order}`);
  const bikeStatus = (id) => one(`SELECT "Status" FROM "New_MotorBike" WHERE "NB_ID" = ${id}`);
  const inCatalogue = async (id, who = null) => Number(await as(who ? 'authenticated' : 'anon', who, `SELECT COUNT(*) FROM catalog_bikes WHERE bike_id = ${id}`));
  const mine = (who, app) => user(who, `SELECT status FROM my_reservation_applications WHERE application_id = ${app}`);
  const handover = (order, how, who = 'asha', rest = `'Royal Road', 'Curepipe', '74000', '5700 0000'`) =>
    user(who, `SELECT set_my_reservation_handover(${order}, '${how}'${rest ? `, ${rest}` : ''})`);
  /** A reservation with its deposit paid. */
  const reserved = async (who = 'asha', price = 10000) => {
    const id = await bike('Available', price);
    const app = await apply(who, id);
    await approve(app);
    const order = await start(who, id);
    return { id, app, order, paid: await payDeposit(order) };
  };

  try {
    await db.exec(BASE);
    await db.exec(SEED);
    const before = await all(`SELECT proname, prosrc FROM pg_proc WHERE proname IN ('${names.join("','")}') ORDER BY 1`);
    const viewBefore = await one(`SELECT pg_get_viewdef('catalog_bikes'::regclass)`);

    // Reservations of today, made before the change: one paid, two on the payment page.
    const oldPaid = await bike();
    const oldPaidOrder = await start('asha', oldPaid);
    await payDeposit(oldPaidOrder);
    const oldPending = await bike();
    const oldPendingOrder = await start('asha', oldPending);
    const oldLate = await bike();
    const oldLateOrder = await start('asha', oldLate);

    const a = await db.exec(CHECKS_A);
    eq('A1: the saved copies are recognised', [a[0].rows.length, a[0].rows.every((r) => r.exists && r.same_as_saved)], [7, true]);
    eq('A5: today a reservation is pickup only', /'Pickup'/.test(a[4].rows.find((r) => r.conname === 'Online_Order_Reservation_check').definition), true);
    eq('A8: all rights present', Object.values(a[7].rows[0]).every((v) => v === true), true);
    eq('A10: no name exists yet', a[9].rows, []);
    await db.exec(change);
    await db.exec(change); // safe to run again

    // Applying and holding.
    const b1 = await bike();
    const app1 = await apply('asha', b1);
    eq('apply: a number comes back', typeof app1, 'number');
    eq('apply: three days to decide', await one(`SELECT "DecideBy" = "SubmittedAt" + interval '3 days' FROM "Reservation_Application" WHERE "ApplicationID" = ${app1}`), true);
    eq('held bike is hidden from everybody', [await inCatalogue(b1), await inCatalogue(b1, 'ben'), await inCatalogue(b1, 'asha')], [0, 0, 0]);
    eq('held bike is not counted for its model', Number(await as('anon', null, 'SELECT units_available FROM catalog_bike_models WHERE model_id = 1')), await inCatalogue(oldPending) + await inCatalogue(oldLate));
    eq('second customer, same bike: refused', await apply('ben', b1), 'BIKE_ON_HOLD');
    const b2 = await bike();
    eq('same customer, second bike: refused', await apply('asha', b2), 'ALREADY_APPLIED');
    eq('same customer, same bike: refused', await apply('asha', b1), 'ALREADY_APPLIED');
    for (const [label, c, k] of [['bike', 2, b1], ['customer', 1, b2]]) {
      eq(`at the same moment: the index allows one per ${label}`,
        await db.exec(`INSERT INTO "Reservation_Application" ("Customer_CustomerID", "New_MotorBike_NB_ID", "ProofOfAddressPath", "BankStatementPath", "DecideBy") VALUES (${c}, ${k}, 'x', 'y', now())`).then(() => 'accepted', (e) => e.message.includes(`one_open_per_${label}`)), true);
    }
    eq('apply: no customer profile', await apply('nobody', b2, 'x', 'y'), 'NO_PROFILE');
    eq('apply: unknown bike', await apply('ben', 9999), 'BIKE_NOT_FOUND');
    eq('apply: sold bike', await apply('ben', await bike('Sold')), 'BIKE_UNAVAILABLE');
    eq('apply: bike without a price', await apply('ben', await bike('Available', 0)), 'INVALID_PRICE');
    eq('apply: somebody is paying under the old rules', await apply('ben', oldPending), 'BIKE_ON_HOLD');
    eq('anonymous cannot apply', await as('anon', null, `SELECT submit_reservation_application(${b2}, 'x', 'y')`), DENIED('submit_reservation_application'));

    // Documents.
    const bensFile = await upload('ben');
    const ashasFile = await one(`SELECT "BankStatementPath" FROM "Reservation_Application" WHERE "ApplicationID" = ${app1}`);
    const rls = 'new row violates row-level security policy for table "objects"';
    eq('documents: the same file twice', await apply('ben', b2, bensFile, bensFile), 'INVALID_DOCUMENT');
    eq("documents: another customer's file", await apply('ben', b2, bensFile, ashasFile), 'INVALID_DOCUMENT');
    eq('documents: a file that was never uploaded', await apply('ben', b2, bensFile, `${USERS.ben}/none.pdf`), 'INVALID_DOCUMENT');
    eq('documents: not a PDF', await apply('ben', b2, bensFile, await upload('ben', { type: 'image/png' })), 'INVALID_DOCUMENT');
    eq('documents: none', await user('ben', `SELECT submit_reservation_application(${b2}, NULL, '${bensFile}')`), 'INVALID_DOCUMENT');
    eq("upload into another customer's folder", await upload('ben', { folder: USERS.asha }), rls);
    eq('upload without a customer profile', await upload('nobody'), rls);
    eq('upload into another bucket', await upload('ben', { bucket: 'other' }), rls);
    const sees = async (who, name) => Number(await user(who, `SELECT COUNT(*) FROM storage.objects WHERE name = '${name}'`));
    eq('read: own yes, other customer no, staff yes', [await sees('asha', ashasFile), await sees('ben', ashasFile), await sees('staff', ashasFile)], [1, 0, 1]);
    eq('read: anonymous no', Number(await as('anon', null, 'SELECT COUNT(*) FROM storage.objects')), 0);
    for (const who of ['asha', 'ben']) {
      await user(who, `UPDATE storage.objects SET metadata = '{}' WHERE name = '${ashasFile}'`);
      await user(who, `DELETE FROM storage.objects WHERE name = '${ashasFile}'`);
    }
    eq('nobody can change or delete a document', await one(`SELECT metadata ->> 'mimetype' FROM storage.objects WHERE name = '${ashasFile}'`), 'application/pdf');
    eq('the bucket: private, 4 MB, PDF', await all(`SELECT public, file_size_limit::int AS size, allowed_mime_types AS types FROM storage.buckets WHERE id = 'reservation-documents'`),
      [{ public: false, size: 4194304, types: ['application/pdf'] }]);

    // Deciding.
    eq('deposit while pending: refused', await start('asha', b1), 'APPROVAL_REQUIRED');
    eq('deposit by somebody else: refused', await start('ben', b1), 'APPROVAL_REQUIRED');
    eq('deposit on a free bike without applying: refused', await start('ben', b2), 'APPROVAL_REQUIRED');
    for (const who of ['asha', 'nobody']) {
      eq(`${who} cannot decide or list`, [await user(who, `SELECT approve_reservation_application(${app1})`), await reject(app1, 'Not good', who),
        await user(who, 'SELECT COUNT(*) FROM list_reservation_applications()'), await user(who, 'SELECT COUNT(*) FROM reservation_refunds(1)')], Array(4).fill('NOT_STAFF'));
    }
    eq('table: staff read it, customers see nothing, nobody writes',
      [Number(await user('staff', 'SELECT COUNT(*) FROM "Reservation_Application"')) > 0, Number(await user('asha', 'SELECT COUNT(*) FROM "Reservation_Application"')),
        await user('staff', `UPDATE "Reservation_Application" SET "Status" = 'Approved'`), await user('asha', 'SELECT COUNT(*) FROM reservation_holds')],
      [true, 0, 'permission denied for table Reservation_Application', 'permission denied for view reservation_holds']);
    eq('approve', await approve(app1), true);
    eq('approve: 48 hours to pay', await one(`SELECT "PayBy" = "ReviewedAt" + interval '48 hours' FROM "Reservation_Application" WHERE "ApplicationID" = ${app1}`), true);
    eq('decide twice', [await approve(app1), await reject(app1)], ['NOT_PENDING', 'NOT_PENDING']);
    eq('decide an unknown one', [await approve(9999), await reject(9999)], ['APPLICATION_NOT_FOUND', 'APPLICATION_NOT_FOUND']);
    eq('deposit on the approval of somebody else: refused', await start('ben', b1), 'APPROVAL_REQUIRED');
    eq('approved bike stays hidden', await inCatalogue(b1), 0);
    eq('own list: status and price, only own rows', [await rowsAs('authenticated', 'asha', `SELECT status, bike_description, bike_price::int AS p, order_id FROM my_reservation_applications`), await rowsAs('authenticated', 'ben', 'SELECT * FROM my_reservation_applications')],
      [[{ status: 'Approved', bike_description: 'Yamaha MT-07 2026 Blue', p: 10000, order_id: null }], []]);
    eq('staff list', (await rowsAs('authenticated', 'staff', `SELECT status, customer_name, bike_id, bank_statement_path = '${ashasFile}' AS path FROM list_reservation_applications() WHERE application_id = ${app1}`)),
      [{ status: 'Approved', customer_name: 'Asha Ram', bike_id: b1, path: true }]);

    // Rejecting.
    const b3 = await bike();
    const app3 = await apply('ben', b3);
    eq('reject needs a reason', [await reject(app3, ' no '), await reject(app3, 'x'.repeat(256))], ['INVALID_REASON', 'INVALID_REASON']);
    eq('reject', [await reject(app3), await mine('ben', app3), await inCatalogue(b3)], [true, 'Rejected', 1]);
    eq('deposit after rejection: refused', await start('ben', b3), 'APPROVAL_REQUIRED');
    eq('approve after rejection: refused', await approve(app3), 'NOT_PENDING');

    // Three days pass without a decision.
    const app4 = await apply('ben', b3);
    await late(app4, 'DecideBy');
    eq('undecided after 3 days: expired, bike shown again', [await mine('ben', app4), await inCatalogue(b3)], ['Expired', 1]);
    eq('approval or rejection after 3 days: refused', [await approve(app4), await reject(app4)], ['APPLICATION_EXPIRED', 'APPLICATION_EXPIRED']);
    const app5 = await apply('ben', b3);
    eq('the customer can apply again, and the old one is closed', [typeof app5, await one(`SELECT "Status" FROM "Reservation_Application" WHERE "ApplicationID" = ${app4}`), await approve(app4)], ['number', 'Expired', 'APPLICATION_EXPIRED']);

    // 48 hours pass without a deposit.
    await approve(app5);
    const o5 = await start('ben', b3);
    eq('deposit page opens after approval', typeof o5, 'number');
    await late(app5, 'PayBy');
    eq('after 48 hours: refused, expired, shown again', [await start('ben', b3), await mine('ben', app5), await inCatalogue(b3)], ['APPROVAL_REQUIRED', 'Expired', 1]);
    eq('paid just too late: refunded, nothing sold', [await payDeposit(o5), await orderStatus(o5), await bikeStatus(b3), Number(await one(`SELECT COUNT(*) FROM "Payment" WHERE "StripePaymentIntentID" = 'pi_dep_${o5}'`))], ['refund_required', 'Cancelled', 'Available', 0]);
    eq('the same event again: refund, never recorded', await payDeposit(o5), 'refund_required');

    // Paid in time.
    const o1a = await start('asha', b1);
    const o1 = await start('asha', b1);
    eq('a second try replaces the first', [await orderStatus(o1a), await payDeposit(o1a)], ['Cancelled', 'refund_required']);
    eq('deposit in time', [await payDeposit(o1), await orderStatus(o1), await bikeStatus(b1), await mine('asha', app1)], ['paid', 'Paid', 'Sold', 'Paid']);
    eq('deposit event twice', await payDeposit(o1), 'already_paid');
    eq('a customer with a paid one can apply again', typeof (await apply('asha', b2)), 'number');

    // Sold at the counter while the customer has an approval.
    const b6 = await bike();
    const app6 = await apply('ben', b6);
    await db.exec(`UPDATE "New_MotorBike" SET "Status" = 'Sold' WHERE "NB_ID" = ${b6}`);
    eq('approve a bike that was sold: refused', await approve(app6), 'BIKE_UNAVAILABLE');
    await db.exec(`UPDATE "New_MotorBike" SET "Status" = 'Available' WHERE "NB_ID" = ${b6}`);
    await approve(app6);
    const o6 = await start('ben', b6);
    await db.exec(`UPDATE "New_MotorBike" SET "Status" = 'Sold' WHERE "NB_ID" = ${b6}`);
    eq('deposit for a bike that was sold: refunded', await payDeposit(o6), 'refund_required');
    await late(app6, 'PayBy');

    // Reservations from before the change.
    eq('old paid reservation: bill', await user('asha', `SELECT get_my_reservation_bill(${oldPaidOrder}) - 'payments'`), { paid: 1000, total: 10000, status: 'Paid', balance: 9000, payable: true, order_id: oldPaidOrder, min_amount: 500 });
    eq('old unpaid reservation can still be paid', [await payDeposit(oldPendingOrder), await bikeStatus(oldPending)], ['paid', 'Sold']);
    await db.exec(`UPDATE "Online_Order" SET "Date_Created" = now() - interval '1 hour' WHERE "OrderID" = ${oldLateOrder}`);
    await db.exec(`ALTER TABLE "Online_Order" DISABLE TRIGGER audit_online_order; UPDATE "Online_Order" SET "Date_Created" = now() - interval '1 hour' WHERE "OrderID" = ${oldLateOrder}; ALTER TABLE "Online_Order" ENABLE TRIGGER audit_online_order;`);
    eq('old unpaid reservation, bike now held by another: refunded', [typeof (await apply('ben', oldLate)), await payDeposit(oldLateOrder), await bikeStatus(oldLate)], ['number', 'refund_required', 'Available']);

    // The balance, in two online payments.
    const bill = (order, who = 'asha') => user(who, `SELECT get_my_reservation_bill(${order})`);
    eq("bill: another customer's reservation, unknown one, unpaid one", [await bill(o1, 'ben'), await bill(9999), await bill(o1a)], [null, null, null]);
    eq('delivery while a balance remains: refused', await handover(o1, 'Delivery'), 'BALANCE_DUE');
    eq('pickup while a balance remains: refused', await handover(o1, 'Pickup'), 'BALANCE_DUE');
    eq('too much: refund', await payBalance(o1, 9000.01, 'pi_b0'), 'refund_required');
    eq('two payments', [await payBalance(o1, 4000, 'pi_b1'), await payBalance(o1, 4000, 'pi_b1'), await payBalance(o1, 5000, 'pi_b2')], ['paid', 'already_paid', 'paid']);
    const sale1 = await saleOf(o1);
    eq('one sale, three payments', [Number(await one(`SELECT COUNT(*) FROM "Sale" WHERE "New_MotorBike_NB_ID" = ${b1}`)), await all(`SELECT "AmountPaid"::int AS a, "PaymentMethod" AS m, "PaymentType" AS t FROM "Payment" WHERE "Sale_SaleID" = ${sale1} ORDER BY "PaymentID"`)],
      [1, [{ a: 1000, m: 'Online', t: 'Deposit' }, { a: 4000, m: 'Online', t: 'Instalment' }, { a: 5000, m: 'Online', t: 'Instalment' }]]);
    eq('no stock taken', [Number(await one('SELECT "QOH" FROM "Stock"')), await one(`SELECT "StockDeducted" FROM "Sale" WHERE "SaleID" = ${sale1}`)], [5, false]);
    const done = await bill(o1);
    eq('bill: nothing left', [done.balance, done.payable, done.payments.length], [0, false, 3]);
    eq('one cent more: refund', await payBalance(o1, 0.01, 'pi_b3'), 'refund_required');
    eq('Stripe id of another reservation', await payBalance(oldPaidOrder, 500, 'pi_b1'), 'PAYMENT_INTENT_IN_USE');
    eq('Stripe id used for an appointment bill', await hook(`SELECT record_online_bill_payment('Appointment', 1, 500, 'pi_b1')`), 'PAYMENT_INTENT_IN_USE');
    eq('other bill types and amounts', [await hook(`SELECT record_online_bill_payment('Sale', 1, 500, 'pi_x')`), await hook(`SELECT record_online_bill_payment(NULL, 1, 500, 'pi_x')`), await payBalance(o1, 0, 'pi_x')], ['UNKNOWN_BILL_TYPE', 'UNKNOWN_BILL_TYPE', 'INVALID_AMOUNT']);
    eq('customers cannot record a payment', await user('asha', `SELECT record_online_bill_payment('Reservation', ${o1}, 500, 'pi_x')`), DENIED('record_online_bill_payment'));
    eq('unknown reservation: refund', await payBalance(9999, 500, 'pi_none'), 'refund_required');
    await db.exec(`UPDATE "Online_Order" SET "RefundedAmount" = 400 WHERE "OrderID" = ${oldPaidOrder}`);
    eq('deposit partly refunded: still payable', (await bill(oldPaidOrder)).payable, true);
    await db.exec(`UPDATE "Online_Order" SET "RefundedAmount" = 1000 WHERE "OrderID" = ${oldPaidOrder}`);
    eq('deposit fully refunded: not payable', [(await bill(oldPaidOrder)).payable, await payBalance(oldPaidOrder, 500, 'pi_r'), await handover(oldPaidOrder, 'Pickup')], [false, 'refund_required', 'NOT_CHANGEABLE']);
    await db.exec(`UPDATE "Online_Order" SET "RefundedAmount" = 0 WHERE "OrderID" = ${oldPaidOrder}`);

    await db.exec(`UPDATE "Online_Order" SET "Status" = 'Completed' WHERE "OrderID" = ${oldPaidOrder}`);
    eq('already collected: refund', [(await bill(oldPaidOrder)).payable, await payBalance(oldPaidOrder, 500, 'pi_r')], [false, 'refund_required']);
    await db.exec(`UPDATE "Online_Order" SET "Status" = 'Paid' WHERE "OrderID" = ${oldPaidOrder}`);

    // Counter payments.
    const oldPendingSale = await saleOf(oldPendingOrder);
    await cash(oldPendingSale, 8700);
    const small = await bill(oldPendingOrder);
    eq('counter payment counts, the last Rs 300 in one go', [small.balance, small.min_amount, await payBalance(oldPendingOrder, 500, 'pi_c1'), await payBalance(oldPendingOrder, 300, 'pi_c2')], [300, 300, 'refund_required', 'paid']);

    // Pickup or delivery.
    eq('handover: other people cannot choose', [await handover(o1, 'Delivery', 'ben'), await handover(o1, 'Delivery', 'nobody')], ['RESERVATION_NOT_FOUND', 'RESERVATION_NOT_FOUND']);
    eq('handover: wrong value or missing address', [await handover(o1, 'Drone'), await handover(o1, 'Delivery', 'asha', ''), await handover(o1, 'Delivery', 'asha', `'Royal Road', ' ', NULL, '57'`)], ['INVALID_FULFILMENT', 'MISSING_DELIVERY_DETAILS', 'MISSING_DELIVERY_DETAILS']);
    const where = () => all(`SELECT "FulfilmentMethod" AS f, "DeliveryStreet" AS s, "DeliveryPhone" AS p, "Status" AS st FROM "Online_Order" WHERE "OrderID" = ${o1}`);
    eq('delivery when everything is paid', [await handover(o1, 'Delivery'), await where()], [true, [{ f: 'Delivery', s: 'Royal Road', p: '5700 0000', st: 'Paid' }]]);
    eq('not on the employee delivery list', [Number(await one(`SELECT COUNT(*) FROM delivery_orders`)), /'Parts'/.test(await one(`SELECT pg_get_viewdef('delivery_orders'::regclass)`))], [0, true]);
    eq('back to pickup clears the address', [await handover(o1, 'Pickup'), await where()], [true, [{ f: 'Pickup', s: null, p: null, st: 'Paid' }]]);
    await handover(o1, 'Delivery');
    await db.exec(`UPDATE "Online_Order" SET "Status" = 'Completed' WHERE "OrderID" = ${o1}`);
    eq('after handover: no change, no payment', [await handover(o1, 'Pickup'), await payBalance(o1, 500, 'pi_z')], ['NOT_CHANGEABLE', 'refund_required']);
    eq('an unpaid reservation cannot be delivery', await db.exec(`UPDATE "Online_Order" SET "FulfilmentMethod" = 'Delivery', "DeliveryStreet" = 'a', "DeliveryTown" = 'b', "DeliveryPhone" = 'c' WHERE "OrderID" = ${o1a}`).then(() => 'accepted', (e) => e.message.includes('Reservation_check')), true);

    // Cancelling.
    const cancel = (order, who = 'staff') => user(who, `SELECT cancel_bike_reservation(${order})`);
    const refunds = (order) => rowsAs('authenticated', 'staff', `SELECT payment_intent AS pi, kind AS k, amount::int AS a FROM reservation_refunds(${order})`);
    await db.exec(`UPDATE "Reservation_Application" SET "Status" = 'Expired' WHERE "Status" IN ('Pending', 'Approved')`);
    const r = await reserved('asha');
    eq('reserved again', r.paid, 'paid');
    await payBalance(r.order, 2000, 'pi_k1');
    await payBalance(r.order, 7000, 'pi_k2');
    await handover(r.order, 'Delivery');
    const wanted = [{ pi: `pi_dep_${r.order}`, k: 'Deposit', a: 1000 }, { pi: 'pi_k1', k: 'Balance', a: 2000 }, { pi: 'pi_k2', k: 'Balance', a: 7000 }];
    eq('refund list before cancelling', await refunds(r.order), wanted);
    eq('customers cannot cancel', await cancel(r.order, 'asha'), 'NOT_STAFF');
    eq('cancel with several online payments, delivery chosen', [await cancel(r.order), await orderStatus(r.order), await bikeStatus(r.id), await inCatalogue(r.id)], [true, 'Cancelled', 'Available', 1]);
    eq('refund list after cancelling: every payment', await refunds(r.order), wanted);
    eq('the sale is gone, the event sent again is recognised', [Number(await one(`SELECT COUNT(*) FROM "Sale" WHERE "New_MotorBike_NB_ID" = ${r.id}`)), await payBalance(r.order, 2000, 'pi_k1'), await payDeposit(r.order)], [0, 'already_paid', 'already_paid']);
    eq('a payment that arrives after the cancellation: refund', await payBalance(r.order, 500, 'pi_k3'), 'refund_required');
    eq('the freed bike can be applied for again', typeof (await apply('ben', r.id)), 'number');
    eq('cancel with a counter payment: refused as before', await cancel(oldPendingOrder), 'SALE_HAS_PAYMENTS');
    eq('cancel with the deposit only: as before', [await cancel(oldPaidOrder), Number(await one(`SELECT COUNT(*) FROM "Payment" WHERE "StripePaymentIntentID" = 'pi_dep_${oldPaidOrder}'`)), (await refunds(oldPaidOrder)).length], [true, 0, 1]);

    // Parts orders are untouched.
    const parts = await one(`INSERT INTO "Online_Order" ("Customer_CustomerID", "FulfilmentMethod", "TotalAmount", "StripeSessionID") VALUES (1, 'Pickup', 100, 'cs_parts') RETURNING "OrderID"`);
    await db.exec(`INSERT INTO "Online_Order_Item" ("Online_Order_OrderID", "Stock_Stock_ID", "ItemDescription", "Quantity", "UnitPrice") VALUES (${parts}, 1, 'Oil', 2, 50)`);
    eq('parts order: paid, stock taken, moves on', [await hook(`SELECT finalize_online_order(${parts}, 'cs_parts', 'pi_parts')`), await orderStatus(parts), Number(await one('SELECT "QOH" FROM "Stock"'))], ['paid', 'Ready for Pickup', 3]);
    eq('a parts order is not a reservation', [await refunds(parts), await bill(parts), await payBalance(parts, 50, 'pi_q')], [[], null, 'refund_required']);

    const c = await db.exec(CHECKS_C);
    eq('C1 matches its description', [c[0].rows.length, c[0].rows.every((x) => !x.anon), c[0].rows.filter((x) => !x.signed_in).map((x) => x.function), c[0].rows.filter((x) => ['finalize_online_order', 'record_online_bill_payment'].includes(x.function)).every((x) => x.webhook)],
      [11, true, ['finalize_online_order', 'record_online_bill_payment'], true]);
    eq('C2 matches its description', [c[1].rows[0].public, Number(c[1].rows[0].file_size_limit), c[1].rows[0].types, Number(c[1].rows[0].policies)], [false, 4194304, '{application/pdf}', 3]);

    const total = () => one(`SELECT (SELECT COUNT(*) FROM "Payment") + (SELECT COUNT(*) FROM "Reservation_Application") + (SELECT COUNT(*) FROM "Sale")`);
    await db.exec(`UPDATE "Reservation_Application" SET "Status" = 'Expired' WHERE "Status" IN ('Pending', 'Approved')`);
    const sum = Number(await total());
    const report = await as('postgres', null, SELF_TEST);
    if (verbose && !/\nok: /.test(report)) console.log(report);
    eq('C3: six ok lines, everything undone', [(String(report).match(/\nok: /g) ?? []).length, /WRONG|SKIPPED/.test(report), Number(await total())], [6, false, sum]);

    // Rollback.
    eq('rollback refuses while a reservation has delivery', await db.exec(ROLLBACK).then(() => 'done', (e) => e.message.includes('Reservation_check')), true);
    await db.exec('ROLLBACK');
    await db.exec(`UPDATE "Online_Order" SET "FulfilmentMethod" = 'Pickup' WHERE "OrderType" = 'Reservation'`);
    await db.exec(ROLLBACK);
    eq('rollback restores the functions and the view word for word',
      [await all(`SELECT proname, prosrc FROM pg_proc WHERE proname IN ('${names.join("','")}') ORDER BY 1`), await one(`SELECT pg_get_viewdef('catalog_bikes'::regclass)`)], [before, viewBefore]);
    eq('rollback leaves nothing behind', Number(await one(`SELECT (SELECT COUNT(*) FROM pg_class WHERE relname ILIKE '%reservation_%' AND relkind IN ('r', 'v')) + (SELECT COUNT(*) FROM pg_proc WHERE proname LIKE '%reservation_%') + (SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'storage')`)), 0);
  } catch (e) {
    failed.push(`crashed: ${e.message}`);
    if (verbose) console.log(`FAIL crashed: ${e.stack}`);
  } finally {
    await db.close();
  }
  return { failed, count };
}

const MUTANTS = [
  ['pending never expires', `"Status" = 'Pending'  AND "DecideBy" > now()`, `"Status" = 'Pending'`],
  ['approval never expires', `"Status" = 'Approved' AND "PayBy"    > now()`, `"Status" = 'Approved'`],
  ['approved bike not held', `\n   OR ("Status" = 'Approved' AND "PayBy"    > now())`, ''],
  ['index per bike missing', 'CREATE UNIQUE INDEX IF NOT EXISTS "Reservation_Application_one_open_per_bike"', 'CREATE INDEX IF NOT EXISTS "Reservation_Application_one_open_per_bike"'],
  ['index per customer missing', 'CREATE UNIQUE INDEX IF NOT EXISTS "Reservation_Application_one_open_per_customer"', 'CREATE INDEX IF NOT EXISTS "Reservation_Application_one_open_per_customer"'],
  ['catalogue shows held bikes', 'WHERE h.bike_id = nb."NB_ID")', 'WHERE FALSE)'],
  ['own open application ignored', 'WHERE customer_id = v_customer) THEN', 'WHERE FALSE) THEN'],
  ['hold by another ignored', 'WHERE bike_id = p_bike_id)\n       OR', 'WHERE FALSE)\n       OR'],
  ['old payment page ignored', `AND "Customer_CustomerID" <> v_customer\n                    AND`, 'AND FALSE AND'],
  ['stale applications not closed', `SET "Status" = 'Expired'`, `SET "Status" = "Status"`],
  ['sold bike can be applied for', `IF v_status <> 'Available' THEN RAISE EXCEPTION 'BIKE_UNAVAILABLE'; END IF;`, ''],
  ['file of another customer accepted', `AND f.name LIKE auth.uid()::text || '/%'`, ''],
  ['file type not checked', `AND f.metadata ->> 'mimetype' = 'application/pdf'`, ''],
  ['only one document needed', "= 'application/pdf') <> 2 THEN", "= 'application/pdf') < 1 THEN"],
  ['upload into any folder', `AND (storage.foldername(name))[1] = (SELECT auth.uid())::text\n                AND`, 'AND'],
  ['read any folder', `USING (bucket_id = 'reservation-documents'\n           AND (storage.foldername(name))[1] = (SELECT auth.uid())::text)`, `USING (bucket_id = 'reservation-documents')`],
  ['late approval accepted', `(v_app."Status" = 'Pending' AND v_app."DecideBy" <= now())`, 'FALSE'],
  ['approve twice', `IF v_app."Status" <> 'Pending' THEN RAISE EXCEPTION 'NOT_PENDING'; END IF;`, ''],
  ['approve a sold bike', `AND "Status" = 'Available') THEN\n        RAISE`, ') THEN\n        RAISE'],
  ['staff check removed', `IF public.is_staff() IS NOT TRUE THEN RAISE EXCEPTION 'NOT_STAFF'; END IF;`, ''],
  ['table open to signed-in users', 'FOR SELECT TO authenticated USING (public.is_staff())', 'FOR SELECT TO authenticated USING (TRUE)'],
  ['deposit without approval', "IF NOT FOUND THEN RAISE EXCEPTION 'APPROVAL_REQUIRED'; END IF;", ''],
  ['deposit while pending', "WHERE bike_id = p_bike_id AND customer_id = v_customer AND status = 'Approved');", 'WHERE bike_id = p_bike_id AND customer_id = v_customer);'],
  ['deposit on the approval of another', "WHERE bike_id = p_bike_id AND customer_id = v_customer AND status = 'Approved');", "WHERE bike_id = p_bike_id AND status = 'Approved');"],
  ['webhook does not check the approval', "RAISE EXCEPTION 'APPROVAL_EXPIRED';", 'NULL;'],
  ['webhook takes a bike held by another', 'AND customer_id <> v_order."Customer_CustomerID") THEN', 'AND FALSE) THEN'],
  ['application not closed when paid', `SET "Status" = 'Paid' WHERE "ApplicationID"`, `SET "Status" = "Status" WHERE "ApplicationID"`],
  ['cancel ignores counter payments', `AND "StripePaymentIntentID" IS NULL;`, 'AND FALSE;'],
  ['cancel loses the balance payments', `SET "Sale_SaleID" = NULL, "Online_Order_OrderID" = p_order_id\n    WHERE`, `SET "Sale_SaleID" = NULL, "Online_Order_OrderID" = p_order_id\n    WHERE FALSE AND`],
  ['refund list only before cancelling', ' OR m."Online_Order_OrderID" = o."OrderID"', ''],
  ['balance not checked', `WHERE "Sale_SaleID" = v_order."Sale_SaleID";\n        IF p_amount > v_total - v_paid`, `WHERE "Sale_SaleID" = v_order."Sale_SaleID";\n        IF p_amount > v_total`],
  ['repeat after cancelling refunded', ' OR v_existing.order_id = p_bill_id', ''],
  ['payment after collection recorded', `v_order."Status" IS DISTINCT FROM 'Paid' OR v_order."Sale_SaleID" IS NULL`, 'v_order."Sale_SaleID" IS NULL'],
  ['refunded reservation payable', "x.status = 'Paid' AND NOT x.refunded AND", "x.status = 'Paid' AND"],
  ["another customer's bill", `AND o."Customer_CustomerID" = public.current_customer_id()) x;`, ') x;'],
  ['delivery with a balance', "RAISE EXCEPTION 'BALANCE_DUE';", 'NULL;'],
  ["another customer's delivery", `AND "Customer_CustomerID" = public.current_customer_id() FOR UPDATE`, 'FOR UPDATE'],
  ['delivery changed after handover', `v_order."Status" <> 'Paid' OR v_order."Sale_SaleID" IS NULL\n       OR (v_order."RefundedAmount" > 0`, `v_order."Sale_SaleID" IS NULL\n       OR (v_order."RefundedAmount" > 0`],
  ['unpaid reservation can be delivery', ` OR "PaidAt" IS NOT NULL)))`, ' OR TRUE)))'],
];

const mutate = process.argv.find((x) => x.startsWith('--mutate'));
if (mutate) {
  // --mutate=2/4 runs the second quarter, so that several can run side by side.
  const [part, parts] = (mutate.split('=')[1] ?? '1/1').split('/').map(Number);
  const mine = MUTANTS.filter((_, i) => i % parts === part - 1);
  let survived = 0;
  for (const [name, a, b] of mine) {
    if (!CHANGE.includes(a)) { console.log(`NOT FOUND ${name}`); survived += 1; continue; }
    const { failed } = await run(CHANGE.replaceAll(a, () => b), false);
    if (failed.length === 0) survived += 1;
    console.log(`${failed.length ? 'caught  ' : 'SURVIVED'} ${name}${failed.length ? `: ${failed[0].slice(0, 90)}` : ''}`);
  }
  console.log(`${mine.length - survived} of ${mine.length} caught`);
  process.exit(survived ? 1 : 0);
}
const { failed, count } = await run(CHANGE, true);
console.log(`${count - failed.length} of ${count} checks pass`);
process.exit(failed.length ? 1 : 0);
