// Task 55 phase 2: card, receipt and refund details. The pure mappers, the my_orders row
// mapper, and the webhook router paths that save them (fake dependencies). Run: npm test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  cardBrandLabel,
  chargeDetailsFrom,
  chargeDetailsUpdate,
  hasChargeDetails,
  nextRefund,
  refundedAmountMur,
  refundPaymentIntentId,
} from '../src/lib/stripe/charge-details.ts';
import { ORDER_COLUMNS, toOrder } from '../src/lib/orders/my-order.ts';
import { handleStripeWebhook } from '../src/lib/stripe/webhook-router.ts';

const RECEIPT = 'https://pay.stripe.com/receipts/payment/CAcaFwoVYWNjdF8xTest';

function intent(charge) {
  return { id: 'pi_1', object: 'payment_intent', latest_charge: charge };
}

function cardCharge(over = {}) {
  return {
    id: 'ch_3Test',
    object: 'charge',
    receipt_url: RECEIPT,
    payment_method_details: { type: 'card', card: { brand: 'visa', last4: '4242', wallet: null } },
    ...over,
  };
}

describe('chargeDetailsFrom (PaymentIntent with latest_charge)', () => {
  test('a card payment gives charge id, brand, last 4 and receipt URL', () => {
    assert.deepEqual(chargeDetailsFrom(intent(cardCharge())), {
      chargeId: 'ch_3Test',
      cardBrand: 'visa',
      cardLast4: '4242',
      receiptUrl: RECEIPT,
    });
  });

  test('no charge yet, or latest_charge not expanded', () => {
    const empty = { chargeId: null, cardBrand: null, cardLast4: null, receiptUrl: null };
    assert.deepEqual(chargeDetailsFrom(intent(null)), empty);
    assert.deepEqual(chargeDetailsFrom(intent('ch_3Test')), { ...empty, chargeId: 'ch_3Test' });
    assert.deepEqual(chargeDetailsFrom(null), empty);
    assert.deepEqual(chargeDetailsFrom('pi_1'), empty);
    assert.equal(hasChargeDetails(chargeDetailsFrom(intent(null))), false);
  });

  test('a wallet payment (Apple Pay, Google Pay) keeps brand and last 4', () => {
    const d = chargeDetailsFrom(intent(cardCharge({
      payment_method_details: { type: 'card', card: { brand: 'mastercard', last4: '4444', wallet: { type: 'apple_pay' } } },
    })));
    assert.equal(d.cardBrand, 'mastercard');
    assert.equal(d.cardLast4, '4444');
  });

  test('a non-card method keeps only the charge id and receipt', () => {
    const d = chargeDetailsFrom(intent(cardCharge({ payment_method_details: { type: 'link', link: {} } })));
    assert.deepEqual(d, { chargeId: 'ch_3Test', cardBrand: null, cardLast4: null, receiptUrl: RECEIPT });
  });

  test('missing or untrusted receipt URLs are dropped', () => {
    for (const receipt_url of [null, undefined, '', 'http://pay.stripe.com/receipts/x', 'https://evil.example/receipts', 'https://stripe.com.evil.example/x', 'javascript:alert(1)', `https://pay.stripe.com/${'a'.repeat(2100)}`]) {
      assert.equal(chargeDetailsFrom(intent(cardCharge({ receipt_url }))).receiptUrl, null, String(receipt_url));
    }
  });

  test('brand is normalised and shortened to the column length; last 4 must be 4 digits', () => {
    const long = chargeDetailsFrom(intent(cardCharge({ payment_method_details: { card: { brand: 'A_Very_Long_Brand_Name_Over_Twenty', last4: '4242' } } })));
    assert.equal(long.cardBrand, 'a_very_long_brand_na');
    assert.equal(long.cardBrand.length, 20);
    for (const brand of ['unknown', 'Vi sa', '<b>', 7]) {
      assert.equal(chargeDetailsFrom(intent(cardCharge({ payment_method_details: { card: { brand, last4: '4242' } } }))).cardBrand, null, String(brand));
    }
    for (const last4 of ['424', '42424', '42a2', 4242, null]) {
      assert.equal(chargeDetailsFrom(intent(cardCharge({ payment_method_details: { card: { brand: 'visa', last4 } } }))).cardLast4, null, String(last4));
    }
  });

  test('odd charge ids are dropped', () => {
    assert.equal(chargeDetailsFrom(intent(cardCharge({ id: 'ch_"; drop' }))).chargeId, null);
    assert.equal(chargeDetailsFrom(intent(cardCharge({ id: 'py_3Abc' }))).chargeId, 'py_3Abc');
  });

  test('the update only carries known values, so a later partial read never erases one', () => {
    assert.deepEqual(chargeDetailsUpdate(chargeDetailsFrom(intent(cardCharge()))), {
      StripeChargeID: 'ch_3Test',
      CardBrand: 'visa',
      CardLast4: '4242',
      ReceiptUrl: RECEIPT,
    });
    assert.deepEqual(chargeDetailsUpdate(chargeDetailsFrom(intent('ch_3Test'))), { StripeChargeID: 'ch_3Test' });
  });

  test('brand labels', () => {
    assert.equal(cardBrandLabel('visa'), 'Visa');
    assert.equal(cardBrandLabel('amex'), 'American Express');
    assert.equal(cardBrandLabel('some_new_brand'), 'Some new brand');
    assert.equal(cardBrandLabel(null), null);
  });
});

