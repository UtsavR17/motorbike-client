// Dev-only check of the order email path (Task 56): renders an order confirmation for a fake
// order and sends it with the app's real mailer (src/lib/email/mailer.ts) and the SMTP
// settings in .env.local. It never touches the database.
//
//   npm run test:email -- you@example.com
//
// Prints SENT, or FAILED with the short code and a sanitized error (no password, no
// addresses, no body). Refuses to run when NODE_ENV is production.

import { existsSync } from 'node:fs';

// process.exit() is avoided on purpose: on Windows it can abort the TypeScript loader thread.
async function main() {
  const to = process.argv[2] ?? '';
  if (existsSync('.env.local')) process.loadEnvFile('.env.local');

  const { isEmailAddress, smtpConfigFrom } = await import('../src/lib/email/smtp.ts');
  if (!isEmailAddress(to)) {
    console.error('Usage: npm run test:email -- <recipient address>');
    return 2;
  }
  const config = smtpConfigFrom(process.env);
  console.log(
    config
      ? `SMTP settings: host ${config.host}, port ${config.port}, ${config.secure ? 'implicit TLS' : 'STARTTLS'}`
      : 'SMTP settings: not configured (SMTP_USER, SMTP_PASSWORD or EMAIL_FROM missing or invalid)',
  );

  const { composeOrderEmail } = await import('../src/lib/email/compose.ts');
  const { deliverEmail } = await import('../src/lib/email/mailer.ts');

  const order = {
    id: 999999,
    date: new Date().toISOString().slice(0, 10),
    status: 'Paid',
    fulfilment: 'Delivery',
    street: 'Royal Road',
    town: 'Curepipe',
    postCode: null,
    phone: '5555 0000',
    estimatedDate: null,
    total: 602.5,
    paidAt: new Date().toISOString(),
    orderType: 'Parts',
    reservedUntil: null,
    bikeDescription: null,
    bikePrice: null,
    cardBrand: 'visa',
    cardLast4: '4242',
    receiptUrl: null,
    refundedAmount: 0,
    refundedAt: null,
  };
  const items = [
    { stockId: 1, description: 'Test item: chain kit', quantity: 2, unitPrice: 250.25 },
    { stockId: 2, description: 'Test item: oil filter', quantity: 1, unitPrice: 102 },
  ];
  const buyer = { firstName: 'Test', lastName: 'Customer', email: to };

  const composed = composeOrderEmail('order_confirmation', order, items, buyer, process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000');
  if ('error' in composed) {
    console.log(`FAILED render_failed ${JSON.stringify(composed.detail)}`);
    return 1;
  }
  composed.message.subject = `[TEST] ${composed.message.subject}`;

  const started = Date.now();
  const result = await deliverEmail({ to, message: composed.message });
  const ms = Date.now() - started;
  if (result.ok) {
    console.log(`SENT (${ms} ms)`);
    return 0;
  }
  console.log(`FAILED ${result.code} retryable=${Boolean(result.retryable)} (${ms} ms) ${JSON.stringify(result.detail ?? null)}`);
  return 1;
}

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run: NODE_ENV is production. This script is for development only.');
  process.exitCode = 2;
} else {
  process.exitCode = await main();
}
