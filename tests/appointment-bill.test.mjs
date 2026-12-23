// Task 67: customers pay the bill of a completed appointment online. The fake database follows
// record_online_bill_payment; the SQL itself is tested in tests/sql/task67_sql_check.mjs.
// Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { canPayOnline, checkBillAmount, parseAmount, parseBill, startBillPayment } from '../src/lib/appointments/bill.ts';
import { billEmail, billFigures } from '../src/lib/email/bill-templates.ts';
import { deliverWithRetry } from '../src/lib/email/send-once.ts';
import { billClientReference, billMetadata, billPaymentState, billReferenceFrom } from '../src/lib/stripe/bill-session.ts';
import { expireOrderSessions } from '../src/lib/stripe/expire-sessions.ts';
import { handleStripeWebhook, orderIdFrom } from '../src/lib/stripe/webhook-router.ts';

const json = (over = {}) => ({
  appointment_id: 7, status: 'Completed', total: 3000, paid: 400, balance: 2600, payable: true, min_amount: 500,
  payments: [{ date: '2026-12-20', amount: 400, method: 'Cash', type: 'Deposit' }], ...over,
});
const bill = (over) => parseBill(json(over));

describe('reading the bill', () => {
  test('numbers and numeric strings are read', () => {
    assert.deepEqual(bill({ total: '3000.00' }), {
      appointmentId: 7, status: 'Completed', total: 3000, paid: 400, balance: 2600, payable: true, minAmount: 500,
      payments: [{ date: '2026-12-20', amount: 400, method: 'Cash', type: 'Deposit' }],
    });
  });
  test('a missing figure is never read as zero', () => {
    for (const k of ['total', 'paid', 'balance', 'min_amount']) assert.equal(bill({ [k]: null }), null, k);
    assert.equal(parseBill(null), null);
    assert.equal(bill({ payable: 'yes' }).payable, false);
  });
  test('balances below what Stripe accepts are paid at the dealership', () => {
    assert.equal(canPayOnline(bill({ balance: 24.99, min_amount: 24.99 })), false);
    assert.equal(canPayOnline(bill({ balance: 25, min_amount: 25 })), true);
    assert.equal(canPayOnline(bill({ payable: false })), false);
  });
});

describe('the amount', () => {
  test('accepted forms', () => {
    for (const [raw, want] of [['1250', 1250], [' 1250.5 ', 1250.5], ['1,250.50', 1250.5], ['0', 0]]) assert.equal(parseAmount(raw), want);
  });
  test('refused forms', () => {
    for (const raw of ['', 'abc', '-500', '+500', '1e3', '500.001', '1,5', 'NaN', 'Infinity', '0x1F4', '500 600', '999999999']) {
      assert.equal(parseAmount(raw), null, raw);
    }
  });
  test('limits: Rs 500 and the balance, both included', () => {
    for (const raw of ['500', '2600', '2600.00', '1234.56']) assert.deepEqual(checkBillAmount(bill(), raw), { amount: Number(raw) });
    assert.match(checkBillAmount(bill(), '499.99').error, /least you can pay online is Rs\. 500/);
    assert.match(checkBillAmount(bill(), '2600.01').error, /balance of Rs\. 2,600/);
    assert.match(checkBillAmount(bill(), '0').error, /Enter an amount/);
  });
  test('under Rs 500 left: the whole balance only', () => {
    const small = bill({ balance: 350.5, min_amount: 350.5 });
    assert.deepEqual(checkBillAmount(small, '350.50'), { amount: 350.5 });
    assert.match(checkBillAmount(small, '350').error, /whole balance of Rs\. 350\.50/);
  });
});