describe('refunded amounts', () => {
  test('the payment intent of a refunded charge', () => {
    assert.equal(refundPaymentIntentId({ payment_intent: 'pi_1' }), 'pi_1');
    assert.equal(refundPaymentIntentId({ payment_intent: { id: 'pi_2' } }), 'pi_2');
    assert.equal(refundPaymentIntentId({ payment_intent: null }), null);
    assert.equal(refundPaymentIntentId({ payment_intent: 'x"y' }), null);
  });

  test('MUR charges convert directly', () => {
    assert.equal(refundedAmountMur({ amount: 60250, amount_refunded: 60250, currency: 'mur' }, 602.5), 602.5);
    assert.equal(refundedAmountMur({ amount: 60250, amount_refunded: 10000, currency: 'mur' }, 602.5), 100);
    assert.equal(refundedAmountMur({ amount: 60250, amount_refunded: 0, currency: 'mur' }, 602.5), 0);
  });

  test('other charge currencies convert proportionally and never exceed the total', () => {
    // Rs. 602.50 charged as USD 13.10 (1310 cents); half refunded.
    assert.equal(refundedAmountMur({ amount: 1310, amount_refunded: 655, currency: 'usd' }, 602.5), 301.25);
    assert.equal(refundedAmountMur({ amount: 1310, amount_refunded: 1310, currency: 'usd' }, 602.5), 602.5);
    assert.equal(refundedAmountMur({ amount: 1310, amount_refunded: 1, currency: 'usd' }, 602.5), 0.46);
    assert.equal(refundedAmountMur({ amount: 60250, amount_refunded: 99999, currency: 'mur' }, 602.5), 602.5);
  });

  test('unusable charge data gives null', () => {
    for (const c of [
      { amount: 1310, amount_refunded: -1, currency: 'usd' },
      { amount: 1310, amount_refunded: 1.5, currency: 'usd' },
      { amount: 0, amount_refunded: 10, currency: 'usd' },
      { amount_refunded: 10, currency: 'usd' },
      { amount: 1310, currency: 'mur' },
    ]) {
      assert.equal(refundedAmountMur(c, 602.5), null, JSON.stringify(c));
    }
    assert.equal(refundedAmountMur({ amount: 100, amount_refunded: 100, currency: 'mur' }, 0), null);
  });

  test('nextRefund only ever goes up (duplicate, out of order, partial then full)', () => {
    const none = { refundedAmount: 0, refundedAt: null };
    assert.deepEqual(nextRefund(none, 100), { amount: 100, first: true });
    assert.deepEqual(nextRefund({ refundedAmount: 100, refundedAt: '2026-12-16T10:00:00Z' }, 602.5), { amount: 602.5, first: false });
    assert.equal(nextRefund({ refundedAmount: 100, refundedAt: '2026-12-16T10:00:00Z' }, 100), null, 'duplicate');
    assert.equal(nextRefund({ refundedAmount: 602.5, refundedAt: '2026-12-16T10:00:00Z' }, 100), null, 'older partial after full');
    assert.equal(nextRefund(none, 0), null);
    assert.equal(nextRefund({ refundedAmount: 0.1 + 0.2, refundedAt: 'x' }, 0.3), null, 'float noise is not an increase');
  });
});

