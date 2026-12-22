// Task 53 Item A: the Stripe webhook answered 400 because STRIPE_WEBHOOK_SECRET did not match
// the signing secret of `stripe listen`. These tests use the real Stripe signature check, show
// that a stale secret gives 400, and check that every rejection path logs one line with the
// event id, the event type and a reason code, without the body or any secret. Run: npm test
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {
  handleStripeWebhook,
  signatureReason,
  unverifiedEventIds,
} from '../src/lib/stripe/webhook-router.ts';

const stripe = new Stripe('sk_test_unit_tests_only');
const CONFIGURED = 'whsec_configured_in_env_local_for_tests';
const LISTENER = 'whsec_printed_by_stripe_listen_for_tests';

function session(over = {}) {
  return {
    id: 'cs_test_1',
    client_reference_id: '42',
    payment_status: 'paid',
    amount_total: 60250,
    currency: 'mur',
    payment_intent: 'pi_1',
    customer_email: 'buyer@example.test',
    ...over,
  };
}

const body = (type, obj, id = 'evt_test_53') => JSON.stringify({ id, object: 'event', type, data: { object: obj } });

function deps(over = {}) {
  const calls = { finalize: [], expire: [], refund: [], logs: [] };
  const d = {
    currency: 'mur',
    constructEvent: (raw, sig) => stripe.webhooks.constructEvent(raw, sig, CONFIGURED),
    expectedAmountMinor: async () => 60250,
    finalize: async (...a) => {
      calls.finalize.push(a);
      return 'paid';
    },
    expire: async (...a) => {
      calls.expire.push(a);
      return true;
    },
    refund: async (...a) => {
      calls.refund.push(a);
    },
    // Task 55 dependencies (no-ops here; tests/payment-details.test.mjs covers them).
    recordFullRefund: async () => {},
    captureChargeDetails: async () => {},
    findOrderByPaymentIntent: async () => null,
    saveRefund: async () => {},
    isPending: async () => true,
    refundReason: async (_pi, wasPending) => (wasPending ? 'sold_out' : 'cancelled'),
    scheduleOrderEmail: () => {},
    log: (level, message, fields) => calls.logs.push({ level, message, fields }),
    ...over,
  };
  return { deps: d, calls };
}

const sign = (payload, secret, extra = {}) => stripe.webhooks.generateTestHeaderString({ payload, secret, ...extra });

function assertSafeLog(calls, payload) {
  const text = JSON.stringify(calls.logs);
  for (const secret of [CONFIGURED, LISTENER]) assert.ok(!text.includes(secret), 'secret in log');
  assert.ok(!text.includes('buyer@example.test'), 'body data in log');
  assert.ok(!text.includes(payload), 'raw body in log');
}

describe('webhook signing secret (the Task 53 cause)', () => {
  test('an event signed with a different secret than STRIPE_WEBHOOK_SECRET is rejected with 400', async () => {
    const payload = body('checkout.session.completed', session());
    const { deps: d, calls } = deps();
    const r = await handleStripeWebhook(payload, sign(payload, LISTENER), d);
    assert.deepEqual(r, { status: 400, outcome: 'bad_signature' });
    assert.equal(calls.finalize.length + calls.expire.length + calls.refund.length, 0);
    assert.equal(calls.logs.length, 1);
    assert.equal(calls.logs[0].level, 'error');
    assert.deepEqual(calls.logs[0].fields, {
      event: 'evt_test_53',
      type: 'checkout.session.completed',
      order: null,
      reason: 'signature_invalid',
    });
    assert.match(calls.logs[0].message, /STRIPE_WEBHOOK_SECRET/);
    assertSafeLog(calls, payload);
  });
  test('the same event signed with the configured secret is finalized', async () => {
    const payload = body('checkout.session.completed', session());
    const { deps: d, calls } = deps();
    const r = await handleStripeWebhook(payload, sign(payload, CONFIGURED), d);
    assert.deepEqual(r, { status: 200, outcome: 'finalized' });
    assert.deepEqual(calls.finalize, [[42, 'cs_test_1', 'pi_1']]);
  });
  test('a body changed after signing is rejected', async () => {
    const payload = body('checkout.session.completed', session());
    const { deps: d } = deps();
    const r = await handleStripeWebhook(payload.replace('60250', '1'), sign(payload, CONFIGURED), d);
    assert.equal(r.status, 400);
  });
  test('an old timestamp is reported as signature_expired', async () => {
    const payload = body('checkout.session.completed', session());
    const { deps: d, calls } = deps();
    const old = Math.floor(Date.now() / 1000) - 3600;
    const r = await handleStripeWebhook(payload, sign(payload, CONFIGURED, { timestamp: old }), d);
    assert.equal(r.status, 400);
    assert.equal(calls.logs[0].fields.reason, 'signature_expired');
  });
  test('a malformed header and a missing header have their own reason codes', async () => {
    const payload = body('checkout.session.completed', session());
    const a = deps();
    assert.equal((await handleStripeWebhook(payload, 'not-a-stripe-header', a.deps)).status, 400);
    assert.equal(a.calls.logs[0].fields.reason, 'signature_header_malformed');
    const b = deps();
    assert.equal((await handleStripeWebhook(payload, null, b.deps)).status, 400);
    assert.equal(b.calls.logs[0].fields.reason, 'signature_missing');
    assert.equal(b.calls.logs[0].fields.event, 'evt_test_53');
  });
});

