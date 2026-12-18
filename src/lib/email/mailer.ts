import 'server-only';

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import nodemailer, { type Transporter } from 'nodemailer';
import { SHOP_NAME } from '@/config/shop';
import type { DeliveryResult, PreparedEmail } from './send-once';
import { classifySmtpError, errorDetail, isEmailAddress, isRetryableFailure, smtpConfigFrom, type SmtpConfig } from './smtp';
import { headerText } from './templates';

// SMTP delivery for order emails (Gmail by default). Settings come from SMTP_USER,
// SMTP_PASSWORD, EMAIL_FROM, SMTP_HOST and SMTP_PORT in .env.local; none of them is ever
// logged. Missing settings are not an error: the email is skipped as "not_configured".

const TIMEOUT_MS = 10_000;

/**
 * Resolves the SMTP host with the operating system's resolver (dns.lookup), fresh for every
 * send. nodemailer's own lookup uses dns.resolve4/resolve6 with a 10 second limit; in a
 * long-running server that started during a network or DNS outage it kept failing after the
 * network was fixed (orders 94 and 95), while a new process worked. A failed lookup is
 * reported as EDNS, so it is classified as smtp_dns and retried once.
 */
async function resolveSmtpHost(host: string): Promise<string> {
  if (isIP(host)) return host;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const found = await Promise.race([
      lookup(host, { all: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('DNS lookup timed out'), { code: 'ETIMEOUT' })), TIMEOUT_MS);
      }),
    ]);
    const address = found.find((a) => a.family === 4) ?? found[0];
    if (!address) throw Object.assign(new Error('DNS lookup returned no address'), { code: 'ENODATA' });
    return address.address;
  } catch (err) {
    const e = (err && typeof err === 'object' ? err : {}) as { code?: unknown; syscall?: unknown; message?: unknown };
    throw Object.assign(new Error(`DNS lookup failed: ${typeof e.message === 'string' ? e.message : 'error'}`), {
      code: 'EDNS',
      originalCode: typeof e.code === 'string' ? e.code : null,
      syscall: typeof e.syscall === 'string' ? e.syscall : 'getaddrinfo',
      command: 'CONN',
    });
  } finally {
    clearTimeout(timer);
  }
}

/** A new transport per send (low volume): no state survives from one send to the next. */
function transportFor(config: SmtpConfig, address: string): Transporter {
  return nodemailer.createTransport({
    host: address,
    // The certificate is checked against the real host name, and SNI uses it.
    servername: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    auth: { user: config.user, pass: config.pass },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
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
    const transport = transportFor(config, await resolveSmtpHost(config.host));
    await transport.sendMail({
      from: { name: headerText(SHOP_NAME), address: config.fromAddress },
      to: email.to,
      subject: headerText(email.message.subject),
      text: email.message.text,
      html: email.message.html,
      signal: AbortSignal.timeout(3 * TIMEOUT_MS),
    });
    return { ok: true };
  } catch (err) {
    // The detail never holds the password, the user name, an address or the body.
    const detail = errorDetail(err, [config.pass, config.user]);
    const code = classifySmtpError(detail);
    return { ok: false, code, retryable: isRetryableFailure(code, detail), detail };
  }
}
