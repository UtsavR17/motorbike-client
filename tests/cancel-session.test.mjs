// Cancelling an unpaid order closes its Stripe payment page, and a payment that still gets
// through is refunded with the right reason. Run: npm test
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, test } from 'node:test';
import { composeOrderEmail } from '../src/lib/email/compose.ts';
import { cancelThenClose, expireOrderSessions, MAX_OPEN_SESSIONS } from '../src/lib/stripe/expire-sessions.ts';
import { refundReasonFrom, refundReasonOfIntent } from '../src/lib/stripe/refund-reason.ts';
import { handleStripeWebhook } from '../src/lib/stripe/webhook-router.ts';

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

/** A fake Stripe with open sessions; `refuse` lists sessions that were paid or expired meanwhile. */
function stripe(open, { refuse = [], down = false } = {}) {
  const expired = [];
  const logs = [];
  return {
    expired,
    logs,
    deps: {
      async *listOpen() {
        if (down) throw Object.assign(new Error('connect sk_test_secret'), { name: 'StripeConnectionError' });
        yield* open;
      },
      async expire(id) {
        if (refuse.includes(id)) throw Object.assign(new Error('not open'), { name: 'StripeInvalidRequestError' });
        expired.push(id);
      },
      log: (level, message, fields) => logs.push({ level, message, fields }),
    },
  };
}
const OPEN = [
  { id: 'cs_other', client_reference_id: '1130' },
  { id: 'cs_113', client_reference_id: '113' },
  { id: 'cs_none', client_reference_id: null },
  { id: 'cs_112', client_reference_id: '112' },
];

describe('expireOrderSessions', () => {
  test('expires only the session of the cancelled order', async () => {
    const s = stripe(OPEN);
    assert.equal(await expireOrderSessions([113], s.deps), 1);
    assert.deepEqual(s.expired, ['cs_113']);
  });
  test('several cancelled reservations: each open page is closed', async () => {
    const s = stripe(OPEN);
    assert.equal(await expireOrderSessions([113, 112, 90], s.deps), 2);
    assert.deepEqual(s.expired, ['cs_113', 'cs_112']);
  });
  test('already expired or paid (not in the open list): nothing to do, no error', async () => {
    const s = stripe([]);
    assert.equal(await expireOrderSessions([113], s.deps), 0);
    assert.equal(s.logs.length, 0);
  });
  test('paid at the same moment: Stripe refuses, the others are still closed, nothing is thrown', async () => {
    const s = stripe(OPEN, { refuse: ['cs_113'] });
    assert.equal(await expireOrderSessions([113, 112], s.deps), 1);
    assert.deepEqual(s.expired, ['cs_112']);
    assert.equal(s.logs.filter((l) => l.level === 'error').length, 1);
  });
  test('Stripe down: resolves, and the log has the order and the error name only', async () => {
    const s = stripe(OPEN, { down: true });
    assert.equal(await expireOrderSessions([113], s.deps), 0);
    assert.deepEqual(s.logs[0].fields, { order: 113, error: 'StripeConnectionError' });
    assert.ok(!JSON.stringify(s.logs).includes('sk_test'));
  });
  test('no orders: Stripe is not called; the number of sessions read is limited', async () => {
    let read = 0;
    const deps = { ...stripe([]).deps, async *listOpen() { for (;;) { read += 1; yield { id: 'x', client_reference_id: '1' }; } } };
    await expireOrderSessions([], deps);
    assert.equal(read, 0);
    await expireOrderSessions([113], deps);
    assert.equal(read, MAX_OPEN_SESSIONS);
  });
});

describe('cancelThenClose', () => {
  const run = async (cancel, close = () => {}) => {
    const steps = [];
    const result = await cancelThenClose(113, {
      cancel: async (id) => { steps.push(`cancel ${id}`); return cancel; },
      close: (id) => { steps.push(`close ${id}`); close(); },
      log: () => {},
    });
    return { result, steps };
  };
  test('the database cancels first, then the page is closed', async () => {
    assert.deepEqual(await run(true), { result: true, steps: ['cancel 113', 'close 113'] });
  });
  test("another customer's order or a paid order: not cancelled, Stripe is not touched", async () => {
    assert.deepEqual(await run(false), { result: false, steps: ['cancel 113'] });
  });
  test('closing fails: the order is still cancelled', async () => {
    assert.equal((await run(true, () => { throw new Error('down'); })).result, true);
  });
});

