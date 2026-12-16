// Task 55 phase 3: the invoice, receipt and order summary model, the formatting helpers and
// a structure check that customer pages never use the service-role client. Run: npm test
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BUSINESS, VAT_NOTE } from '../src/config/shop.ts';
import { formatAmount, formatDateTimeMauritius, formatInvoiceNumber } from '../src/lib/format.ts';
import {
  RESERVATION_INVOICE_NOTE,
  buildOrderDocument,
  cancellationText,
  paidByText,
  paymentStatusOf,
  subtotalOf,
} from '../src/lib/orders/documents.ts';

const BUYER = { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.test' };

function order(over = {}) {
  return {
    id: 91,
    date: '2026-12-16',
    status: 'Paid',
    fulfilment: 'Delivery',
    street: 'Royal Road',
    town: 'Curepipe',
    postCode: '74404',
    phone: '5555 0000',
    estimatedDate: '2026-12-21',
    total: 602.5,
    // 20:30 UTC on the 16th is 00:30 on the 17th in Mauritius.
    paidAt: '2026-12-16T20:30:00+00:00',
    orderType: 'Parts',
    reservedUntil: null,
    bikeDescription: null,
    bikePrice: null,
    cardBrand: 'visa',
    cardLast4: '4242',
    receiptUrl: 'https://pay.stripe.com/receipts/payment/test',
    refundedAmount: 0,
    refundedAt: null,
    ...over,
  };
}

const ITEMS = [
  { stockId: 1, description: 'Chain kit - DID (520)', quantity: 2, unitPrice: 250.25 },
  { stockId: 2, description: 'Oil filter - HiFlo', quantity: 1, unitPrice: 102 },
];

function reservation(over = {}) {
  return order({
    orderType: 'Reservation',
    fulfilment: 'Pickup',
    street: null,
    town: null,
    postCode: null,
    phone: null,
    total: 18500,
    bikePrice: 185000,
    bikeDescription: 'Honda CB500F (2026, Red)',
    reservedUntil: '2026-12-23',
    ...over,
  });
}

describe('formatting', () => {
  test('invoice number, two-decimal amounts and Mauritius date and time', () => {
    assert.equal(formatInvoiceNumber(91), 'INV-000091');
    assert.equal(formatAmount(0), 'Rs. 0.00');
    assert.equal(formatAmount(1250), 'Rs. 1,250.00');
    assert.equal(formatAmount(258.755), 'Rs. 258.76');
    assert.equal(formatDateTimeMauritius('2026-12-16T10:05:00Z'), '16 Dec 2026, 14:05');
    assert.equal(formatDateTimeMauritius(null), null);
    assert.equal(formatDateTimeMauritius('not a date'), null);
  });
});

describe('paid parts order (delivery)', () => {
  const doc = buildOrderDocument(order(), ITEMS, BUYER);

  test('numbers, dates and references', () => {
    assert.equal(doc.kind, 'parts');
    assert.equal(doc.orderRef, 'ORD-000091');
    assert.equal(doc.invoiceNumber, 'INV-000091');
    assert.equal(doc.invoiceTitle, 'Invoice');
    assert.equal(doc.issueDate, '17 Dec 2026', 'the invoice date is the Mauritius date of payment');
    assert.equal(doc.paidAtText, '17 Dec 2026, 00:30');
  });

  test('lines, subtotal, free delivery and total', () => {
    assert.deepEqual(doc.lines.map((l) => l.lineTotal), [500.5, 102]);
    assert.equal(doc.subtotal, 602.5);
    assert.deepEqual(doc.delivery, { label: 'Delivery', amount: 0, text: 'Free (Rs. 0.00)' });
    assert.equal(doc.total, 602.5);
    assert.ok(!JSON.stringify(doc).toLowerCase().includes('discount'), 'no discount row');
  });

  test('seller from config, buyer from the customer plus the delivery snapshot', () => {
    assert.ok(doc.seller.name.includes(BUSINESS.legalName));
    assert.equal(doc.seller.brn, BUSINESS.brn);
    assert.equal(doc.seller.vatNote, VAT_NOTE);
    assert.equal(doc.buyer.name, 'Ada Lovelace');
    assert.deepEqual(doc.buyer.lines, ['ada@example.test', 'Royal Road', 'Curepipe', '74404', 'Phone 5555 0000']);
    assert.equal(doc.fulfilment, 'Home delivery to Royal Road, Curepipe, 74404');
  });

  test('payment status, method and no banners', () => {
    assert.equal(doc.paid, true);
    assert.equal(doc.paymentStatus, 'Paid');
    assert.equal(doc.paidBy, 'Card (Visa ending 4242) via Stripe');
    assert.deepEqual(doc.banners, []);
    assert.equal(doc.refundLine, null);
    assert.deepEqual(doc.notes, [VAT_NOTE]);
  });
});

describe('other states', () => {
  test('store pickup: no address on the buyer block, a free pickup row', () => {
    const doc = buildOrderDocument(order({ fulfilment: 'Pickup', street: null, town: null, postCode: null, phone: null }), ITEMS, BUYER);
    assert.deepEqual(doc.buyer.lines, ['ada@example.test']);
    assert.deepEqual(doc.delivery, { label: 'Store pickup', amount: 0, text: 'Free (Rs. 0.00)' });
    assert.equal(doc.fulfilment, 'Store pickup at the dealership');
  });

  test('cancelled after payment, refund not recorded yet', () => {
    const o = order({ status: 'Cancelled' });
    const doc = buildOrderDocument(o, ITEMS, BUYER);
    assert.deepEqual(doc.banners, ['Cancelled']);
    assert.equal(doc.paymentStatus, 'Paid');
    assert.match(cancellationText(o), /will be refunded by the dealership/);
    assert.doesNotMatch(cancellationText(o), /was refunded/, 'never claims a refund that is not recorded');
  });

  test('full refund', () => {
    const o = order({ status: 'Cancelled', refundedAmount: 602.5, refundedAt: '2026-12-18T06:00:00+00:00' });
    const doc = buildOrderDocument(o, ITEMS, BUYER);
    assert.equal(doc.paymentStatus, 'Refunded');
    assert.equal(doc.refundLine, 'Refunded Rs. 602.50 on 18 Dec 2026');
    assert.deepEqual(doc.banners, ['Cancelled', 'Refunded Rs. 602.50 on 18 Dec 2026']);
    assert.equal(cancellationText(o), 'This order was cancelled. Your payment of Rs. 602.50 was refunded on 18 Dec 2026. It appears on your card within a few working days.');
  });

  test('partial refund on an active order', () => {
    const o = order({ status: 'Processing', refundedAmount: 102, refundedAt: '2026-12-18T06:00:00+00:00' });
    const doc = buildOrderDocument(o, ITEMS, BUYER);
    assert.equal(doc.paymentStatus, 'Partially refunded');
    assert.equal(doc.refundLine, 'Partially refunded Rs. 102.00 on 18 Dec 2026');
    assert.deepEqual(doc.banners, ['Partially refunded Rs. 102.00 on 18 Dec 2026']);
  });

  test('sold out before payment completed: refunded although never marked paid', () => {
    const o = order({ status: 'Cancelled', paidAt: null, cardBrand: null, cardLast4: null, refundedAmount: 602.5, refundedAt: '2026-12-16T08:00:00Z' });
    assert.equal(paymentStatusOf(o), 'Refunded');
    assert.match(cancellationText(o), /Your payment of Rs\. 602\.50 was refunded on 16 Dec 2026/);
    assert.equal(buildOrderDocument(o, ITEMS, BUYER).paid, false, 'no invoice or receipt for it');
  });

  test('awaiting payment and cancelled before payment', () => {
    assert.equal(paymentStatusOf(order({ status: 'Pending Payment', paidAt: null })), 'Awaiting payment');
    const cancelled = order({ status: 'Cancelled', paidAt: null });
    assert.equal(paymentStatusOf(cancelled), 'Not charged');
    assert.match(cancellationText(cancelled), /Nothing was charged/);
    assert.equal(paidByText(cancelled), null);
  });

  test('missing card details (orders paid before Task 55)', () => {
    const doc = buildOrderDocument(order({ cardBrand: null, cardLast4: null, receiptUrl: null }), ITEMS, BUYER);
    assert.equal(doc.paidBy, 'Card details not recorded');
    assert.equal(doc.receiptUrl, null);
    assert.equal(paidByText(order({ cardLast4: null })), 'Card (Visa) via Stripe');
    assert.equal(paidByText(order({ cardBrand: 'amex', cardLast4: '0005' })), 'Card (American Express ending 0005) via Stripe');
  });

  test('rounding: line totals and the subtotal use whole cents', () => {
    const items = [
      { stockId: 1, description: 'A', quantity: 3, unitPrice: 33.33 },
      { stockId: 2, description: 'B', quantity: 7, unitPrice: 0.1 },
      { stockId: 3, description: 'C', quantity: 10, unitPrice: 19.99 },
    ];
    assert.equal(subtotalOf(items), 300.59);
    const doc = buildOrderDocument(order({ total: 300.59 }), items, BUYER);
    assert.deepEqual(doc.lines.map((l) => l.lineTotal), [99.99, 0.7, 199.9]);
    assert.equal(doc.subtotal, 300.59);
  });
});

describe('reservations', () => {
  test('paid reservation: deposit invoice with price, deposit, balance and visit-by date', () => {
    const doc = buildOrderDocument(reservation(), [], BUYER);
    assert.equal(doc.kind, 'reservation');
    assert.equal(doc.invoiceTitle, 'Deposit invoice');
    assert.deepEqual(doc.lines, [{ description: 'Deposit (10%): Honda CB500F (2026, Red)', quantity: 1, unitPrice: 18500, lineTotal: 18500 }]);
    assert.equal(doc.delivery, null);
    assert.equal(doc.total, 18500);
    assert.deepEqual(doc.reservation, {
      bikeDescription: 'Honda CB500F (2026, Red)',
      bikePrice: 185000,
      depositPercent: 10,
      deposit: 18500,
      balance: 166500,
      visitBy: '23 Dec 2026',
    });
    assert.deepEqual(doc.notes, [RESERVATION_INVOICE_NOTE, VAT_NOTE]);
    assert.equal(doc.fulfilment, 'Collect from the dealership');
    assert.deepEqual(doc.buyer.lines, ['ada@example.test']);
  });

  test('cancelled reservation, deposit refunded', () => {
    const o = reservation({ status: 'Cancelled', refundedAmount: 18500, refundedAt: '2026-12-19T06:00:00Z' });
    const doc = buildOrderDocument(o, [], BUYER);
    assert.equal(doc.paymentStatus, 'Refunded');
    assert.deepEqual(doc.banners, ['Cancelled', 'Refunded Rs. 18,500.00 on 19 Dec 2026']);
    assert.match(cancellationText(o), /^This reservation was cancelled and the motorcycle is no longer held for you\. Your deposit of Rs\. 18,500\.00 was refunded/);
  });

  test('unknown price: balance is confirmed at the dealership', () => {
    assert.equal(buildOrderDocument(reservation({ bikePrice: null }), [], BUYER).reservation.balance, null);
  });
});

describe('customer pages never use the service-role client', () => {
  const SRC = fileURLToPath(new URL('../src/', import.meta.url));
  const files = [];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(name)) files.push(path);
    }
  })(SRC);
  const rel = (p) => relative(SRC, p).replaceAll('\\', '/');

  test('only the Stripe webhook route imports lib/supabase/admin', () => {
    const importers = files.filter((f) => /from ['"]@\/lib\/supabase\/admin['"]/.test(readFileSync(f, 'utf8'))).map(rel);
    assert.deepEqual(importers, ['app/api/stripe/webhook/route.ts']);
  });

  test('the invoice and receipt pages read through the customer loader (my_orders, RLS)', () => {
    for (const page of ['app/account/orders/[orderId]/invoice/page.tsx', 'app/account/orders/[orderId]/receipt/page.tsx']) {
      const text = readFileSync(join(SRC, page), 'utf8');
      assert.match(text, /loadMyOrderDocument/, page);
      assert.doesNotMatch(text, /supabase|service|SERVICE_ROLE/i, page);
    }
    const loader = readFileSync(join(SRC, 'lib/account/order-documents.ts'), 'utf8');
    assert.match(loader, /requireCustomer/);
    assert.match(loader, /getMyOrder\(/);
    assert.match(loader, /!order \|\| !order\.paidAt\) notFound\(\)/);
    assert.doesNotMatch(loader, /supabase\/admin|session_id/);
  });
});