describe('starting a payment (server)', () => {
  async function start(raw, billOrError, open = async () => 'https://checkout.stripe.test/x') {
    const sessions = [];
    const errors = [];
    const result = await startBillPayment({ appointmentId: '7', amount: '1000', ...raw }, {
      getBill: async () => { if (billOrError instanceof Error) throw billOrError; return billOrError; },
      openPayment: async (...a) => { sessions.push(a); return open(); },
      logError: (m) => errors.push(m),
    });
    return { result, sessions, errors };
  }
  test('a valid amount opens one session with the appointment and the amount', async () => {
    const { result, sessions } = await start({}, bill());
    assert.deepEqual(result, { kind: 'redirect', url: 'https://checkout.stripe.test/x' });
    assert.deepEqual(sessions, [[7, 1000]]);
  });
  test("another customer's or an unusable appointment id: not found, no session", async () => {
    for (const [raw, b] of [[{}, null], [{ appointmentId: 'x' }, bill()], [{ appointmentId: '-7' }, bill()], [{ appointmentId: '0' }, bill()]]) {
      const { result, sessions } = await start(raw, b);
      assert.deepEqual([result.kind, sessions.length], ['not_found', 0]);
    }
  });
  test('not completed, paid in full or too small: no session', async () => {
    for (const status of ['Pending', 'Confirmed', 'In Progress', 'Cancelled', 'No Show']) {
      const { result, sessions } = await start({}, bill({ status, payable: false }));
      assert.deepEqual([result.kind, sessions.length], ['refused', 0], status);
      assert.match(result.message, /once the work is completed/);
    }
    const paid = await start({ amount: '0' }, bill({ paid: 3000, balance: 0, payable: false, min_amount: 0 }));
    assert.deepEqual([paid.result.message, paid.sessions.length], ['This bill is already paid in full.', 0]);
    const tiny = await start({ amount: '20' }, bill({ balance: 20, min_amount: 20 }));
    assert.match(tiny.result.message, /too small/);
    assert.equal(tiny.sessions.length, 0);
  });
  test('below the minimum, above the balance, negative or not a number: refused, no session', async () => {
    for (const amount of ['499.99', '2600.01', '-1000', 'abc', '', 'NaN', '0']) {
      const { result, sessions } = await start({ amount }, bill());
      assert.deepEqual([result.kind, sessions.length], ['amount', 0], amount);
    }
  });
  test('database or Stripe down: a message, nothing charged, no detail in the log', async () => {
    assert.match((await start({}, new Error('db'))).result.message, /Nothing was charged/);
    const { result, errors } = await start({}, bill(), async () => { throw new Error('secret detail'); });
    assert.match(result.message, /Nothing was charged/);
    assert.deepEqual(errors, ['could not open payment for appointment 7: Error']);
    assert.equal((await start({}, bill(), async () => null)).result.kind, 'refused');
  });
});

describe('bill sessions are never taken for orders', () => {
  const session = { id: 'cs_1', client_reference_id: billClientReference(42), metadata: billMetadata({ appointmentId: 42, amount: 500 }) };
  test('no order id, although order 42 may exist', () => assert.equal(orderIdFrom(session), null));
  test('cancelling order 42 leaves the bill page of appointment 42 open', async () => {
    const expired = [];
    await expireOrderSessions([42], {
      listOpen: async function* () { yield session; },
      expire: async (id) => expired.push(id),
      log: () => {},
    });
    assert.deepEqual(expired, []);
  });
  test('the reference survives the round trip; damaged metadata gives none', () => {
    assert.deepEqual(billReferenceFrom(session), { appointmentId: 42, amount: 500 });
    const m = session.metadata;
    for (const bad of [{ ...m, appointment_id: '0' }, { ...m, appointment_id: '4x' }, { ...m, amount_mur: '-500.00' }, { ...m, amount_mur: '0.00' }, { payment_for: 'appointment_bill' }, { ...m, payment_for: 'x' }, null]) {
      assert.equal(billReferenceFrom({ metadata: bad }), null);
    }
  });
});

