// Task 68: a motorcycle is reserved with an application (two documents) that staff approve, then
// the deposit, then the balance online, then store pickup or home delivery. The database enforces
// every rule; that part is tested in tests/sql/task68_sql_check.mjs. Run: npm test
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, test } from 'node:test';
import { mapReservationError, RESERVATION_MESSAGES } from '../src/lib/checkout/errors.ts';
import { handoverSchema } from '../src/lib/checkout/validation.ts';
import { confirmationEmail, refundEmail } from '../src/lib/email/templates.ts';
import { buildOrderDocument, cancellationText } from '../src/lib/orders/documents.ts';
import { orderSteps } from '../src/lib/orders/progress.ts';
import { orderStatusLabel } from '../src/lib/orders/status.ts';
import { mapApplicationError, reserveView, storeDocument, submitApplication, toApplication } from '../src/lib/reservation/application.ts';
import { parseReservationBill, startReservationPayment } from '../src/lib/reservation/bill.ts';
import { checkReservationDocument } from '../src/lib/reservation/document.ts';
import { canChooseHandover, mapHandoverError } from '../src/lib/reservation/handover.ts';
import { billClientReference, billMetadata, billReferenceFrom, isBillPayment } from '../src/lib/stripe/bill-session.ts';
import { handleStripeWebhook, orderIdFrom } from '../src/lib/stripe/webhook-router.ts';

const MB = 1024 * 1024;
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const FILE_ID = '33333333-3333-4333-8333-333333333333';
const FILE_ID_2 = '44444444-4444-4444-8444-444444444444';

const pdf = (over = {}) => {
  const { name = 'bill.pdf', type = 'application/pdf', head = '%PDF-1.7', size = 2000 } = over;
  return new File([head, new Uint8Array(Math.max(size - head.length, 0))], name, { type });
};
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

/* -------------------------------- Documents ------------------------------- */