describe('webhook reason codes', () => {
  const cases = [
    ['not paid yet', 'checkout.session.completed', session({ payment_status: 'unpaid' }), {}, 'ignored_unpaid', 'not_paid'],
    ['no order reference', 'checkout.session.completed', session({ client_reference_id: null }), {}, 'ignored_no_order', 'order_ref_invalid'],
    ['ended without order reference', 'checkout.session.expired', session({ client_reference_id: 'x' }), {}, 'ignored_no_order', 'order_ref_invalid'],
    ['no payment intent', 'checkout.session.completed', session({ payment_intent: null }), {}, 'manual_review', 'payment_intent_missing'],
    ['unknown order amount', 'checkout.session.completed', session(), { expectedAmountMinor: async () => null }, 'manual_review', 'order_amount_unknown'],
    ['currency mismatch', 'checkout.session.completed', session({ currency: 'usd' }), {}, 'manual_review', 'currency_mismatch'],
    ['amount mismatch', 'checkout.session.completed', session({ amount_total: 1 }), {}, 'manual_review', 'amount_mismatch'],
    ['order not found', 'checkout.session.completed', session(), { finalize: async () => { throw new Error('finalize_online_order: ORDER_NOT_FOUND'); } }, 'manual_review', 'order_not_found'],
    ['session mismatch', 'checkout.session.completed', session(), { finalize: async () => { throw new Error('finalize_online_order: SESSION_MISMATCH'); } }, 'manual_review', 'session_mismatch'],
    ['other event type', 'payment_intent.created', {}, {}, 'ignored', 'event_type_ignored'],
  ];
  for (const [name, type, obj, over, outcome, reason] of cases) {
    test(`${name}: 200, ${outcome}, logged as ${reason}`, async () => {
      const payload = body(type, obj);
      const { deps: d, calls } = deps(over);
      const r = await handleStripeWebhook(payload, sign(payload, CONFIGURED), d);
      assert.deepEqual(r, { status: 200, outcome });
      assert.equal(calls.finalize.length + calls.refund.length, 0);
      const line = calls.logs.find((l) => l.fields.reason);
      assert.ok(line, 'a reason-coded log line');
      assert.equal(line.fields.reason, reason);
      assert.equal(line.fields.event, 'evt_test_53');
      assert.equal(line.fields.type, type);
      assertSafeLog(calls, payload);
    });
  }
  test('a temporary failure stays 500 (Stripe retries) and is logged as processing_error', async () => {
    const payload = body('checkout.session.completed', session());
    const { deps: d, calls } = deps({ expectedAmountMinor: async () => { throw new Error('network down'); } });
    const r = await handleStripeWebhook(payload, sign(payload, CONFIGURED), d);
    assert.deepEqual(r, { status: 500, outcome: 'error' });
    assert.equal(calls.logs[0].fields.reason, 'processing_error');
    assert.ok(!JSON.stringify(calls.logs).includes('network down'));
  });
  test('a paid order logs no reason code', async () => {
    const payload = body('checkout.session.completed', session());
    const { deps: d, calls } = deps();
    await handleStripeWebhook(payload, sign(payload, CONFIGURED), d);
    assert.ok(calls.logs.every((l) => !('reason' in l.fields)));
  });
});

describe('unverified ids for logging', () => {
  test('only id and type shaped like Stripe values are kept', () => {
    assert.deepEqual(unverifiedEventIds(body('checkout.session.completed', {})), { event: 'evt_test_53', type: 'checkout.session.completed' });
    assert.deepEqual(unverifiedEventIds(JSON.stringify({ id: 'evt_1"}\n<script>', type: 'Bad Type!' })), { event: null, type: null });
    assert.deepEqual(unverifiedEventIds('not json'), { event: null, type: null });
    assert.deepEqual(unverifiedEventIds('x'.repeat(600_000)), { event: null, type: null });
  });
  test('signature errors map to reason codes', () => {
    assert.equal(signatureReason(new Error('Timestamp outside the tolerance zone')), 'signature_expired');
    assert.equal(signatureReason(new Error('Unable to extract timestamp and signatures from header')), 'signature_header_malformed');
    assert.equal(signatureReason(new Error('No signatures found matching the expected signature for payload.')), 'signature_invalid');
    assert.equal(signatureReason('odd'), 'signature_invalid');
  });
});