describe('every cancellation closes the page', () => {
  test('only cancel-order.ts calls the database cancellation, so no caller can skip Stripe', () => {
    const users = [];
    (function walk(dir) {
      for (const name of readdirSync(new URL(dir, import.meta.url))) {
        const path = `${dir}${name}`;
        if (statSync(new URL(path, import.meta.url)).isDirectory()) walk(`${path}/`);
        else if (/cancelMyPendingOrder/.test(readFileSync(new URL(path, import.meta.url), 'utf8'))) users.push(path.replace('../src/', ''));
      }
    })('../src/');
    assert.deepEqual(users.sort(), ['lib/account/orders.ts', 'lib/checkout/cancel-order.ts']);
  });
  test('Stripe is called after the response, with short limits', () => {
    assert.match(read('lib/checkout/cancel-order.ts'), /after\(async \(\) => \{/);
    assert.match(read('lib/stripe/server.ts'), /EXPIRE_OPTIONS = \{ timeout: 5000, maxNetworkRetries: 0 \}/);
  });
  test('a second reservation closes the earlier pages once the new one exists', () => {
    const text = read('lib/actions/reservation.ts');
    const created = text.indexOf("rpc('create_bike_reservation'");
    assert.ok(created > 0 && text.indexOf('closePaymentPages(await listMyCancelledReservationIds())') > created);
    assert.match(read('lib/account/orders.ts'), /from\('my_orders'\)\s*\.select\('order_id'\)\s*\.eq\('order_type', 'Reservation'\)\s*\.eq\('status', 'Cancelled'\)/);
  });
});

/** Webhook world: an order, its status, and the reason stored on the payment intent. */
function webhook(status, { soldOut = false, fail = {} } = {}) {
  const state = { status, metadata: {}, refunds: 0, emails: [] };
  const deps = {
    currency: 'mur',
    constructEvent: (raw) => JSON.parse(raw),
    expectedAmountMinor: async () => 8500,
    isPending: async () => {
      if (fail.isPending) throw new Error('read failed');
      return state.status === 'Pending Payment';
    },
    async refundReason(_pi, wasPending) {
      if (fail.reason) throw new Error('stripe slow');
      if (wasPending) state.metadata.cancel_reason = 'sold_out';
      return refundReasonFrom(state.metadata);
    },
    async finalize() {
      if (state.status !== 'Pending Payment') return 'refund_required';
      state.status = soldOut ? 'Cancelled' : 'Paid';
      return soldOut ? 'refund_required' : 'paid';
    },
    async refund() {
      if (fail.refundOnce) { fail.refundOnce = false; throw new Error('stripe down'); }
      state.refunds += 1;
    },
    recordFullRefund: async () => {},
    captureChargeDetails: async () => {},
    scheduleOrderEmail: (_id, kind, _event, reason) => state.emails.push([kind, reason]),
    log: () => {},
  };
  const object = { id: 'cs_113', client_reference_id: '113', payment_status: 'paid', amount_total: 8500, currency: 'mur', payment_intent: 'pi_1' };
  const send = () => handleStripeWebhook(JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', data: { object } }), 'sig', deps);
  return { state, send };
}

describe('a payment on an order that is already cancelled', () => {
  test('refunded once, reason "cancelled", the order stays Cancelled', async () => {
    const w = webhook('Cancelled');
    assert.deepEqual(await w.send(), { status: 200, outcome: 'refunded' });
    assert.deepEqual(w.state, { status: 'Cancelled', metadata: {}, refunds: 1, emails: [['refund', 'cancelled']] });
  });
  test('an item that really sold out keeps the reason "sold_out", also on a retried event', async () => {
    const w = webhook('Pending Payment', { soldOut: true, fail: { refundOnce: true } });
    assert.equal((await w.send()).status, 500);
    assert.deepEqual(w.state.emails, []);
    assert.equal((await w.send()).outcome, 'refunded');
    assert.deepEqual(w.state.emails, [['refund', 'sold_out']]);
  });
  test('a failure to read the status or the reason never stops a payment or a refund', async () => {
    const paid = webhook('Pending Payment', { fail: { isPending: true } });
    assert.equal((await paid.send()).outcome, 'finalized');
    const refunded = webhook('Cancelled', { fail: { isPending: true, reason: true } });
    assert.equal((await refunded.send()).outcome, 'refunded');
    assert.deepEqual(refunded.state.emails, [['refund', 'cancelled']]);
  });
  test('success page reason: only a stored sold_out counts', () => {
    assert.equal(refundReasonOfIntent({ metadata: { cancel_reason: 'sold_out' } }), 'sold_out');
    for (const intent of [null, 'pi_1', {}, { metadata: null }, { metadata: { order_id: '113' } }]) {
      assert.equal(refundReasonOfIntent(intent), 'cancelled');
    }
    assert.match(read('lib/stripe/server.ts'), /expand: \['payment_intent'\]/);
  });
  test('refund email wording for a cancelled order and a cancelled reservation', () => {
    const order = {
      id: 113, date: '2026-12-22', status: 'Cancelled', fulfilment: 'Pickup', street: null, town: null, postCode: null, phone: null,
      estimatedDate: null, total: 85, paidAt: null, orderType: 'Parts', reservedUntil: null, bikeDescription: null, bikePrice: null,
      cardBrand: null, cardLast4: null, receiptUrl: null, refundedAmount: 85, refundedAt: '2026-12-22T15:00:00Z',
    };
    const buyer = { firstName: 'Ada', lastName: 'L', email: 'ada@example.test' };
    const text = (over) => composeOrderEmail('refund_issued', { ...order, ...over }, [], buyer, 'http://localhost:3000', 'cancelled').message.text;
    assert.ok(text({}).includes('Order ORD-000113 was cancelled before your payment completed, so we refunded your payment in full: Rs. 85.00.'));
    const reservation = text({ orderType: 'Reservation', bikePrice: 850 });
    assert.ok(reservation.includes('Reservation ORD-000113 was cancelled before your payment completed, so we refunded your deposit in full: Rs. 85.00.'));
    for (const t of [text({}), reservation]) assert.ok(!/sold out|no longer available/.test(t));
  });
});