describe('my_orders row mapper', () => {
  const row = {
    order_id: 91,
    order_date: '2026-12-16',
    status: 'Paid',
    fulfilment: 'Delivery',
    delivery_street: 'Royal Road',
    delivery_town: 'Curepipe',
    delivery_post_code: null,
    delivery_phone: '5555 0000',
    estimated_date: '2026-12-21',
    total: '602.50',
    paid_at: '2026-12-16T08:00:00+00:00',
    order_type: 'Parts',
    reserved_until: null,
    bike_description: null,
    bike_price: null,
    card_brand: 'visa',
    card_last4: '4242',
    receipt_url: RECEIPT,
    refunded_amount: '100.00',
    refunded_at: '2026-12-17T08:00:00+00:00',
  };

  test('the first 15 columns are unchanged and the 5 new ones are appended', () => {
    const cols = ORDER_COLUMNS.split(',');
    assert.deepEqual(cols.slice(0, 15), [
      'order_id', 'order_date', 'status', 'fulfilment', 'delivery_street', 'delivery_town', 'delivery_post_code',
      'delivery_phone', 'estimated_date', 'total', 'paid_at', 'order_type', 'reserved_until', 'bike_description', 'bike_price',
    ]);
    assert.deepEqual(cols.slice(15), ['card_brand', 'card_last4', 'receipt_url', 'refunded_amount', 'refunded_at']);
    assert.ok(!ORDER_COLUMNS.includes('*'));
  });

  test('maps card, receipt and refund details', () => {
    const o = toOrder(row);
    assert.equal(o.total, 602.5);
    assert.equal(o.cardBrand, 'visa');
    assert.equal(o.cardLast4, '4242');
    assert.equal(o.receiptUrl, RECEIPT);
    assert.equal(o.refundedAmount, 100);
    assert.equal(o.refundedAt, '2026-12-17T08:00:00+00:00');
  });

  test('orders paid before Task 55 have no details and no refund', () => {
    const o = toOrder({ ...row, card_brand: null, card_last4: null, receipt_url: null, refunded_amount: '0', refunded_at: null });
    assert.equal(o.cardBrand, null);
    assert.equal(o.receiptUrl, null);
    assert.equal(o.refundedAmount, 0);
  });
});

/* ------------------------------ webhook router ------------------------------ */

function session(over = {}) {
  return {
    id: 'cs_test_1',
    client_reference_id: '42',
    payment_status: 'paid',
    amount_total: 60250,
    currency: 'mur',
    payment_intent: 'pi_1',
    ...over,
  };
}

function charge(over = {}) {
  return { id: 'ch_3Test', object: 'charge', payment_intent: 'pi_1', amount: 60250, amount_refunded: 60250, currency: 'mur', refunded: true, ...over };
}

/** A tiny in-memory Online_Order row, so refunds behave like the real conditional update. */
function fakeDeps(over = {}) {
  const order = { orderId: 42, totalAmount: 602.5, refundedAmount: 0, refundedAt: null, pi: 'pi_1' };
  const calls = { finalize: [], refund: [], capture: [], fullRefund: [], saveRefund: [], logs: [] };
  const deps = {
    currency: 'mur',
    constructEvent: (raw, sig) => {
      if (sig !== 'good') throw new Error('No signatures found matching the expected signature for payload.');
      return JSON.parse(raw);
    },
    expectedAmountMinor: async () => 60250,
    finalize: async (...a) => {
      calls.finalize.push(a);
      return 'paid';
    },
    expire: async () => true,
    refund: async (...a) => {
      calls.refund.push(a);
    },
    recordFullRefund: async (...a) => {
      calls.fullRefund.push(a);
    },
    captureChargeDetails: async (...a) => {
      calls.capture.push(a);
    },
    findOrderByPaymentIntent: async (pi) =>
      pi === order.pi ? { orderId: order.orderId, totalAmount: order.totalAmount, refundedAmount: order.refundedAmount, refundedAt: order.refundedAt } : null,
    saveRefund: async (orderId, pi, amount, refundedAt) => {
      calls.saveRefund.push([orderId, pi, amount, refundedAt]);
      // Same rule as the real update: only when the amount goes up.
      if (orderId === order.orderId && pi === order.pi && order.refundedAmount < amount) {
        order.refundedAmount = amount;
        if (refundedAt) order.refundedAt = refundedAt;
      }
    },
    isPending: async () => true,
    refundReason: async (_pi, wasPending) => (wasPending ? 'sold_out' : 'cancelled'),
    scheduleOrderEmail: () => {},
    log: (level, message, fields) => calls.logs.push({ level, message, fields }),
    ...over,
  };
  return { deps, calls, order };
}