describe('the documents: PDF only, up to 4 MB', () => {
  test('a PDF of exactly 4 MB is accepted', async () => {
    assert.equal((await checkReservationDocument(pdf())).ok, true);
    assert.equal((await checkReservationDocument(pdf({ size: 4 * MB }))).ok, true);
  });
  test('over 4 MB, empty or missing: refused', async () => {
    assert.match((await checkReservationDocument(pdf({ size: 4 * MB + 1 }))).message, /4 MB or smaller/);
    assert.match((await checkReservationDocument(new File([], 'a.pdf', { type: 'application/pdf' }))).message, /./);
    assert.match((await checkReservationDocument(null)).message, /Choose a PDF/);
  });
  test('images, renamed files and wrong types: refused', async () => {
    for (const over of [
      { name: 'a.png', type: 'image/png', head: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
      { head: 'MZ program' }, // a program renamed to .pdf
      { name: 'a.exe' },
      { type: 'image/jpeg' },
    ]) {
      assert.match((await checkReservationDocument(pdf(over))).message, /PDF/, JSON.stringify(over));
    }
  });
});

/** The upload step on the server, with a fake storage bucket. */
async function store(file, over = {}) {
  const uploads = [];
  const result = await storeDocument({ bikeId: '5', file, ...over.raw }, {
    userId: USER,
    blocked: async () => null,
    upload: async (path, f) => { uploads.push([path, f.size]); return true; },
    newId: () => FILE_ID,
    ...over.deps,
  });
  return { result, uploads };
}

describe('uploading one document (server)', () => {
  test('stored in the customer\'s own folder under a random name', async () => {
    const { result, uploads } = await store(pdf({ name: `../${OTHER}/bank statement.pdf` }));
    assert.deepEqual(result, { ok: true, path: `${USER}/${FILE_ID}.pdf` });
    assert.deepEqual(uploads, [[`${USER}/${FILE_ID}.pdf`, 2000]]);
  });
  test('wrong type, over 4 MB or no file: nothing is stored', async () => {
    for (const file of [pdf({ head: 'hello' }), pdf({ size: 4 * MB + 1 }), null, 'text', undefined]) {
      const { result, uploads } = await store(file);
      assert.deepEqual([result.ok, uploads.length], [false, 0]);
    }
  });
  test('no document is kept when the customer cannot apply for this motorcycle', async () => {
    const blocked = await store(pdf(), { deps: { blocked: async () => ({ message: 'held' }) } });
    assert.deepEqual([blocked.result, blocked.uploads.length], [{ ok: false, message: 'held' }, 0]);
    const badId = await store(pdf(), { raw: { bikeId: 'x' } });
    assert.deepEqual([badId.result.ok, badId.uploads.length], [false, 0]);
  });
  test('storage refuses: a message, no path', async () => {
    const { result } = await store(pdf(), { deps: { upload: async () => false } });
    assert.deepEqual([result.ok, 'path' in result], [false, false]);
  });
});

/* ------------------------------- Applying -------------------------------- */

const paths = { address: `${USER}/${FILE_ID}.pdf`, statement: `${USER}/${FILE_ID_2}.pdf` };
async function submit(raw = {}, error = null) {
  const calls = [];
  const result = await submitApplication({ bikeId: '5', dummy: 'yes', ...paths, ...raw }, USER, async (...a) => { calls.push(a); return error; });
  return { result, calls };
}

describe('submitting the application (server)', () => {
  test('sends the motorcycle and the two paths only', async () => {
    const { result, calls } = await submit();
    assert.deepEqual([result.kind, calls], ['submitted', [[5, paths.address, paths.statement]]]);
  });
  test('documents of another customer, made-up paths or the same file twice: never sent', async () => {
    for (const raw of [
      { address: `${OTHER}/${FILE_ID}.pdf` },
      { statement: `${USER}/../${OTHER}/${FILE_ID}.pdf` },
      { statement: `${USER}/statement.pdf` },
      { address: '' },
      { statement: paths.address },
    ]) {
      const { result, calls } = await submit(raw);
      assert.deepEqual([result.kind, calls.length], ['documents', 0], JSON.stringify(raw));
    }
  });
  test('the dummy documents box must be ticked', async () => {
    const { result, calls } = await submit({ dummy: '' });
    assert.deepEqual([result.kind, calls.length], ['terms', 0]);
  });
  test('two customers at once: the one who loses is told that the motorcycle is held', async () => {
    const { result } = await submit({}, { code: 'P0001', message: 'BIKE_ON_HOLD' });
    assert.equal(result.kind, 'refused');
    assert.match(result.message, /Another customer/);
    assert.equal(result.link.href, '/bikes');
  });
  test('every database answer has its own message', () => {
    const map = (message) => mapApplicationError({ code: 'P0001', message });
    assert.equal(map('NO_PROFILE').kind, 'no_profile');
    assert.equal(map('INVALID_DOCUMENT').kind, 'documents');
    assert.equal(map('ALREADY_APPLIED').link.href, '/account/bike-applications');
    for (const token of ['BIKE_NOT_FOUND', 'BIKE_UNAVAILABLE']) assert.match(map(token).message, /reserved or sold/);
    for (const token of ['INVALID_PRICE', 'secret detail']) assert.doesNotMatch(map(token).message, /secret|INVALID/);
  });
});

const app = (over = {}) => toApplication({
  application_id: 9, bike_id: 5, model_id: 2, bike_description: 'Honda CB500F 2026 Red', image_url: null, bike_price: '185000.00',
  status: 'Pending', rejection_reason: null, submitted_at: '2026-12-24T08:00:00Z', decide_by: '2026-12-27T08:00:00Z',
  reviewed_at: null, pay_by: null, order_id: null, ...over,
});

describe('what /reserve shows', () => {
  const kind = (applications, forSale) => reserveView(5, applications, forSale).kind;
  test('a held motorcycle opened with a direct link by another customer: unavailable', () => {
    assert.equal(kind([], false), 'unavailable');
    assert.equal(kind([app({ bike_id: 6, status: 'Rejected' })], false), 'unavailable');
  });
  test('available: apply, with the result of the last application for it', () => {
    assert.deepEqual(reserveView(5, [], true), { kind: 'apply', previous: null });
    for (const status of ['Rejected', 'Expired']) assert.equal(reserveView(5, [app({ status })], true).previous.status, status);
  });
  test('waiting: no payment. Approved: pay, with the price from the application', () => {
    assert.equal(kind([app()], false), 'pending');
    const view = reserveView(5, [app({ status: 'Approved', pay_by: '2026-12-26T08:00:00Z' })], false);
    assert.deepEqual([view.kind, view.application.price], ['pay', 185000]);
  });
  test('rejected or expired: never the payment form', () => {
    for (const status of ['Rejected', 'Expired']) assert.equal(kind([app({ status, pay_by: '2026-12-26T08:00:00Z' })], false), 'unavailable');
  });
  test('one open application per customer: another motorcycle points to it', () => {
    const open = app({ bike_id: 6 });
    assert.deepEqual(reserveView(5, [open], true), { kind: 'other_open', application: open });
  });
  test('deposit paid: link to the reservation; cancelled later and back on sale: apply again', () => {
    const paid = app({ status: 'Paid', order_id: 70 });
    assert.equal(kind([paid], false), 'reserved');
    assert.equal(kind([paid], true), 'apply');
  });
});

describe('starting the deposit', () => {
  test('without an approval, after a rejection or after 48 hours the database refuses: clear message', () => {
    assert.deepEqual(mapReservationError({ code: 'P0001', message: 'APPROVAL_REQUIRED' }), {
      kind: 'not_approved',
      message: RESERVATION_MESSAGES.notApproved,
    });
    assert.match(RESERVATION_MESSAGES.notApproved, /48 hours/);
  });
});

/* -------------------------------- Balance -------------------------------- */

const billJson = (over = {}) => ({
  order_id: 70, status: 'Paid', total: 185000, paid: '18500.00', balance: 166500, payable: true, min_amount: 500,
  payments: [{ date: '2026-12-24', amount: 18500, method: 'Online', type: 'Deposit' }], ...over,
});
const bill = (over) => parseReservationBill(billJson(over));
const paidInFull = { paid: 185000, balance: 0, payable: false, min_amount: 0 };

describe('paying the balance (server)', () => {
  async function start(raw, b) {
    const sessions = [];
    const result = await startReservationPayment({ orderId: '70', amount: '100000', ...raw }, {
      getBill: async () => b,
      openPayment: async (...a) => { sessions.push(a); return 'https://checkout.stripe.test/x'; },
      logError: () => {},
    });
    return { result, sessions };
  }
  test('the bill is read; a missing figure is never zero', () => {
    assert.deepEqual([bill().orderId, bill().paid, bill().balance], [70, 18500, 166500]);
    for (const k of ['order_id', 'total', 'paid', 'balance', 'min_amount']) assert.equal(bill({ [k]: null }), null, k);
  });
  test('part or all of the balance opens one session', async () => {
    for (const amount of ['100000', '166500', '500']) {
      assert.deepEqual((await start({ amount }, bill())).sessions, [[70, Number(amount)]]);
    }
  });
  test("over the balance, too small, another customer's or a cancelled reservation: no session", async () => {
    for (const [raw, b, kind] of [
      [{ amount: '166500.01' }, bill(), 'amount'],
      [{ amount: '499' }, bill(), 'amount'],
      [{}, null, 'not_found'],
      [{ orderId: 'ORD-70' }, bill(), 'not_found'],
      [{}, bill({ status: 'Cancelled', payable: false }), 'refused'],
      [{}, bill({ payable: false }), 'refused'], // the deposit was refunded in full
    ]) {
      const { result, sessions } = await start(raw, b);
      assert.deepEqual([result.kind, sessions.length], [kind, 0]);
    }
    assert.match((await start({}, bill(paidInFull))).result.message, /already paid in full/);
    assert.match((await start({}, bill({ payable: false }))).result.message, /can no longer be paid online/);
  });
});

const reservationMeta = (amount = 100000) => billMetadata({ reservationId: 70, amount });

describe('balance sessions in Stripe', () => {
  test('never taken for a deposit, an order or an appointment', () => {
    const session = { client_reference_id: billClientReference(70, 'reservation'), metadata: reservationMeta() };
    assert.equal(orderIdFrom(session), null);
    assert.equal(isBillPayment(session), true);
    assert.deepEqual(billReferenceFrom(session), { reservationId: 70, amount: 100000 });
    assert.equal(isBillPayment({ metadata: { order_id: '70', order_type: 'reservation' } }), false);
  });
  test('damaged metadata gives no reference', () => {
    const m = reservationMeta();
    for (const bad of [{ ...m, reservation_id: '0' }, { ...m, amount_mur: '1' }, { ...m, payment_for: 'appointment_bill' }]) {
      assert.equal(billReferenceFrom({ metadata: bad }), null);
    }
  });
});

/** One reservation, with the rules of record_online_bill_payment for 'Reservation'. */
function world({ paid = 18500, status = 'Paid' } = {}) {
  const w = { rows: [{ amount: paid, pi: 'pi_deposit' }], status, refunds: [], emails: [], logs: [], sales: 1 };
  const refuse = (name) => () => { throw new Error(`wrong code ran: ${name}`); };
  w.deps = {
    currency: 'mur',
    constructEvent: (raw) => JSON.parse(raw),
    ...Object.fromEntries(['expectedAmountMinor', 'finalize', 'expire', 'refund', 'recordFullRefund', 'isPending', 'refundReason',
      'captureChargeDetails', 'findOrderByPaymentIntent', 'saveRefund', 'scheduleOrderEmail'].map((n) => [n, refuse(n)])),
    bill: new Proxy({}, { get: (_t, name) => refuse(`appointment ${String(name)}`) }),
    reservationBill: {
      toMinor: (a) => Math.round(a * 100),
      isRefunded: async (pi) => w.refunds.includes(pi),
      async record(id, amount, pi) {
        assert.equal(id, 70);
        if (w.rows.some((r) => r.pi === pi)) return 'already_paid';
        if (w.status !== 'Paid' || amount > 185000 - w.rows.reduce((s, r) => s + r.amount, 0)) return 'refund_required';
        w.rows.push({ amount, pi });
        return 'paid';
      },
      async refund(pi) { w.refunds.push(pi); return true; },
      scheduleEmail: (...a) => w.emails.push(a),
      async markRecorded() {},
    },
    log: (level, message, fields) => w.logs.push({ level, message, fields }),
  };
  w.event = (type, object) => handleStripeWebhook(JSON.stringify({ id: 'evt_1', type, data: { object } }), 'sig', w.deps);
  w.pay = (amount, pi) => w.event('checkout.session.completed', {
    id: 'cs_1', client_reference_id: billClientReference(70, 'reservation'), metadata: reservationMeta(amount),
    payment_status: 'paid', amount_total: Math.round(amount * 100), currency: 'mur', payment_intent: pi,
  });
  w.paid = () => w.rows.reduce((s, r) => s + r.amount, 0);
  return w;
}

describe('the webhook and the balance', () => {
  test('two payments, each sent twice: both recorded once, balance zero', async () => {
    const w = world();
    const outcomes = [];
    for (const [amount, pi] of [[100000, 'pi_a'], [100000, 'pi_a'], [66500, 'pi_b'], [66500, 'pi_b']]) outcomes.push((await w.pay(amount, pi)).outcome);
    assert.deepEqual(outcomes, ['finalized', 'already_paid', 'finalized', 'already_paid']);
    assert.deepEqual([w.paid(), w.refunds.length], [185000, 0]);
  });
  test('more than the balance (cash was taken meanwhile), or cancelled: refunded, not recorded', async () => {
    for (const w of [world({ paid: 180000 }), world({ status: 'Cancelled' })]) {
      const before = w.paid();
      assert.deepEqual(await w.pay(100000, 'pi_a'), { status: 200, outcome: 'refunded' });
      assert.deepEqual([w.paid(), w.refunds], [before, ['pi_a']]);
    }
  });
  test('a balance payment refunded in the Stripe Dashboard: 200, nothing changes', async () => {
    const w = world();
    await w.pay(100000, 'pi_a');
    for (const amount_refunded of [5000, 10000000]) {
      const charge = { payment_intent: 'pi_a', amount: 10000000, amount_refunded, currency: 'mur', metadata: reservationMeta() };
      assert.deepEqual(await w.event('charge.refunded', charge), { status: 200, outcome: 'ignored' });
    }
    assert.equal(w.paid(), 118500);
  });
  test('the log names the reservation', async () => {
    const w = world();
    await w.pay(100000, 'pi_a');
    assert.equal(w.logs.at(-1).fields.order, 70);
  });
  test('the route records a reservation with its own type and sends no new email', () => {
    const route = read('app/api/stripe/webhook/route.ts');
    assert.match(route, /bill: billDeps\('Appointment'\)/);
    assert.match(route, /reservationBill: billDeps\('Reservation'\)/);
    assert.match(route, /p_bill_type: type/);
    assert.match(route, /if \(type === 'Reservation'\) return;/);
  });
});

/* -------------------------------- Handover ------------------------------- */

describe('store pickup or home delivery', () => {
  const order = { status: 'Paid', total: 18500, refundedAmount: 0 };
  test('offered only when nothing is left to pay, until the handover', () => {
    assert.equal(canChooseHandover(order, bill(paidInFull)), true);
    assert.equal(canChooseHandover(order, bill()), false);
    assert.equal(canChooseHandover(order, bill({ balance: 0.01 })), false);
    assert.equal(canChooseHandover(order, null), false);
    for (const status of ['Completed', 'Cancelled', 'Pending Payment']) assert.equal(canChooseHandover({ ...order, status }, bill(paidInFull)), false);
    assert.equal(canChooseHandover({ ...order, refundedAmount: 18500 }, bill(paidInFull)), false);
  });
  test('the database refuses while a balance remains: clear message', () => {
    assert.match(mapHandoverError({ message: 'BALANCE_DUE' }), /balance/);
    assert.match(mapHandoverError({ message: 'NOT_CHANGEABLE' }), /can no longer be changed/);
    assert.match(mapHandoverError({ message: 'RESERVATION_NOT_FOUND' }), /could not be found/);
    assert.doesNotMatch(mapHandoverError({ message: 'secret detail' }), /secret/);
  });
  const raw = { orderId: '70', fulfilment: 'Delivery', street: ' Royal Road ', town: 'Curepipe', postCode: '', phone: '5555 0000' };
  test('delivery needs street, town and phone; pickup sends no address', () => {
    assert.deepEqual(handoverSchema.parse(raw), { orderId: 70, fulfilment: 'Delivery', street: 'Royal Road', town: 'Curepipe', postCode: null, phone: '5555 0000' });
    for (const field of ['street', 'town', 'phone']) {
      assert.deepEqual(handoverSchema.safeParse({ ...raw, [field]: ' ' }).error.issues.map((i) => i.path[0]), [field]);
    }
    assert.deepEqual(handoverSchema.parse({ ...raw, fulfilment: 'Pickup' }), { orderId: 70, fulfilment: 'Pickup', street: null, town: null, postCode: null, phone: null });
    for (const bad of [{ fulfilment: 'Drone' }, { orderId: '-1' }, { street: 'x'.repeat(51) }]) assert.equal(handoverSchema.safeParse({ ...raw, ...bad }).success, false);
  });
});

/* --------------------------------- Wording -------------------------------- */

const order = (over = {}) => ({
  id: 70, date: '2026-12-24', status: 'Paid', fulfilment: 'Pickup', street: null, town: null, postCode: null, phone: null, estimatedDate: null,
  total: 18500, paidAt: '2026-12-24T10:00:00Z', orderType: 'Reservation', reservedUntil: '2026-12-31', bikeDescription: 'Honda CB500F 2026 Red',
  bikePrice: 185000, cardBrand: 'visa', cardLast4: '4242', receiptUrl: null, refundedAmount: 0, refundedAt: null, ...over,
});
const delivered = { status: 'Completed', fulfilment: 'Delivery', street: 'Royal Road', town: 'Curepipe' };

describe('wording', () => {
  test('a delivered motorcycle is Delivered, a collected one is Collected', () => {
    assert.equal(orderStatusLabel('Reservation', 'Completed', 'Delivery'), 'Delivered');
    assert.equal(orderStatusLabel('Reservation', 'Completed', 'Pickup'), 'Collected');
    assert.equal(orderSteps(order(delivered)).at(-1).label, 'Delivered');
    assert.equal(orderSteps(order()).at(-1).label, 'Collected');
    assert.equal(buildOrderDocument(order(delivered), [], { firstName: 'A', lastName: 'B', email: 'a@example.test' }).fulfilment, 'Home delivery to Royal Road, Curepipe');
  });
  test('a cancelled reservation mentions balance payments; an unpaid one does not', () => {
    assert.match(cancellationText(order({ status: 'Cancelled' })), /balance/);
    assert.doesNotMatch(cancellationText(order({ status: 'Cancelled', paidAt: null })), /balance/);
  });
  test('emails: the balance can be paid online; a late deposit is explained', () => {
    const doc = (o) => buildOrderDocument(o, [], { firstName: 'Asha', lastName: 'B', email: 'a@example.test' });
    const ctx = { firstName: 'Asha', siteUrl: 'https://shop.example.test' };
    const confirmed = confirmationEmail(doc(order()), ctx);
    for (const part of [confirmed.html, confirmed.text]) assert.match(part, /online or at the dealership/);
    const late = refundEmail(doc(order({ status: 'Cancelled', paidAt: null, refundedAmount: 18500 })), { ...ctx, refundReason: 'sold_out' });
    assert.match(late.text, /48 hours/);
  });
  test('no page still says that motorcycles are not delivered or only paid at the dealership', () => {
    const files = [];
    (function walk(dir) {
      for (const name of readdirSync(dir)) {
        const path = `${dir}/${name}`;
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name)) files.push(path);
      }
    })(new URL('../src', import.meta.url).pathname.replace(/^\/(\w:)/, '$1').replaceAll('%20', ' '));
    for (const file of files) {
      assert.doesNotMatch(readFileSync(file, 'utf8'), /are not delivered|No delivery for motorcycles|never charged\s+online|balance is payable at the dealership|Balance at the dealership/, file);
    }
  });
});

