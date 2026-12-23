// Task 67: runs docs/Task67_Schema_Changes.sql on a throwaway in-memory Postgres (PGlite) and
// checks every rule. It can never touch Supabase: no connection string, no .env, no network code.
//
// PGlite is not a dependency of this project. Install it in any folder outside the repo:
//     npm install @electric-sql/pglite
// Then, from the repo root (PGLITE_DIR = the folder where you ran npm install):
//     PGLITE_DIR=C:/some/folder node tests/sql/task67_sql_check.mjs            the checks
//     PGLITE_DIR=C:/some/folder node tests/sql/task67_sql_check.mjs --mutate   break each rule in turn
//
// Not covered (PGlite has one connection): two payments at the same moment, and Supabase itself.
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
const BASE = read('task67_base.sql');
const FILE = read('../../docs/Task67_Schema_Changes.sql');
const between = (a, b) => FILE.slice(FILE.indexOf(a), FILE.indexOf(b));
const CHECKS_A = between('-- A1.', '-- PART B.');
const CHANGE = between('BEGIN;\n', '-- PART C.');
const CHECKS_C = between('-- C1.', '-- C3.');
const start = FILE.indexOf('/*\nDO $$');
const SELF_TEST = FILE.slice(start + 3, FILE.indexOf('*/', start));
const ROLLBACK = FILE.slice(FILE.indexOf('-- DROP FUNCTION')).replace(/^-- ?/gm, '');

const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const USERS = { asha: U(1), ben: U(2), nobody: U(3) };
const SEED = `
INSERT INTO auth.users VALUES ('${USERS.asha}', 'asha@example.com'), ('${USERS.ben}', 'ben@example.com'), ('${USERS.nobody}', 'n@example.com');
INSERT INTO "Customer" ("AuthUserID") VALUES ('${USERS.asha}'), ('${USERS.ben}'), (NULL);
INSERT INTO "Customer_bike" ("Customer_CustomerID") VALUES (1), (2), (3);
INSERT INTO "Service" ("Service_Name", "Description", "Cost") VALUES ('Oil', 'd', 1000), ('Tune', 'd', 250.50), ('Wash', 'd', 100);
INSERT INTO "Stock" ("S_Price") VALUES (400.25), (99.99);
`;

