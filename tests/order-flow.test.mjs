// Task 66: a paid parts order can skip Paid and Processing (a database trigger moves it on), so
// the shop must not assume a freshly paid order is "Paid". Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { AUTO_DELIVERY_LIMIT } from '../src/config/shop.ts';
import { composeOrderEmail } from '../src/lib/email/compose.ts';
import { buildOrderDocument, estimateOf, paymentStatusOf } from '../src/lib/orders/documents.ts';
import { orderSteps } from '../src/lib/orders/progress.ts';
import { orderStatusLabel } from '../src/lib/orders/status.ts';

function order(over = {}) {
  return {
    id: 91,
    date: '2026-12-22',
    status: 'Paid',
    fulfilment: 'Delivery',
    street: 'Royal Road',
    town: 'Curepipe',
    postCode: null,
    phone: '5555 0000',
    estimatedDate: '2026-12-24',
    total: 602.5,
    paidAt: '2026-12-22T10:05:00Z',
    orderType: 'Parts',
    reservedUntil: null,
    bikeDescription: null,
    bikePrice: null,
    cardBrand: 'visa',
    cardLast4: '4242',
    receiptUrl: null,
    refundedAmount: 0,
    refundedAt: null,
    ...over,
  };
}

/** "Paid* Processing" style summary: a star marks a step that is done. */
const steps = (over) => orderSteps(order(over)).map((s) => s.label + (s.done ? '*' : '')).join(' > ');

describe('order progress steps', () => {
  test('small home delivery: no Processing step', () => {
    assert.equal(steps({ status: 'Out for Delivery' }), 'Paid* > Out for delivery* > Delivered');
    assert.equal(steps({ status: 'Completed' }), 'Paid* > Out for delivery* > Delivered*');
  });
  test('store pickup, any total: no Processing step', () => {
    for (const total of [100, 20000]) {
      const pickup = { fulfilment: 'Pickup', total };
      assert.equal(steps({ ...pickup, status: 'Ready for Pickup' }), 'Paid* > Ready for pickup* > Completed');
      assert.equal(steps({ ...pickup, status: 'Completed' }), 'Paid* > Ready for pickup* > Completed*');
    }
  });
  test('home delivery at or over the limit: handled by staff, with Processing', () => {
    const big = { total: AUTO_DELIVERY_LIMIT };
    assert.equal(steps({ ...big, status: 'Paid' }), 'Paid* > Processing > Out for delivery > Delivered');
    assert.equal(steps({ ...big, status: 'Processing' }), 'Paid* > Processing* > Out for delivery > Delivered');
    assert.equal(steps({ ...big, status: 'Out for Delivery' }), 'Paid* > Processing* > Out for delivery* > Delivered');
    assert.equal(steps({ ...big, status: 'Completed' }), 'Paid* > Processing* > Out for delivery* > Delivered*');
  });
  test('the limit is strictly under: one cent below skips Processing', () => {
    assert.equal(steps({ total: AUTO_DELIVERY_LIMIT - 0.01, status: 'Out for Delivery' }), 'Paid* > Out for delivery* > Delivered');
  });
  test('an order still Paid or Processing keeps the step (trigger not installed, or an older order)', () => {
    assert.equal(steps({ status: 'Paid' }), 'Paid* > Processing > Out for delivery > Delivered');
    assert.equal(steps({ fulfilment: 'Pickup', status: 'Processing' }), 'Paid* > Processing* > Ready for pickup > Completed');
  });
  test('reservations are unchanged', () => {
    const r = { orderType: 'Reservation', fulfilment: 'Pickup' };
    assert.equal(steps({ ...r, status: 'Paid' }), 'Deposit paid* > Reserved* > Collected');
    assert.equal(steps({ ...r, status: 'Completed' }), 'Deposit paid* > Reserved* > Collected*');
  });
});

describe('completed label', () => {
  test('a completed home delivery is Delivered; pickup and reservations are not', () => {
    assert.equal(orderStatusLabel('Parts', 'Completed', 'Delivery'), 'Delivered');
    assert.equal(orderStatusLabel('Parts', 'Completed', 'Pickup'), 'Completed');
    assert.equal(orderStatusLabel('Reservation', 'Completed', 'Pickup'), 'Collected');
  });
});

const COLLECT = 'You can collect your order from 23 Dec 2099, the next working day after you ordered';

describe('dates shown with a status', () => {
  const pickup = { fulfilment: 'Pickup', street: null, town: null, phone: null, estimatedDate: '2099-12-23' };

  test('Ready for Pickup says from which date, the next working day, the order can be collected', () => {
    assert.equal(estimateOf(order({ ...pickup, status: 'Ready for Pickup' })), COLLECT);
  });
  test('Ready for Pickup without a date still promises the next working day only', () => {
    assert.equal(
      estimateOf(order({ ...pickup, status: 'Ready for Pickup', estimatedDate: null })),
      'You can collect your order from the next working day after you ordered',
    );
  });
  test('the order page and the success page show this sentence through FulfilmentDetails', () => {
    const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
    assert.match(read('components/orders/OrderSummary.tsx'), /const estimate = estimateOf\(order\)/);
    for (const page of ['app/account/orders/[orderId]/page.tsx', 'app/checkout/success/page.tsx']) {
      assert.match(read(page), /<FulfilmentDetails order=\{order\} \/>/, page);
    }
  });
  test('before that, a pickup keeps its "from" date', () => {
    for (const status of ['Pending Payment', 'Paid', 'Processing']) {
      assert.equal(estimateOf(order({ ...pickup, status })), 'Ready for pickup from 23 Dec 2099');
    }
  });
  test('Out for Delivery keeps the estimated delivery date', () => {
    assert.equal(estimateOf(order({ status: 'Out for Delivery' })), 'Estimated delivery by 24 Dec 2026');
  });
  test('Completed and Cancelled show no estimate', () => {
    for (const status of ['Completed', 'Cancelled']) {
      assert.equal(estimateOf(order({ status })), null);
      assert.equal(estimateOf(order({ ...pickup, status })), null);
    }
  });
});

describe('confirmation email and documents of an order that already moved on', () => {
  const buyer = { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.test' };
  const items = [{ stockId: 1, description: 'Oil filter', quantity: 1, unitPrice: 602.5 }];

  test('invoice, receipt and payment status depend on paid_at, not on the status', () => {
    for (const status of ['Paid', 'Processing', 'Ready for Pickup', 'Out for Delivery', 'Completed']) {
      const o = order({ status });
      assert.equal(paymentStatusOf(o), 'Paid', status);
      const doc = buildOrderDocument(o, items, buyer);
      assert.equal(doc.paid, true, status);
      assert.equal(doc.cancelled, false, status);
    }
  });
  test('pickup email: paid, with the collection date and no wording that it is ready now', () => {
    const o = order({ status: 'Ready for Pickup', fulfilment: 'Pickup', estimatedDate: '2099-12-23' });
    const { message } = composeOrderEmail('order_confirmation', o, items, buyer, 'http://localhost:3000');
    for (const part of [message.html, message.text]) {
      assert.ok(part.includes(COLLECT));
      assert.ok(!/ready for pickup|\bnow\b/i.test(part));
    }
    assert.ok(message.text.includes('Payment status: Paid'));
  });
  test('delivery email: keeps the estimated date', () => {
    const { message } = composeOrderEmail('order_confirmation', order({ status: 'Out for Delivery' }), items, buyer, 'http://localhost:3000');
    assert.ok(message.text.includes('Estimated delivery by 24 Dec 2026'));
  });
});
