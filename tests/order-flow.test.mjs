// Task 66: a paid parts order can skip Paid and Processing (a database trigger moves it on), so
// the shop must not assume a freshly paid order is "Paid". Run: npm test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AUTO_DELIVERY_LIMIT } from '../src/config/shop.ts';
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