async function run(change, verbose) {
  const db = await PGlite.create();
  const failed = [];
  let count = 0;
  const eq = (name, got, want) => {
    count += 1;
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) failed.push(name);
    if (verbose) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`}`);
  };
  const one = async (sql) => Object.values((await db.query(sql)).rows[0] ?? {})[0];
  /** One value as a Supabase role and user, or the error message. */
  const as = async (role, user, sql) => {
    await db.exec(`SET request.jwt.claims = '${user ? JSON.stringify({ sub: USERS[user] }) : ''}'; SET ROLE ${role};`);
    try {
      const r = await db.query(sql);
      return Object.values(r.rows[0] ?? {})[0] ?? null;
    } catch (e) {
      return e.message;
    } finally {
      await db.exec(`RESET ROLE; SET request.jwt.claims = '';`);
    }
  };
  /** services: [id, qty]; parts: [id, qty]. */
  const appt = async (services, parts = [], status = 'Completed', bike = 1) => {
    const id = await one(`INSERT INTO "Appointment" ("Appointment_Date", "Appointment_time", "AppointmentType", "Status", "Customer_bike_BikeID")
      VALUES ('2026-12-20', '08:30', 'Service', '${status}', ${bike}) RETURNING "AppointmentID"`);
    for (const [s, q] of services) await db.exec(`INSERT INTO "appointment_service" VALUES (${id}, ${s}, ${q})`);
    for (const [s, q] of parts) await db.exec(`INSERT INTO "Appointment_Stock" VALUES (${id}, ${s}, ${q})`);
    return id;
  };
  const cash = (id, amount, type = 'Deposit') =>
    db.exec(`INSERT INTO "Payment" ("PaymentDate", "AmountPaid", "PaymentMethod", "PaymentType", "Appointment_AppointmentID") VALUES ('2026-12-20', ${amount}, 'Cash', '${type}', ${id})`);
  const bill = (id, user = 'asha', role = 'authenticated') => as(role, user, `SELECT get_my_appointment_bill(${id})`);
  const pay = (id, amount, pi, { type = "'Appointment'", role = 'service_role', user = null } = {}) =>
    as(role, user, `SELECT record_online_bill_payment(${type}, ${id}, ${amount}, ${pi === null ? 'NULL' : `'${pi}'`})`);
  const rows = async (id) =>
    (await db.query(`SELECT "AmountPaid"::float AS a, "PaymentMethod" AS m, "PaymentType" AS t, "StripePaymentIntentID" AS pi FROM "Payment" WHERE "Appointment_AppointmentID" = ${id} ORDER BY "PaymentID"`)).rows;

  try {
    await db.exec(BASE);
    await db.exec(SEED);
    await db.exec(CHECKS_A);
    await db.exec(change);
    await db.exec(change); // safe to run again

    // The total, as the Admin Panel computes it.
    const mixed = await appt([[1, 2], [2, 'NULL'], [3, 0]], [[1, 2], [2, 3], ]);
    // 2000 + 250.50 + 100 + 800.50 + 299.97
    eq('total: NULL and 0 service quantity count once', Number(await one(`SELECT appointment_bill_total(${mixed})`)), 3450.97);
    const zeroPart = await appt([[1, 1]], [[1, 0]]);
    eq('total: a part with quantity 0 counts nothing', Number(await one(`SELECT appointment_bill_total(${zeroPart})`)), 1000);
    const empty = await appt([]);
    eq('total: no lines is 0', Number(await one(`SELECT appointment_bill_total(${empty})`)), 0);

    // The customer's bill.
    const b1 = await appt([[1, 3]]);
    await cash(b1, 400);
    eq('bill: own appointment', await bill(b1), {
      paid: 400, total: 3000, status: 'Completed', balance: 2600, payable: true,
      payments: [{ date: '2026-12-20', type: 'Deposit', amount: 400, method: 'Cash' }], min_amount: 500, appointment_id: b1,
    });
    eq("bill: another customer's appointment", await bill(b1, 'ben'), null);
    eq('bill: a login without a customer profile', await bill(b1, 'nobody'), null);
    eq('bill: unknown appointment', await bill(99999), null);
    eq('bill: anonymous refused', await bill(b1, null, 'anon'), 'permission denied for function get_my_appointment_bill');
    await cash(b1, 2200);
    const small = await bill(b1);
    eq('bill: under Rs 500 left, the whole balance', [small.balance, small.min_amount, small.payable], [400, 400, true]);
    await cash(b1, 500);
    const over = await bill(b1);
    eq('bill: overpaid shows 0, not payable', [over.balance, over.min_amount, over.payable], [0, 0, false]);
    for (const s of ['Pending', 'Confirmed', 'In Progress', 'Cancelled', 'No Show']) {
      const id = await appt([[1, 1]], [], s);
      eq(`bill: ${s} is not payable`, (await bill(id)).payable, false);
      eq(`record: ${s} asks for a refund`, [await pay(id, 500, `pi_${id}`), await rows(id)], ['refund_required', []]);
    }

    // Recording.
    const full = await appt([[1, 1]]);
    eq('record: whole total', await pay(full, 1000, 'pi_full'), 'paid');
    eq('record: Full Payment row', await rows(full), [{ a: 1000, m: 'Online', t: 'Full Payment', pi: 'pi_full' }]);
    eq('record: created by system, dated today in Mauritius',
      await one(`SELECT "Created_By" || ' ' || ("PaymentDate" = (now() AT TIME ZONE 'Indian/Mauritius')::date)::text FROM "Payment" WHERE "StripePaymentIntentID" = 'pi_full'`), 'system true');
    eq('record: same event twice, paid in full', [await pay(full, 1000, 'pi_full'), (await rows(full)).length], ['already_paid', 1]);
    const parts = await appt([[1, 3]]);
    eq('record: three part payments', [await pay(parts, 500, 'pi_p1'), await pay(parts, 500, 'pi_p2'), await pay(parts, 2000, 'pi_p3')], ['paid', 'paid', 'paid']);
    eq('record: Deposit then Instalment', (await rows(parts)).map((r) => r.t), ['Deposit', 'Instalment', 'Instalment']);
    eq('record: nothing left', [await pay(parts, 0.01, 'pi_p4'), (await rows(parts)).length], ['refund_required', 3]);
    const counter = await appt([[1, 3]]);
    await cash(counter, 2500);
    eq('record: cash taken at the counter meanwhile', [await pay(counter, 3000, 'pi_c1'), await pay(counter, 500.01, 'pi_c1'), (await rows(counter)).length], ['refund_required', 'refund_required', 1]);
    eq('record: exactly the balance after cash', [await pay(counter, 500, 'pi_c2'), (await rows(counter))[1].t], ['paid', 'Instalment']);
    eq('record: deleted appointment', await pay(99999, 500, 'pi_gone'), 'refund_required');
    eq('record: Stripe id of another appointment', await pay(b1, 500, 'pi_full'), 'PAYMENT_INTENT_IN_USE');
    for (const bad of ['0', '-500', 'NULL', "'NaN'", '500.001']) eq(`record: amount ${bad}`, await pay(full, bad, 'pi_bad'), 'INVALID_AMOUNT');
    eq('record: no Stripe id', [await pay(full, 500, null), await pay(full, 500, ' ')], ['INVALID_PAYMENT_INTENT', 'INVALID_PAYMENT_INTENT']);
    eq('record: other bill types', [await pay(full, 500, 'pi_x', { type: "'Sale'" }), await pay(full, 500, 'pi_x', { type: 'NULL' })], ['UNKNOWN_BILL_TYPE', 'UNKNOWN_BILL_TYPE']);

    // Who may call what.
    const denied = (f) => `permission denied for function ${f}`;
    const target = await appt([[1, 1]]);
    for (const [role, user] of [['authenticated', 'asha'], ['anon', null]]) {
      eq(`${role} cannot record a payment`, await pay(target, 500, 'pi_h', { role, user }), denied('record_online_bill_payment'));
      eq(`${role} cannot read any total`, await as(role, user, `SELECT appointment_bill_total(${target})`), denied('appointment_bill_total'));
    }
    eq('customer still cannot read the table', Number(await as('authenticated', 'asha', 'SELECT COUNT(*) FROM "Payment"')), 0);
    const c = await db.exec(CHECKS_C);
    eq('C1 matches its description', c[0].rows.map((r) => [r.function, r.anon, r.customer, r.webhook]), [
      ['appointment_bill_total', false, false, false], ['bill_payment_type', false, false, false],
      ['get_my_appointment_bill', false, true, false], ['record_online_bill_payment', false, false, true]]);

    // The optional self test of the file reports only ok lines and undoes everything.
    const before = await one('SELECT COUNT(*) FROM "Payment"');
    const report = await as('postgres', null, SELF_TEST);
    eq('C3: nine ok lines', [(String(report).match(/\nok: /g) ?? []).length, /WRONG|skipped/.test(report)], [9, false]);
    eq('C3: everything undone', [await one('SELECT COUNT(*) FROM "Payment"'), await one(`SELECT COUNT(*) FROM "Service"`)].map(Number), [Number(before), 3]);

    await db.exec(ROLLBACK);
    eq('rollback removes the functions and keeps the payments',
      [Number(await one(`SELECT COUNT(*) FROM pg_proc WHERE proname IN ('appointment_bill_total','bill_payment_type','get_my_appointment_bill','record_online_bill_payment')`)), await one('SELECT COUNT(*) FROM "Payment"')], [0, before]);
  } catch (e) {
    failed.push(`crashed: ${e.message}`);
    if (verbose) console.log(`FAIL crashed: ${e.message}`);
  } finally {
    await db.close();
  }
  return { failed, count };
}