/** One completed appointment and Stripe, with the rules of record_online_bill_payment. */
function world({ total = 3000, status = 'Completed', rows = [] } = {}) {
  const w = { total, status, rows: [...rows], refunds: [], refunded: new Set(), notes: [], emails: [], logs: [], failOnce: null };
  const orderCode = (name) => () => { throw new Error(`order code ran: ${name}`); };
  const fail = (step) => { if (w.failOnce === step) { w.failOnce = null; throw new Error(`${step} down`); } };
  w.deps = {
    currency: 'mur',
    constructEvent: (raw) => JSON.parse(raw),
    ...Object.fromEntries(['expectedAmountMinor', 'finalize', 'expire', 'refund', 'recordFullRefund', 'isPending', 'refundReason',
      'captureChargeDetails', 'findOrderByPaymentIntent', 'saveRefund', 'scheduleOrderEmail'].map((n) => [n, orderCode(n)])),
    bill: {
      toMinor: (a) => Math.round(a * 100),
      isRefunded: async (pi) => { fail('isRefunded'); return w.refunded.has(pi); },
      async record(id, amount, pi) {
        fail('record');
        if (w.rows.some((r) => r.pi === pi)) return 'already_paid';
        const paid = w.rows.reduce((s, r) => s + r.amount, 0);
        if (w.status !== 'Completed' || amount > w.total - paid) return 'refund_required';
        w.rows.push({ id, amount, pi });
        return 'paid';
      },
      async refund(pi) {
        fail('refund');
        const first = !w.refunds.includes(pi);
        if (first) w.refunds.push(pi);
        w.refunded.add(pi);
        return first;
      },
      scheduleEmail(...a) { fail('scheduleEmail'); w.emails.push(a); },
      async markRecorded(pi) { fail('markRecorded'); w.notes.push(pi); },
    },
    log: (level, message, fields) => w.logs.push({ level, message, fields }),
  };
  w.send = (over = {}, type = 'checkout.session.completed') => {
    const amount = over.amount ?? 1000;
    delete over.amount;
    const object = {
      id: 'cs_1', client_reference_id: billClientReference(7), metadata: billMetadata({ appointmentId: 7, amount }),
      payment_status: 'paid', amount_total: Math.round(amount * 100), currency: 'mur', payment_intent: 'pi_1', ...over,
    };
    return handleStripeWebhook(JSON.stringify({ id: 'evt_1', type, data: { object } }), 'sig', w.deps);
  };
  return w;
}

describe('the webhook', () => {
  test('a payment is recorded with the appointment, the amount and the payment intent', async () => {
    const w = world();
    assert.deepEqual(await w.send({ amount: 1234.56 }), { status: 200, outcome: 'finalized' });
    assert.deepEqual(w.rows, [{ id: 7, amount: 1234.56, pi: 'pi_1' }]);
    assert.deepEqual([w.refunds, w.notes], [[], ['pi_1']]);
  });
  test('the same event twice: one Payment row, no refund, also when it settled the bill', async () => {
    const w = world();
    assert.equal((await w.send({ amount: 3000 })).outcome, 'finalized');
    assert.equal((await w.send({ amount: 3000 })).outcome, 'already_paid');
    assert.deepEqual([w.rows.length, w.refunds.length], [1, 0]);
  });
  test('cash taken at the counter meanwhile: refunded once, no Payment row for it', async () => {
    const w = world({ rows: [{ amount: 2500, pi: null }] });
    assert.deepEqual(await w.send(), { status: 200, outcome: 'refunded' });
    assert.equal((await w.send()).outcome, 'refund_unchanged');
    assert.deepEqual([w.rows.length, w.refunds, w.notes], [1, ['pi_1'], []]);
  });
  test('an event sent again after the refund never records, even if the balance is back', async () => {
    const w = world({ rows: [{ amount: 2500, pi: null }] });
    await w.send();
    w.rows = [];
    assert.equal((await w.send()).outcome, 'refund_unchanged');
    assert.deepEqual([w.rows.length, w.refunds.length], [0, 1]);
  });
  test('no longer payable: refunded', async () => {
    const w = world({ status: 'Cancelled' });
    assert.equal((await w.send()).outcome, 'refunded');
  });
  test('database or Stripe down: 500, and the retry records or refunds once', async () => {
    for (const step of ['isRefunded', 'record']) {
      const w = world();
      w.failOnce = step;
      assert.deepEqual(await w.send(), { status: 500, outcome: 'error' }, step);
      assert.equal((await w.send()).outcome, 'finalized');
      assert.equal(w.rows.length, 1);
    }
    const w = world({ total: 500 });
    w.failOnce = 'refund';
    assert.equal((await w.send()).status, 500);
    assert.equal((await w.send()).outcome, 'refunded');
    assert.deepEqual(w.refunds, ['pi_1']);
  });
  test('a failed note on Stripe never changes the answer', async () => {
    const w = world();
    w.failOnce = 'markRecorded';
    assert.deepEqual(await w.send(), { status: 200, outcome: 'finalized' });
    assert.equal(w.logs[0].fields.reason, 'bill_note_failed');
  });
  test('wrong amount, currency or metadata, or no payment intent: manual review, nothing done', async () => {
    const w = world();
    for (const over of [{ amount_total: 99999 }, { currency: 'usd' }, { payment_intent: null }, { metadata: { payment_for: 'appointment_bill' } }]) {
      assert.deepEqual(await w.send(over), { status: 200, outcome: 'manual_review' });
    }
    assert.deepEqual([w.rows.length, w.refunds.length], [0, 0]);
  });
  test('permanent database errors are not retried', async () => {
    for (const token of ['UNKNOWN_BILL_TYPE', 'INVALID_AMOUNT', 'INVALID_PAYMENT_INTENT', 'PAYMENT_INTENT_IN_USE']) {
      const w = world();
      w.deps.bill.record = async () => { throw new Error(`record_online_bill_payment: ${token}`); };
      assert.deepEqual(await w.send(), { status: 200, outcome: 'manual_review' }, token);
    }
  });
  test('unpaid, expired and failed sessions change nothing; a late async payment is recorded', async () => {
    const w = world();
    assert.equal((await w.send({ payment_status: 'unpaid' })).outcome, 'ignored_unpaid');
    for (const type of ['checkout.session.expired', 'checkout.session.async_payment_failed']) {
      assert.deepEqual(await w.send({ payment_status: 'unpaid' }, type), { status: 200, outcome: 'ignored' });
    }
    assert.equal(w.rows.length, 0);
    assert.equal((await w.send({}, 'checkout.session.async_payment_succeeded')).outcome, 'finalized');
  });
  test('a later refund in the Stripe Dashboard: 200, the Payment row stays', async () => {
    const w = world();
    await w.send();
    const charge = { payment_intent: 'pi_1', amount: 100000, amount_refunded: 100000, currency: 'mur', metadata: billMetadata({ appointmentId: 7, amount: 1000 }) };
    const r = await handleStripeWebhook(JSON.stringify({ id: 'evt_2', type: 'charge.refunded', data: { object: charge } }), 'sig', w.deps);
    assert.deepEqual(r, { status: 200, outcome: 'ignored' });
    assert.equal(w.logs.at(-1).fields.reason, 'bill_refund');
    assert.equal(w.rows.length, 1);
  });
});