const event = (type, obj, extra = {}) => JSON.stringify({ id: 'evt_1', type, created: 1797408000, data: { object: obj }, ...extra });

describe('webhook: card and receipt details after payment', () => {
  test('a paid order saves the details for its order and payment intent', async () => {
    const { deps, calls } = fakeDeps();
    const r = await handleStripeWebhook(event('checkout.session.completed', session()), 'good', deps);
    assert.deepEqual(r, { status: 200, outcome: 'finalized' });
    assert.deepEqual(calls.capture, [[42, 'pi_1']]);
  });

  test('a duplicate event (already_paid) fills in details that are still missing', async () => {
    const { deps, calls } = fakeDeps({ finalize: async () => 'already_paid' });
    const r = await handleStripeWebhook(event('checkout.session.completed', session()), 'good', deps);
    assert.deepEqual(r, { status: 200, outcome: 'already_paid' });
    assert.equal(calls.capture.length, 1);
  });

  test('a Stripe or database failure while saving details never changes the response', async () => {
    const { deps, calls } = fakeDeps({
      captureChargeDetails: async () => {
        throw new TypeError('network down cus_secret');
      },
    });
    const r = await handleStripeWebhook(event('checkout.session.completed', session()), 'good', deps);
    assert.deepEqual(r, { status: 200, outcome: 'finalized' });
    const line = calls.logs.find((l) => l.fields.reason === 'charge_details_unavailable');
    assert.ok(line);
    assert.equal(line.fields.event, 'evt_1');
    assert.equal(line.fields.order, 42);
    assert.ok(!JSON.stringify(calls.logs).includes('cus_secret'), 'error messages are not logged');
  });

  test('unpaid, expired and failed sessions save nothing', async () => {
    for (const [type, over] of [
      ['checkout.session.completed', { payment_status: 'unpaid' }],
      ['checkout.session.expired', { payment_status: 'unpaid' }],
      ['checkout.session.async_payment_failed', { payment_status: 'unpaid' }],
    ]) {
      const { deps, calls } = fakeDeps();
      await handleStripeWebhook(event(type, session(over)), 'good', deps);
      assert.equal(calls.capture.length, 0, type);
    }
  });

  test('oversell: refunds, records the full refund on the order, saves no card details', async () => {
    const { deps, calls } = fakeDeps({ finalize: async () => 'refund_required' });
    const r = await handleStripeWebhook(event('checkout.session.completed', session()), 'good', deps);
    assert.deepEqual(r, { status: 200, outcome: 'refunded' });
    assert.deepEqual(calls.refund, [['pi_1', 42]]);
    assert.deepEqual(calls.fullRefund, [[42, new Date(1797408000 * 1000).toISOString()]]);
    assert.equal(calls.capture.length, 0);
  });

  test('oversell: a failure to record the refund is logged, the response stays 200', async () => {
    const { deps, calls } = fakeDeps({
      finalize: async () => 'refund_required',
      recordFullRefund: async () => {
        throw new Error('db down');
      },
    });
    const r = await handleStripeWebhook(event('checkout.session.completed', session()), 'good', deps);
    assert.deepEqual(r, { status: 200, outcome: 'refunded' });
    assert.ok(calls.logs.some((l) => l.fields.reason === 'refund_record_failed'));
  });
});

