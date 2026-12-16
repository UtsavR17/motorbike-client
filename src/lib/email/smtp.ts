// SMTP settings and error codes for order emails (Task 55). Pure: reads only the env object it
// is given, so it is unit tested. Values are never logged; only "configured or not" and short
// error codes leave this module.

export interface SmtpConfig {
  host: string;
  port: number;
  /** Implicit TLS (port 465). Port 587 upgrades with STARTTLS. */
  secure: boolean;
  user: string;
  pass: string;
  fromAddress: string;
}

/** Short codes stored in Online_Order_Email.LastError (at most 60 characters). */
export type EmailFailureCode =
  | 'smtp_auth'
  | 'smtp_timeout'
  | 'smtp_other'
  | 'not_configured'
  | 'order_unavailable'
  | 'no_recipient';

export const DEFAULT_SMTP_HOST = 'smtp.gmail.com';
export const DEFAULT_SMTP_PORT = 465;

const EMAIL = /^[^\s@<>()",;:\\]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$/;

/** A plain address such as name@example.com (no display name, no spaces or line breaks). */
export function isEmailAddress(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && EMAIL.test(value);
}

/**
 * SMTP settings from SMTP_USER, SMTP_PASSWORD and EMAIL_FROM (required), SMTP_HOST (default
 * smtp.gmail.com) and SMTP_PORT (default 465). Null when anything required is missing or
 * invalid: emails are then skipped as "not_configured" and orders are unaffected.
 */
export function smtpConfigFrom(env: Record<string, string | undefined>): SmtpConfig | null {
  const user = env.SMTP_USER?.trim() ?? '';
  const pass = env.SMTP_PASSWORD ?? '';
  const fromAddress = env.EMAIL_FROM?.trim() ?? '';
  if (!user || !pass.trim() || !isEmailAddress(fromAddress)) return null;
  const host = env.SMTP_HOST?.trim() || DEFAULT_SMTP_HOST;
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host)) return null;
  const rawPort = env.SMTP_PORT?.trim();
  const port = rawPort ? Number(rawPort) : DEFAULT_SMTP_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port, secure: port === 465, user, pass, fromAddress };
}

/** Maps a nodemailer error to a short code. The error message itself is never stored or logged. */
export function smtpErrorCode(err: unknown): 'smtp_auth' | 'smtp_timeout' | 'smtp_other' {
  const e = (err && typeof err === 'object' ? err : {}) as { code?: unknown; responseCode?: unknown; name?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  if (code === 'EAUTH' || code === 'ENOAUTH' || e.responseCode === 534 || e.responseCode === 535) return 'smtp_auth';
  if (code === 'ETIMEDOUT' || code === 'EABORT' || e.name === 'TimeoutError') return 'smtp_timeout';
  return 'smtp_other';
}