describe('bill emails', () => {
  test('one email per recorded payment, none for a repeated event', async () => {
    const w = world();
    await w.send();
    await w.send();
    assert.deepEqual(w.emails, [['payment', 7, 1000, 'evt_1']]);
  });
  test('one refund email, and no payment email for it', async () => {
    const w = world({ rows: [{ amount: 2500, pi: null }] });
    await w.send();
    await w.send();
    assert.deepEqual(w.emails, [['refund', 7, 1000, 'evt_1']]);
  });
  test('two deliveries at the same moment: Stripe repeats its answer, one refund email', async () => {
    const w = world({ total: 500 });
    w.deps.bill.isRefunded = async () => false;
    await Promise.all([w.send(), w.send()]);
    assert.equal(w.emails.length, 1);
  });
  test('no email for unpaid, expired, mismatched or failed events', async () => {
    const w = world();
    await w.send({ payment_status: 'unpaid' });
    await w.send({ payment_status: 'unpaid' }, 'checkout.session.expired');
    await w.send({ amount_total: 1 });
    w.failOnce = 'record';
    await w.send();
    assert.deepEqual(w.emails, []);
  });
  test('a failure to queue never changes the answer', async () => {
    const w = world();
    w.failOnce = 'scheduleEmail';
    assert.deepEqual(await w.send(), { status: 200, outcome: 'finalized' });
    assert.equal(w.logs[0].fields.reason, 'email_schedule_failed');
    assert.deepEqual(w.notes, ['pi_1']);
  });

  test('figures follow the Admin Panel rules', () => {
    assert.deepEqual(
      billFigures({
        services: [{ quantity: 2, cost: '1000.00' }, { quantity: null, cost: 250.5 }, { quantity: 0, cost: 100 }],
        parts: [{ quantity: 2, price: 400.25 }, { quantity: 0, price: 99.99 }, { quantity: null, price: 10 }],
        payments: [{ amount: '400.10' }, { amount: 0.2 }],
      }),
      { total: 3151, paid: 400.3 },
    );
    assert.deepEqual(billFigures({ services: [], parts: [], payments: [] }), { total: 0, paid: 0 });
  });

  const data = (over = {}) => ({ appointmentId: 7, date: '2026-12-20', type: 'Service', registration: '1234 JN 20', firstName: 'Asha', total: 3000, paid: 1400, ...over });
  const mail = (kind = 'payment', over = {}) => billEmail(kind, data(over), 1000, 'https://shop.example.test/x');
  test('payment: amount, total, paid, balance due and the link, in both versions', () => {
    const m = mail();
    assert.equal(m.subject, 'Payment received for your appointment of 20 Dec 2026');
    for (const part of [m.html, m.text]) {
      for (const want of ['Hello Asha', 'Amount received: Rs. 1,000.00', 'Bill total: Rs. 3,000.00', 'Paid so far: Rs. 1,400.00', 'Balance due: Rs. 1,600.00',
        'You still have Rs. 1,600.00 to pay', 'service appointment of 20 Dec 2026 (1234 JN 20)', 'https://shop.example.test/account/appointments/7']) {
        assert.ok(part.includes(want), want);
      }
      assert.doesNotMatch(part, /undefined|null|NaN|refund/i);
    }
    assert.match(m.html, /because of an appointment in your/);
    assert.match(m.html, /Hello Asha, we have received/);
  });
  test('paid in full: thanks, nothing left to pay', () => {
    const m = mail('payment', { paid: 3000 });
    assert.match(m.text, /Balance due: Rs\. 0\.00/);
    assert.match(m.text, /paid in full/);
    assert.doesNotMatch(m.text, /You still have/);
  });
  test('refund: says why, that it is in full, and what is still due', () => {
    const m = mail('refund');
    assert.equal(m.subject, 'Refund of your payment for the appointment of 20 Dec 2026');
    assert.match(m.text, /could not use your payment of Rs\. 1,000\.00/);
    assert.match(m.text, /refunded it in full/);
    assert.match(m.text, /Refunded: Rs\. 1,000\.00/);
    assert.match(m.text, /within a few working days/);
    assert.doesNotMatch(m.text, /We have received your payment/);
  });
  test('customer and staff text is escaped, headers are safe, no dashes', () => {
    const m = mail('payment', { firstName: '<b>A</b>', registration: '"><script>x</script>', date: 'bad\r\nBcc: x@example.test' });
    assert.doesNotMatch(m.html, /<b>A|<script/);
    assert.doesNotMatch(m.subject, /[\r\n]/);
    assert.doesNotMatch(m.subject + m.html + m.text, /[\u2013\u2014]/);
    assert.match(mail('payment', { firstName: '', registration: null }).text, /^Hello there,/);
  });
  test('delivery: one safe retry; a missing address sends nothing', async () => {
    const answers = [{ ok: false, code: 'smtp_dns', retryable: true }, { ok: true }];
    const sent = [];
    const deps = { deliver: async (e) => { sent.push(e.to); return answers.shift(); }, log: () => {}, sleep: async () => {} };
    assert.deepEqual(await deliverWithRetry(async () => ({ to: 'a@example.test', message: mail() }), deps, {}), { result: { ok: true }, attempts: 2 });
    const none = await deliverWithRetry(async () => ({ error: 'no_recipient' }), deps, {});
    assert.deepEqual([none.result.code, none.attempts, sent.length], ['no_recipient', 0, 2]);
  });
});