const MUTANTS = [
  ['service quantity 0', 'COALESCE(NULLIF(l."Quantity", 0), 1)', 'COALESCE(l."Quantity", 1)'],
  ['service quantity NULL', 'COALESCE(NULLIF(l."Quantity", 0), 1)', 'COALESCE(l."Quantity", 0)'],
  ['owner check removed', 'AND b."Customer_CustomerID" = public.current_customer_id()', ''],
  ['payable ignores status', "x.status = 'Completed' AND x.total", 'x.total'],
  ['minimum always 500', 'LEAST(500, GREATEST(x.total - x.paid, 0))', '500'],
  ['negative balance shown', "'balance',        GREATEST(x.total - x.paid, 0)", "'balance', x.total - x.paid"],
  ['status not checked when recording', "IF v_status IS DISTINCT FROM 'Completed' THEN", 'IF v_status IS NULL THEN'],
  ['balance not checked', 'IF p_amount > v_total - v_paid THEN', 'IF p_amount > v_total THEN'],
  ['exact balance refused', 'IF p_amount > v_total - v_paid THEN', 'IF p_amount >= v_total - v_paid THEN'],
  ['repeat not recognised', 'IF FOUND THEN', 'IF FALSE THEN'],
  ['id of another appointment accepted', "RAISE EXCEPTION 'PAYMENT_INTENT_IN_USE'", "RETURN 'already_paid'"],
  ['later payment is a deposit', 'p_earlier_payments > 0', 'p_earlier_payments > 1'],
  ['full payment boundary', 'p_amount >= p_total', 'p_amount > p_total'],
  ['cents not checked', 'OR p_amount <> ROUND(p_amount, 2)', ''],
  ['NaN not checked', "OR p_amount = 'NaN'::numeric", ''],
  ['customers may record', 'FROM PUBLIC, anon, authenticated;\nGRANT', 'FROM PUBLIC, anon;\nGRANT'],
  ['anonymous may read a bill', 'FROM PUBLIC, anon, service_role;', 'FROM service_role;'],
];

if (process.argv.includes('--mutate')) {
  let survived = 0;
  for (const [name, a, b] of MUTANTS) {
    if (!CHANGE.includes(a)) { console.log(`NOT FOUND ${name}`); survived += 1; continue; }
    const { failed } = await run(CHANGE.replaceAll(a, b), false);
    if (failed.length === 0) survived += 1;
    console.log(`${failed.length ? 'caught  ' : 'SURVIVED'} ${name}`);
  }
  console.log(`${MUTANTS.length - survived} of ${MUTANTS.length} caught`);
  process.exit(survived ? 1 : 0);
}
const { failed, count } = await run(CHANGE, true);
console.log(`${count - failed.length} of ${count} checks pass`);
process.exit(failed.length ? 1 : 0);