describe('privacy of the documents', () => {
  test('the shop never opens, links, lists, replaces or logs a document', () => {
    const action = read('lib/actions/reservationApplication.ts');
    assert.match(action, /upsert: false/);
    assert.doesNotMatch(action, /createSignedUrl|getPublicUrl|download\(|\.list\(|\.remove\(|\.update\(/);
    for (const line of action.split('\n').filter((l) => l.includes('console.'))) assert.doesNotMatch(line, /path|file|address|statement/i);
    assert.doesNotMatch(read('lib/reservation/application.ts').match(/APPLICATION_COLUMNS =[^;]+/)[0], /path/);
  });
  test('every action and page signs the customer in first', () => {
    const action = read('lib/actions/reservationApplication.ts');
    assert.equal((action.match(/export async function/g) ?? []).length, (action.match(/await requireCustomer\(/g) ?? []).length);
    for (const p of ['app/reserve/[bikeId]/page.tsx', 'app/account/bike-applications/page.tsx', 'lib/actions/reservationBill.ts', 'lib/actions/handover.ts']) {
      assert.match(read(p), /await requireCustomer\(/, p);
    }
  });
  test('the page asks for dummy documents only', () => {
    assert.match(read('components/reservation/ApplicationForm.tsx'), /dummy documents only/i);
  });
});