describe('the result page', () => {
  const paid = (metadata, amount_refunded = 0) => ({ payment_status: 'paid', payment_intent: { metadata, latest_charge: { amount_refunded } } });
  test('only a recorded payment is confirmed', () => {
    assert.equal(billPaymentState(paid({ bill_status: 'recorded' })), 'recorded');
    assert.equal(billPaymentState(paid({})), 'confirming');
    assert.equal(billPaymentState({ payment_status: 'paid', payment_intent: 'pi_1' }), 'confirming');
    assert.equal(billPaymentState(paid({}, 1)), 'not_recorded');
    assert.equal(billPaymentState(paid({ bill_status: 'recorded' }, 1)), 'refunded_later');
    assert.equal(billPaymentState({ payment_status: 'unpaid', payment_intent: null }), 'unpaid');
  });
  test('pages and the action check the customer; the pages change nothing', () => {
    const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
    for (const p of ['app/checkout/bill/success/page.tsx', 'app/checkout/bill/cancelled/page.tsx', 'lib/actions/bill.ts']) {
      assert.match(read(p), /await requireCustomer\(/, p);
    }
    assert.match(read('app/checkout/bill/success/page.tsx'), /if \(!bill\) notFound\(\)/);
    for (const p of ['success', 'cancelled']) assert.doesNotMatch(read(`app/checkout/bill/${p}/page.tsx`), /\.rpc\(|\.update\(|refund\(|expire\(/);
  });
});
