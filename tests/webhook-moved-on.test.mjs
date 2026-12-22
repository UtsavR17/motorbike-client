// Task 66: a late or repeated Stripe webhook must do nothing to an order that already moved on.
// The fake database below follows the live finalize_online_order and expire_online_order rules
// (including the trigger that moves an order on when it is paid). The SQL itself is tested in
// the Admin repository (tests/task66_sql_check.mjs). Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { sendOrderEmailOnce } from '../src/lib/email/send-once.ts';
import { handleStripeWebhook } from '../src/lib/stripe/webhook-router.ts';

const TOTAL = 602.5;

/** One order, its stock and payments, and the webhook dependencies that touch them. */
function world(over = {}) {
  const db = {
    order: { status: 'Pending Payment', fulfilment: 'Delivery', total: TOTAL, paidAt: null, session: 'cs_1', ...over },
    stock: 10,
    payments: 0,
    refunds: 0,
    emails: [],
  };
  const claimed = new Set();
  const tasks = [];
  const deps = {
    currency: 'mur',
    constructEvent: (raw) => JSON.parse(raw),
    expectedAmountMinor: async () => Math.round(db.order.total * 100),
    async finalize(_orderId, sessionId) {
      const o = db.order;
      if (o.session !== sessionId) throw new Error('finalize_online_order: SESSION_MISMATCH');
      if (o.status !== 'Pending Payment') return o.paidAt ? 'already_paid' : 'refund_required';
      db.stock -= 1;
      db.payments += 1;
      o.paidAt = '2026-12-22T10:05:00Z';
      // auto_order_flow_trg
      o.status = o.fulfilment === 'Pickup' ? 'Ready for Pickup' : o.total < 5000 ? 'Out for Delivery' : 'Paid';
      return 'paid';
    },
    async expire(_orderId, sessionId) {
      if (db.order.session === sessionId && db.order.status === 'Pending Payment') db.order.status = 'Cancelled';
    },
    refund: async () => { db.refunds += 1; },
    recordFullRefund: async () => {},
    captureChargeDetails: async () => {},
    findOrderByPaymentIntent: async () => null,
    saveRefund: async () => {},
    isPending: async () => true,
    refundReason: async (_pi, wasPending) => (wasPending ? 'sold_out' : 'cancelled'),
    scheduleOrderEmail(orderId, kind, eventId) {
      const type = kind === 'refund' ? 'refund_issued' : 'order_confirmation';
      tasks.push(sendOrderEmailOnce({ orderId, type, eventId }, {
        claim: async (id, t) => (claimed.has(`${id}:${t}`) ? null : (claimed.add(`${id}:${t}`), 1)),
        prepare: async () => ({ to: 'ada@example.test', message: { subject: 's', html: 'h', text: 't' } }),
        deliver: async () => { db.emails.push(type); return { ok: true }; },
        record: async () => {},
        log: () => {},
        sleep: async () => {},
      }));
    },
    log: () => {},
  };
  const send = async (type, id = 'evt_1') => {
    const paid = !/expired|failed/.test(type);
    const object = {
      id: 'cs_1', client_reference_id: '42', payment_status: paid ? 'paid' : 'unpaid',
      amount_total: Math.round(db.order.total * 100), currency: 'mur', payment_intent: 'pi_1',
    };
    const result = await handleStripeWebhook(JSON.stringify({ id, type, data: { object } }), 'sig', deps);
    await Promise.all(tasks);
    return result;
  };
  return { db, send };
}

const CASES = [
  ['delivery under the limit', { fulfilment: 'Delivery', total: 602.5 }, 'Out for Delivery'],
  ['store pickup', { fulfilment: 'Pickup', total: 9000 }, 'Ready for Pickup'],
  ['delivery at the limit', { fulfilment: 'Delivery', total: 5000 }, 'Paid'],
];
const LATE = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.expired',
  'checkout.session.async_payment_failed',
];

describe('webhook on an order that already moved on', () => {
  for (const [name, over, firstStatus] of CASES) {
    test(`${name}: first event finalizes it as ${firstStatus}, later events change nothing`, async () => {
      const w = world(over);
      assert.deepEqual(await w.send('checkout.session.completed'), { status: 200, outcome: 'finalized' });
      assert.equal(w.db.order.status, firstStatus);
      assert.deepEqual(w.db.emails, ['order_confirmation']);

      // Right after payment, and after staff or the delivery employee moved it on or cancelled it.
      for (const status of [firstStatus, 'Processing', 'Out for Delivery', 'Ready for Pickup', 'Completed', 'Cancelled']) {
        w.db.order.status = status;
        const before = structuredClone(w.db);
        for (const [i, type] of LATE.entries()) {
          const result = await w.send(type, `evt_late_${i}`);
          assert.equal(result.status, 200, `${type} on ${status}`);
          assert.equal(result.outcome, i < 2 ? 'already_paid' : 'expired', `${type} on ${status}`);
          assert.deepEqual(w.db, before, `${type} on ${status}: status, stock, payment, refund and email unchanged`);
        }
      }
    });
  }

  test('the webhook code never writes a status itself: only the database functions do', () => {
    for (const file of ['route.ts', 'order-email.ts']) {
      const source = readFileSync(new URL(`../src/app/api/stripe/webhook/${file}`, import.meta.url), 'utf8');
      const orderWrites = [...source.matchAll(/from\('Online_Order'\)\s*\.update\(([^)]*)/g)].map((m) => m[1]);
      if (file === 'route.ts') assert.ok(orderWrites.length >= 3, 'the updates were found');
      for (const write of orderWrites) assert.ok(!/\bStatus\b/.test(write), write);
      assert.ok(!/\.eq\('Status'/.test(source), 'no write depends on the order status');
    }
  });
});
