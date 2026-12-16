import 'server-only';

import nodemailer, { type Transporter } from 'nodemailer';
import { SHOP_NAME } from '@/config/shop';
import type { DeliveryResult, PreparedEmail } from './send-once';
import { isEmailAddress, smtpConfigFrom, smtpErrorCode, type SmtpConfig } from './smtp';
import { headerText } from './templates';

// SMTP delivery for order emails (Gmail by default). Settings come from SMTP_USER,
// SMTP_PASSWORD, EMAIL_FROM, SMTP_HOST and SMTP_PORT in .env.local; none of them is ever
// logged. Missing settings are not an error: the email is skipped as "not_configured".

const TIMEOUT_MS = 10_000;

let cached: { key: string; transport: Transporter } | null = null;

function transportFor(config: SmtpConfig): Transporter {
  // Rebuilt only if the settings change (for example after editing .env.local in development).
  const key = `${config.host}:${config.port}:${config.user}`;
  if (cached?.key === key) return cached.transport;
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
  cached = { key, transport };
  return transport;
}

/** True when the three required SMTP settings are present (the values are not exposed). */
export function emailConfigured(): boolean {
  return smtpConfigFrom(process.env) !== null;
}

/** Sends one prepared email. Never throws; failures come back as short codes. */
export async function deliverEmail(email: PreparedEmail): Promise<DeliveryResult> {
  const config = smtpConfigFrom(process.env);
  if (!config) return { ok: false, code: 'not_configured' };
  if (!isEmailAddress(email.to)) return { ok: false, code: 'no_recipient' };
  try {
    await transportFor(config).sendMail({
      from: { name: headerText(SHOP_NAME), address: config.fromAddress },
      to: email.to,
      subject: headerText(email.message.subject),
      text: email.message.text,
      html: email.message.html,
      signal: AbortSignal.timeout(3 * TIMEOUT_MS),
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, code: smtpErrorCode(err) };
  }
}
