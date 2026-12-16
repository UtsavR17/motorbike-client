// Task 55 phase 4: the order confirmation email. Templates (escaping, header safety, variants),
// SMTP settings, the send-once protocol, and the webhook paths that queue it (fake
// dependencies with an in-memory email log that enforces the unique claim). Run: npm test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildOrderDocument } from '../src/lib/orders/documents.ts';
import { failureCode, sendOrderEmailOnce } from '../src/lib/email/send-once.ts';
import { isEmailAddress, smtpConfigFrom, smtpErrorCode } from '../src/lib/email/smtp.ts';
import {
  confirmationEmail,
  confirmationTypeFor,
  escapeHtml,
  refundEmail,
  headerText,
  orderLinks,
  siteOrigin,
} from '../src/lib/email/templates.ts';
import { handleStripeWebhook } from '../src/lib/stripe/webhook-router.ts';

const BUYER = { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.test' };
const SITE = 'http://localhost:3000';

function order(over = {}) {
  return {
    id: 91,
    date: '2026-12-16',
    status: 'Paid',
    fulfilment: 'Delivery',
    street: 'Royal Road',
    town: 'Curepipe',
    postCode: null,
    phone: '5555 0000',
    estimatedDate: '2026-12-21',
    total: 602.5,
    paidAt: '2026-12-16T10:05:00Z',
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
  { stockId: 2, description: 'Oil filter', quantity: 1, unitPrice: 102 },
];

const doc = (o = {}, items = ITEMS, buyer = BUYER) => buildOrderDocument(order(o), items, buyer);

describe('confirmation email content', () => {
  const email = confirmationEmail(doc(), { firstName: 'Ada', siteUrl: SITE });

  test('subject names the order', () => {
    assert.equal(email.subject, 'Order ORD-000091 confirmed: invoice and receipt');
  });

  test('summary: reference, status, items, subtotal, free delivery, total, fulfilment', () => {
    for (const part of [email.html, email.text]) {
      for (const s of ['ORD-000091', 'Paid', 'Chain kit - DID (520)', 'Rs. 250.25', 'Rs. 500.50', 'Rs. 602.50', 'Free (Rs. 0.00)', 'Home delivery to Royal Road, Curepipe', 'Estimated delivery by 21 Dec 2026']) {
        assert.ok(part.includes(s), s);
      }
    }
    assert.ok(email.text.startsWith('Hello Ada,'));
  });

  test('absolute links to the invoice, the receipt and the Stripe receipt', () => {
    assert.ok(email.html.includes('href="http://localhost:3000/account/orders/91/invoice"'));
    assert.ok(email.html.includes('href="http://localhost:3000/account/orders/91/receipt"'));
    assert.ok(email.html.includes('href="https://pay.stripe.com/receipts/payment/test"'));
    assert.ok(email.text.includes('Invoice: http://localhost:3000/account/orders/91/invoice'));
  });

  test('the site origin comes from NEXT_PUBLIC_SITE_URL, and only http or https', () => {
    assert.equal(orderLinks(doc(), 'https://shop.example.mu/some/path').invoice, 'https://shop.example.mu/account/orders/91/invoice');
    assert.equal(siteOrigin('javascript:alert(1)'), 'http://localhost:3000');
    assert.equal(siteOrigin('not a url'), 'http://localhost:3000');
  });

  test('no Stripe link when no receipt URL is stored; pickup wording', () => {
    const e = confirmationEmail(doc({ receiptUrl: null, fulfilment: 'Pickup', street: null, town: null, phone: null }), { firstName: 'Ada', siteUrl: SITE });
    assert.ok(!e.html.includes('pay.stripe.com'));
    assert.ok(!e.text.includes('Stripe receipt'));
    assert.ok(e.html.includes('Store pickup at the dealership'));
    assert.ok(e.html.includes('Free (Rs. 0.00)'));
  });

  test('missing optional fields: no estimate, no card, no first name', () => {
    const e = confirmationEmail(doc({ estimatedDate: null, cardBrand: null, cardLast4: null }), { firstName: '', siteUrl: SITE });
    assert.ok(e.text.startsWith('Hello there,'));
    assert.ok(!e.text.includes('Estimated delivery'));
  });

  test('reservation variant: bike, deposit, balance, visit-by date', () => {
    const r = buildOrderDocument(
      order({ orderType: 'Reservation', fulfilment: 'Pickup', total: 18500, bikePrice: 185000, bikeDescription: 'Honda CB500F (2026, Red)', reservedUntil: '2026-12-23' }),
      [],
      BUYER,
    );
    assert.equal(confirmationTypeFor(r.kind), 'reservation_confirmation');
    assert.equal(confirmationTypeFor(doc().kind), 'order_confirmation');
    const e = confirmationEmail(r, { firstName: 'Ada', siteUrl: SITE });
    assert.equal(e.subject, 'Reservation ORD-000091 confirmed: deposit invoice and receipt');
    for (const s of ['Honda CB500F (2026, Red)', 'Rs. 18,500.00', 'Rs. 166,500.00', '23 Dec 2026', 'View deposit invoice']) {
      assert.ok(e.html.includes(s), s);
    }
    assert.ok(e.text.includes('Balance due at the dealership: Rs. 166,500.00'));
  });

  test('no em or en dashes anywhere in the email', () => {
    assert.ok(!/[\u2013\u2014]/.test(email.html + email.text + email.subject));
  });
});

describe('escaping and header safety', () => {
  test('item descriptions, names and addresses are escaped in the HTML', () => {
    const hostile = '<script>alert("x")</script> & \'quote\'';
    const d = buildOrderDocument(
      order({ street: hostile, town: '"><img src=x onerror=alert(1)>' }),
      [{ stockId: 1, description: hostile, quantity: 1, unitPrice: 602.5 }],
      { firstName: hostile, lastName: 'L', email: 'ada@example.test' },
    );
    const e = confirmationEmail(d, { firstName: hostile, siteUrl: SITE });
    assert.ok(!e.html.includes('<script>'));
    assert.ok(!e.html.includes('<img'));
    assert.ok(e.html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;quote&#39;'));
  });

  test('escapeHtml covers the five special characters', () => {
    assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    assert.equal(escapeHtml(null), '');
  });

  test('headers lose CR, LF and other control characters (no header injection)', () => {
    assert.equal(headerText('Order 1\r\nBcc: victim@example.test'), 'Order 1 Bcc: victim@example.test');
    assert.equal(headerText('a\u2028b\u0000c'), 'a b c');
    assert.equal(headerText('x'.repeat(500)).length, 200);
    const e = confirmationEmail(doc(), { firstName: 'Ada\r\nBcc: x@y.z', siteUrl: SITE });
    assert.ok(!/[\r\n]/.test(e.subject));
    assert.ok(!e.text.includes('Ada\r\n'));
  });
});

describe('SMTP settings', () => {
  const env = { SMTP_USER: 'shop@gmail.com', SMTP_PASSWORD: 'app password here', EMAIL_FROM: 'shop@gmail.com' };

  test('defaults: Gmail on port 465 with implicit TLS', () => {
    assert.deepEqual(smtpConfigFrom(env), { host: 'smtp.gmail.com', port: 465, secure: true, user: 'shop@gmail.com', pass: 'app password here', fromAddress: 'shop@gmail.com' });
    assert.equal(smtpConfigFrom({ ...env, SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587' }).secure, false);
  });

  test('missing or invalid settings mean "not configured" (null), never a throw', () => {
    for (const bad of [{}, { ...env, SMTP_USER: '' }, { ...env, SMTP_PASSWORD: '  ' }, { ...env, EMAIL_FROM: 'Shop <shop@gmail.com>' }, { ...env, EMAIL_FROM: 'a@b.c\r\nBcc: x@y.z' }, { ...env, SMTP_PORT: '99999' }, { ...env, SMTP_PORT: 'abc' }, { ...env, SMTP_HOST: 'smtp.gmail.com\r\nX-Bad: 1' }]) {
      assert.equal(smtpConfigFrom(bad), null, JSON.stringify({ ...bad, SMTP_PASSWORD: bad.SMTP_PASSWORD ? '***' : undefined }));
    }
  });

  test('error codes', () => {
    assert.equal(smtpErrorCode({ code: 'EAUTH', responseCode: 535 }), 'smtp_auth');
    assert.equal(smtpErrorCode({ responseCode: 535 }), 'smtp_auth');
    assert.equal(smtpErrorCode({ code: 'ETIMEDOUT' }), 'smtp_timeout');
    assert.equal(smtpErrorCode({ code: 'EABORT' }), 'smtp_timeout');
    assert.equal(smtpErrorCode({ code: 'ECONNECTION' }), 'smtp_other');
    assert.equal(smtpErrorCode(new Error('boom')), 'smtp_other');
    assert.equal(failureCode('something else'), 'smtp_other');
    assert.equal(failureCode('not_configured'), 'not_configured');
  });

  test('recipient addresses', () => {
    assert.equal(isEmailAddress('ada@example.test'), true);
    for (const bad of ['', 'ada', 'ada@example', 'a b@example.test', 'ada@example.test\r\nBcc: x@y.z', 'Ada <ada@example.test>', null]) {
      assert.equal(isEmailAddress(bad), false, String(bad));
    }
  });
});

/* -------------------------------- send once -------------------------------- */

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** In-memory Online_Order_Email with the unique (order, type) claim of the real table. */
function emailWorld(over = {}) {
  const rows = new Map();
  let nextId = 1;
  const sent = [];
  const logs = [];
  const deps = {
    async claim(orderId, type) {
      await tick();
      const key = `${orderId}:${type}`;
      if (rows.has(key)) return null;
      const id = nextId++;
      rows.set(key, { id, status: 'sending', lastError: null });
      return id;
    },
    async prepare() {
      await tick();
      return { to: 'buyer@example.test', message: { subject: 'Order ORD-000042 confirmed', html: '<p>secret body</p>', text: 'secret body' } };
    },
    async deliver(email) {
      await tick();
      sent.push(email);
      return { ok: true };
    },
    async record(id, result) {
      for (const row of rows.values()) {
        if (row.id === id) {
          row.status = result.ok ? 'sent' : 'failed';
          row.lastError = result.ok ? null : result.code;
        }
      }
    },
    log: (level, message, fields) => logs.push({ level, message, fields }),
    ...over,
  };
  return { deps, rows, sent, logs };
}

const once = (world, orderId = 42, type = 'order_confirmation', eventId = 'evt_1') =>
  sendOrderEmailOnce({ orderId, type, eventId }, world.deps);

describe('sendOrderEmailOnce', () => {
  test('claims, sends and records once', async () => {
    const w = emailWorld();
    assert.equal(await once(w), 'sent');
    assert.equal(w.sent.length, 1);
    assert.deepEqual([...w.rows.values()], [{ id: 1, status: 'sent', lastError: null }]);
  });

  test('a second call for the same order and type sends nothing', async () => {
    const w = emailWorld();
    await once(w);
    assert.equal(await once(w, 42, 'order_confirmation', 'evt_2'), 'already_claimed');
    assert.equal(w.sent.length, 1);
  });

  test('another email type of the same order is separate', async () => {
    const w = emailWorld();
    await once(w);
    assert.equal(await once(w, 42, 'refund_issued'), 'sent');
    assert.equal(w.sent.length, 2);
  });

  test('two concurrent calls send once', async () => {
    const w = emailWorld();
    const results = await Promise.all([once(w), once(w), once(w)]);
    assert.equal(w.sent.length, 1);
    assert.deepEqual(results.sort(), ['already_claimed', 'already_claimed', 'sent']);
  });

  test('SMTP failure: the row is failed with a short code and is not retried', async () => {
    const w = emailWorld({ deliver: async () => ({ ok: false, code: 'smtp_auth' }) });
    assert.equal(await once(w), 'failed');
    assert.deepEqual([...w.rows.values()][0], { id: 1, status: 'failed', lastError: 'smtp_auth' });
    assert.equal(await once(w), 'already_claimed');
  });

  test('not configured: failed with not_configured and logged as email_not_configured', async () => {
    const w = emailWorld({ deliver: async () => ({ ok: false, code: 'not_configured' }) });
    assert.equal(await once(w), 'failed');
    assert.equal([...w.rows.values()][0].lastError, 'not_configured');
    assert.equal(w.logs.filter((l) => l.fields.reason === 'email_not_configured').length, 1);
  });

  test('a claim error sends nothing (once cannot be guaranteed)', async () => {
    const w = emailWorld({ claim: async () => { throw new Error('db down'); } });
    assert.equal(await once(w), 'claim_failed');
    assert.equal(w.sent.length, 0);
  });

  test('order or recipient unavailable: failed with that code, nothing sent', async () => {
    for (const code of ['order_unavailable', 'no_recipient']) {
      const w = emailWorld({ prepare: async () => ({ error: code }) });
      assert.equal(await once(w), 'failed');
      assert.equal(w.sent.length, 0);
      assert.equal([...w.rows.values()][0].lastError, code);
    }
  });

  test('a thrown error while preparing or sending is recorded as smtp_other', async () => {
    const w = emailWorld({ deliver: async () => { throw new Error('unexpected'); } });
    assert.equal(await once(w), 'failed');
    assert.equal([...w.rows.values()][0].lastError, 'smtp_other');
  });

  test('crash between send and record: the row stays sending and is never resent', async () => {
    const w = emailWorld({ record: async () => { throw new Error('db down'); } });
    assert.equal(await once(w), 'sent');
    assert.equal([...w.rows.values()][0].status, 'sending');
    assert.ok(w.logs.some((l) => l.fields.reason === 'email_record_failed'));
    assert.equal(await once(w), 'already_claimed');
    assert.equal(w.sent.length, 1);
  });

  test('logs carry ids, the email type and codes, never the address or the body', async () => {
    const w = emailWorld({ deliver: async () => ({ ok: false, code: 'smtp_timeout' }) });
    await once(w);
    const text = JSON.stringify(w.logs);
    assert.ok(!text.includes('buyer@example.test'));
    assert.ok(!text.includes('secret body'));
    assert.ok(text.includes('evt_1') && text.includes('order_confirmation') && text.includes('smtp_timeout'));
  });
});

/* ------------------------- webhook queues the email ------------------------- */

function session(over = {}) {
  return { id: 'cs_test_1', client_reference_id: '42', payment_status: 'paid', amount_total: 60250, currency: 'mur', payment_intent: 'pi_1', ...over };
}

/** Router dependencies with a tiny order state and the email world above. */
function webhook(over = {}, emailOver = {}) {
  const world = emailWorld(emailOver);
  const state = { status: 'Pending Payment', paidAt: null };
  const tasks = [];
  const deps = {
    currency: 'mur',
    constructEvent: (raw, sig) => {
      if (sig !== 'good') throw new Error('No signatures found matching the expected signature for payload.');
      return JSON.parse(raw);
    },
    expectedAmountMinor: async () => 60250,
    async finalize() {
      await tick();
      if (state.paidAt) return 'already_paid';
      state.status = 'Paid';
      state.paidAt = '2026-12-16T10:05:00Z';
      return 'paid';
    },
    expire: async () => true,
    refund: async () => {},
    recordFullRefund: async () => {},
    captureChargeDetails: async () => {},
    findOrderByPaymentIntent: async () => null,
    saveRefund: async () => {},
    scheduleOrderEmail(orderId, kind, eventId) {
      // after(): runs once the response is sent.
      const type = kind === 'refund' ? 'refund_issued' : 'order_confirmation';
      tasks.push(sendOrderEmailOnce({ orderId, type, eventId }, world.deps));
    },
    log: () => {},
    ...over,
  };
  const run = async (body, sig = 'good') => handleStripeWebhook(body, sig, deps);
  const drain = () => Promise.all(tasks);
  return { world, state, run, drain, tasks };
}

const ev = (type, obj, id = 'evt_1') => JSON.stringify({ id, type, data: { object: obj } });

describe('webhook and the confirmation email', () => {
  test('first delivery sends one email after the response', async () => {
    const w = webhook();
    assert.deepEqual(await w.run(ev('checkout.session.completed', session())), { status: 200, outcome: 'finalized' });
    await w.drain();
    assert.equal(w.world.sent.length, 1);
  });

  test('the same event delivered twice sends once', async () => {
    const w = webhook();
    await w.run(ev('checkout.session.completed', session()));
    assert.deepEqual(await w.run(ev('checkout.session.completed', session())), { status: 200, outcome: 'already_paid' });
    await w.drain();
    assert.equal(w.world.sent.length, 1);
  });

  test('a retry after a 500 sends once', async () => {
    let fail = true;
    const w = webhook({
      async finalize() {
        if (fail) {
          fail = false;
          throw new Error('network down');
        }
        return 'paid';
      },
    });
    assert.equal((await w.run(ev('checkout.session.completed', session()))).status, 500);
    assert.equal(w.tasks.length, 0, 'nothing queued before the order is paid');
    assert.equal((await w.run(ev('checkout.session.completed', session()))).status, 200);
    await w.drain();
    assert.equal(w.world.sent.length, 1);
  });

  test('two concurrent deliveries send once', async () => {
    const w = webhook();
    await Promise.all([
      w.run(ev('checkout.session.completed', session())),
      w.run(ev('checkout.session.async_payment_succeeded', session(), 'evt_2')),
    ]);
    await w.drain();
    assert.equal(w.world.sent.length, 1);
  });

  test('SMTP failure: status 200, a failed log row, the order stays Paid', async () => {
    const w = webhook({}, { deliver: async () => ({ ok: false, code: 'smtp_auth' }) });
    assert.deepEqual(await w.run(ev('checkout.session.completed', session())), { status: 200, outcome: 'finalized' });
    await w.drain();
    assert.equal([...w.world.rows.values()][0].status, 'failed');
    assert.equal(w.state.status, 'Paid');
  });

  test('email not configured: status 200 and no crash', async () => {
    const w = webhook({}, { deliver: async () => ({ ok: false, code: 'not_configured' }) });
    assert.equal((await w.run(ev('checkout.session.completed', session()))).status, 200);
    await w.drain();
    assert.equal(w.world.sent.length, 0);
    assert.equal(w.state.status, 'Paid');
  });

  test('a failure to queue the email never changes the response', async () => {
    const w = webhook({ scheduleOrderEmail: () => { throw new Error('after() unavailable'); } });
    assert.deepEqual(await w.run(ev('checkout.session.completed', session())), { status: 200, outcome: 'finalized' });
  });

  test('unpaid, expired and failed sessions send nothing', async () => {
    for (const type of ['checkout.session.completed', 'checkout.session.expired', 'checkout.session.async_payment_failed']) {
      const w = webhook();
      await w.run(ev(type, session({ payment_status: 'unpaid' })));
      await w.drain();
      assert.equal(w.tasks.length, 0, type);
    }
  });

  test('a bad signature sends nothing', async () => {
    const w = webhook();
    assert.equal((await w.run(ev('checkout.session.completed', session()), 'bad')).status, 400);
    assert.equal(w.tasks.length, 0);
  });

  test('oversell (refund_required) sends no confirmation', async () => {
    const w = webhook({ finalize: async () => 'refund_required' });
    assert.deepEqual(await w.run(ev('checkout.session.completed', session())), { status: 200, outcome: 'refunded' });
    await w.drain();
    assert.ok(![...w.world.rows.keys()].some((k) => k.endsWith(':order_confirmation')));
  });
});

/* ------------------------------ phase 5: refund ----------------------------- */

describe('refund email content', () => {
  const ctx = { firstName: 'Ada', siteUrl: SITE };

  test('full refund of a paid order', () => {
    const e = refundEmail(doc({ refundedAmount: 602.5, refundedAt: '2026-12-18T09:00:00Z', status: 'Cancelled' }), ctx);
    assert.equal(e.subject, 'Refund for order ORD-000091');
    for (const s of ['Rs. 602.50', 'your full payment', '18 Dec 2026', 'within a few working days', 'href="http://localhost:3000/account/orders/91"', 'href="http://localhost:3000/account/orders/91/receipt"']) {
      assert.ok(e.html.includes(s), s);
    }
    assert.ok(e.text.includes('Refunded Rs. 602.50 on 18 Dec 2026'));
  });

  test('partial refund', () => {
    const e = refundEmail(doc({ refundedAmount: 100, refundedAt: '2026-12-18T09:00:00Z' }), ctx);
    assert.ok(e.html.includes('A partial refund has been issued'));
    assert.ok(e.text.includes('We have refunded Rs. 100.00 of your payment for ORD-000091 on 18 Dec 2026.'));
    assert.ok(e.text.includes('Partially refunded Rs. 100.00'));
  });

  test('automatic refund when an item sold out (never paid): no receipt link', () => {
    const e = refundEmail(doc({ status: 'Cancelled', paidAt: null, refundedAmount: 602.5, refundedAt: '2026-12-16T10:05:00Z', receiptUrl: null }), ctx);
    assert.ok(e.text.includes('One of the items sold out before your payment completed'));
    assert.ok(e.text.includes('refunded your payment in full: Rs. 602.50'));
    assert.ok(!e.html.includes('/receipt"'));
    assert.ok(!e.text.includes('Receipt:'));
  });

  test('reservation deposit refund', () => {
    const r = buildOrderDocument(
      order({ orderType: 'Reservation', fulfilment: 'Pickup', total: 18500, bikePrice: 185000, bikeDescription: 'Honda CB500F', reservedUntil: '2026-12-23', status: 'Cancelled', paidAt: null, refundedAmount: 18500 }),
      [],
      BUYER,
    );
    const e = refundEmail(r, ctx);
    assert.equal(e.subject, 'Refund of your deposit for ORD-000091');
    assert.ok(e.text.includes('This motorcycle was no longer available when your payment completed'));
    assert.ok(e.html.includes('View reservation'));
  });

  test('escaped, header safe and dash free', () => {
    const e = refundEmail(doc({ refundedAmount: 602.5 }), { firstName: '<b>x</b>\r\nBcc: y@z.t', siteUrl: SITE });
    assert.ok(!e.html.includes('<b>x</b>'));
    assert.ok(!/[\r\n]/.test(e.subject));
    assert.ok(!/[\u2013\u2014]/.test(e.html + e.text + e.subject));
  });
});

describe('webhook and the refund email', () => {
  const refunded = (amountRefunded, id = 'evt_r1') =>
    ev('charge.refunded', { id: 'ch_1', object: 'charge', payment_intent: 'pi_1', amount: 60250, amount_refunded: amountRefunded, currency: 'mur' }, id);

  function refundWebhook(emailOver = {}) {
    const stored = { refundedAmount: 0, refundedAt: null };
    const w = webhook(
      {
        findOrderByPaymentIntent: async () => ({ orderId: 42, totalAmount: 602.5, refundedAmount: stored.refundedAmount, refundedAt: stored.refundedAt }),
        saveRefund: async (orderId, pi, amount, at) => {
          if (amount > stored.refundedAmount) stored.refundedAmount = amount;
          if (at && !stored.refundedAt) stored.refundedAt = at;
        },
      },
      emailOver,
    );
    return { ...w, stored };
  }

  test('the first recorded refund queues one refund email', async () => {
    const w = refundWebhook();
    assert.deepEqual(await w.run(refunded(10000)), { status: 200, outcome: 'refund_recorded' });
    await w.drain();
    assert.equal(w.world.sent.length, 1);
    assert.ok([...w.world.rows.keys()].includes('42:refund_issued'));
  });

  test('a later, larger refund and a resent event send no second refund email', async () => {
    const w = refundWebhook();
    await w.run(refunded(10000));
    await w.run(refunded(60250, 'evt_r2'));
    await w.run(refunded(60250, 'evt_r2'));
    await w.drain();
    assert.equal(w.world.sent.length, 1);
  });

  test('a refund of an unknown order sends nothing', async () => {
    const w = webhook();
    assert.equal((await w.run(refunded(60250))).outcome, 'ignored_no_order');
    assert.equal(w.tasks.length, 0);
  });

  test('a failed refund save (500) queues nothing; the retry sends once', async () => {
    let fail = true;
    const stored = { refundedAmount: 0 };
    const w = webhook({
      findOrderByPaymentIntent: async () => ({ orderId: 42, totalAmount: 602.5, refundedAmount: stored.refundedAmount, refundedAt: null }),
      saveRefund: async (orderId, pi, amount) => {
        if (fail) {
          fail = false;
          throw new Error('db down');
        }
        stored.refundedAmount = amount;
      },
    });
    assert.equal((await w.run(refunded(60250))).status, 500);
    assert.equal(w.tasks.length, 0);
    assert.equal((await w.run(refunded(60250))).status, 200);
    await w.drain();
    assert.equal(w.world.sent.length, 1);
  });

  test('oversell: the automatic full refund queues the refund email, not a confirmation', async () => {
    const w = webhook({ finalize: async () => 'refund_required' });
    assert.deepEqual(await w.run(ev('checkout.session.completed', session())), { status: 200, outcome: 'refunded' });
    await w.drain();
    assert.deepEqual([...w.world.rows.keys()], ['42:refund_issued']);
    assert.equal(w.world.sent.length, 1);
  });

  test('oversell: no refund email when the refund could not be recorded', async () => {
    const w = webhook({ finalize: async () => 'refund_required', recordFullRefund: async () => { throw new Error('db down'); } });
    assert.equal((await w.run(ev('checkout.session.completed', session()))).status, 200);
    assert.equal(w.tasks.length, 0);
  });
});