describe('webhook: charge.refunded', () => {
  test('the signature is checked like every event', async () => {
    const { deps, calls } = fakeDeps();
    const r = await handleStripeWebhook(event('charge.refunded', charge()), 'bad', deps);
    assert.deepEqual(r, { status: 400, outcome: 'bad_signature' });
    assert.equal(calls.saveRefund.length, 0);
  });

  test('a full refund is recorded with its date', async () => {
    const { deps, order } = fakeDeps();
    const r = await handleStripeWebhook(event('charge.refunded', charge()), 'good', deps);
    assert.deepEqual(r, { status: 200, outcome: 'refund_recorded' });
    assert.equal(order.refundedAmount, 602.5);
    assert.equal(order.refundedAt, new Date(1797408000 * 1000).toISOString());
  });

  test('partial then full: the amount goes up, the first date is kept', async () => {
    const { deps, order } = fakeDeps();
    await handleStripeWebhook(event('charge.refunded', charge({ amount_refunded: 10000, refunded: false })), 'good', deps);
    assert.equal(order.refundedAmount, 100);
    const firstDate = order.refundedAt;
    await handleStripeWebhook(event('charge.refunded', charge(), { id: 'evt_2', created: 1797494400 }), 'good', deps);
    assert.equal(order.refundedAmount, 602.5);
    assert.equal(order.refundedAt, firstDate);
  });

  test('duplicate and out-of-order events never lower the amount', async () => {
    const { deps, order } = fakeDeps();
    await handleStripeWebhook(event('charge.refunded', charge()), 'good', deps);
    const dup = await handleStripeWebhook(event('charge.refunded', charge()), 'good', deps);
    assert.deepEqual(dup, { status: 200, outcome: 'refund_unchanged' });
    const older = await handleStripeWebhook(event('charge.refunded', charge({ amount_refunded: 10000 })), 'good', deps);
    assert.deepEqual(older, { status: 200, outcome: 'refund_unchanged' });
    assert.equal(order.refundedAmount, 602.5);
  });

  test('concurrent deliveries: the conditional update keeps the highest amount', async () => {
    const { deps, order } = fakeDeps();
    await Promise.all([
      handleStripeWebhook(event('charge.refunded', charge()), 'good', deps),
      handleStripeWebhook(event('charge.refunded', charge({ amount_refunded: 10000 })), 'good', deps),
    ]);
    assert.equal(order.refundedAmount, 602.5);
  });

  test('no order with this payment intent: order_not_found, 200, nothing written', async () => {
    const { deps, calls } = fakeDeps();
    const r = await handleStripeWebhook(event('charge.refunded', charge({ payment_intent: 'pi_other' })), 'good', deps);
    assert.deepEqual(r, { status: 200, outcome: 'ignored_no_order' });
    assert.equal(calls.saveRefund.length, 0);
    assert.equal(calls.logs[0].fields.reason, 'order_not_found');
  });

  test('a refund without a payment intent or with unusable amounts is not written', async () => {
    const a = fakeDeps();
    assert.deepEqual(await handleStripeWebhook(event('charge.refunded', charge({ payment_intent: null })), 'good', a.deps), { status: 200, outcome: 'ignored_no_order' });
    const b = fakeDeps();
    assert.deepEqual(await handleStripeWebhook(event('charge.refunded', charge({ amount_refunded: -5 })), 'good', b.deps), { status: 200, outcome: 'manual_review' });
    assert.equal(a.calls.saveRefund.length + b.calls.saveRefund.length, 0);
  });

  test('a database failure while saving gives 500, so Stripe retries', async () => {
    const { deps } = fakeDeps({
      saveRefund: async () => {
        throw new Error('db down');
      },
    });
    assert.deepEqual(await handleStripeWebhook(event('charge.refunded', charge()), 'good', deps), { status: 500, outcome: 'error' });
  });

  test('logs carry ids and reason codes only', async () => {
    const { deps, calls } = fakeDeps();
    await handleStripeWebhook(event('charge.refunded', charge({ billing_details: { email: 'buyer@example.test' } })), 'good', deps);
    assert.ok(!JSON.stringify(calls.logs).includes('buyer@example.test'));
  });
});
