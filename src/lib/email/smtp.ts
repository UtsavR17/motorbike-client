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

/**
 * Short codes stored in Online_Order_Email.LastError (at most 60 characters):
 * - smtp_dns: the SMTP host name could not be resolved (EDNS, ENOTFOUND, EAI_AGAIN).
 * - smtp_timeout: timed out or the connection dropped (ETIMEDOUT, ESOCKET, ECONNECTION).
 * - smtp_auth: login refused (EAUTH, 534, 535): wrong SMTP_USER or app password.
 * - smtp_recipient: the recipient (or the envelope) was rejected (EENVELOPE, 550).
 * - smtp_tls: the TLS handshake or STARTTLS failed (ETLS).
 * - smtp_rejected: any other SMTP refusal with a reply code (for example 552 or 554).
 * - render_failed: the email could not be built from the order.
 * - not_configured: SMTP_USER, SMTP_PASSWORD or EMAIL_FROM is missing or invalid.
 * - order_unavailable, no_recipient: the order or the customer's address could not be read.
 * - unknown: anything else (the server log line has the details).
 */
export type EmailFailureCode =
  | 'smtp_dns'
  | 'smtp_timeout'
  | 'smtp_auth'
  | 'smtp_recipient'
  | 'smtp_tls'
  | 'smtp_rejected'
  | 'render_failed'
  | 'not_configured'
  | 'order_unavailable'
  | 'no_recipient'
  | 'unknown';

export const EMAIL_FAILURE_CODES: readonly EmailFailureCode[] = [
  'smtp_dns',
  'smtp_timeout',
  'smtp_auth',
  'smtp_recipient',
  'smtp_tls',
  'smtp_rejected',
  'render_failed',
  'not_configured',
  'order_unavailable',
  'no_recipient',
  'unknown',
];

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

/**
 * What the server log may show about a failed send: error name, codes, SMTP reply code and
 * command, and at most 200 characters of the message with email addresses and the given
 * secrets (the SMTP password and user) removed. Never the recipient list or the body.
 */
export interface EmailErrorDetail {
  name: string;
  code: string | null;
  /** The system error behind a nodemailer code, such as ECONNREFUSED behind ESOCKET. */
  originalCode: string | null;
  responseCode: number | null;
  command: string | null;
  /** CONNECT_TIMEOUT, GREETING_TIMEOUT, UPGRADE_TIMEOUT or SOCKET_TIMEOUT (nodemailer). */
  timeoutType: string | null;
  syscall: string | null;
  message: string;
}

const ADDRESS = /[^\s<>()"',;:@]+@[^\s<>()"',;:@]+/g;

/** Error text that is safe to log: addresses and secrets removed, one line, at most 200 characters. */
export function sanitizeErrorText(text: unknown, secrets: readonly string[] = []): string {
  let out = String(text ?? '');
  for (const secret of secrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  return out
    .replace(ADDRESS, '[address]')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function shortText(value: unknown, max = 40): string | null {
  return typeof value === 'string' && value ? sanitizeErrorText(value).slice(0, max) : null;
}

export function errorDetail(err: unknown, secrets: readonly string[] = []): EmailErrorDetail {
  const e = (err && typeof err === 'object' ? err : {}) as Record<string, unknown>;
  const name = shortText(e.name) ?? (err instanceof Error ? 'Error' : typeof err);
  const cause = e.cause && typeof e.cause === 'object' ? (e.cause as Record<string, unknown>) : {};
  return {
    name,
    code: shortText(e.code),
    originalCode: shortText(e.originalCode) ?? shortText(cause.code),
    responseCode: typeof e.responseCode === 'number' && Number.isFinite(e.responseCode) ? e.responseCode : null,
    command: shortText(e.command),
    timeoutType: shortText(e.timeoutType),
    syscall: shortText(e.syscall),
    message: sanitizeErrorText(err instanceof Error ? err.message : e.message ?? err, secrets),
  };
}

const DNS_CODES = new Set(['EDNS', 'ENOTFOUND', 'EAI_AGAIN', 'EAI_FAIL', 'EAI_NONAME', 'ENODATA', 'ESERVFAIL']);
const AUTH_CODES = new Set(['EAUTH', 'ENOAUTH', 'EOAUTH2']);
const TLS_CODES = new Set(['ETLS', 'EREQUIRETLS', 'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID']);
const CONNECTION_CODES = new Set(['ETIMEDOUT', 'ESOCKET', 'ECONNECTION', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH', 'EADDRNOTAVAIL', 'EABORT']);

/** Maps a send error (or its detail) to a short code. */
export function classifySmtpError(err: unknown): Exclude<EmailFailureCode, 'render_failed' | 'not_configured' | 'order_unavailable' | 'no_recipient'> {
  const d = isDetail(err) ? err : errorDetail(err);
  const codes = [d.code, d.originalCode].filter((c): c is string => Boolean(c));
  const has = (set: Set<string>) => codes.some((c) => set.has(c));
  if (has(DNS_CODES) || d.syscall === 'getaddrinfo' || d.syscall === 'queryA') return 'smtp_dns';
  if (has(AUTH_CODES) || d.responseCode === 534 || d.responseCode === 535) return 'smtp_auth';
  if (codes.includes('EENVELOPE') || d.responseCode === 550 || d.responseCode === 553) return 'smtp_recipient';
  if (has(TLS_CODES)) return 'smtp_tls';
  if (has(CONNECTION_CODES) || d.timeoutType !== null || d.name === 'TimeoutError' || d.name === 'AbortError') return 'smtp_timeout';
  if (d.responseCode !== null && d.responseCode >= 400) return 'smtp_rejected';
  return 'unknown';
}

/** Kept for callers of the Task 55 name. */
export const smtpErrorCode = classifySmtpError;

function isDetail(value: unknown): value is EmailErrorDetail {
  return Boolean(value && typeof value === 'object' && 'timeoutType' in value && 'syscall' in value && 'originalCode' in value);
}

const SETUP_TIMEOUTS = new Set(['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT']);
const NEVER_CONNECTED = new Set(['ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'EADDRNOTAVAIL']);

/**
 * One retry is allowed only for a transient failure (smtp_dns or smtp_timeout) that provably
 * happened before any message data was sent: the host did not resolve, the connection was
 * never made, or it failed while connecting, greeting, upgrading to TLS, saying EHLO or
 * logging in. A socket timeout or a dropped connection later on (nodemailer reports those
 * as "CONN" at any stage) might come after the server accepted the message, so it is never
 * retried: the customer must not get the same email twice.
 */
export function isRetryableFailure(code: EmailFailureCode, detail: EmailErrorDetail | null | undefined): boolean {
  if (code === 'smtp_dns') return true;
  if (code !== 'smtp_timeout' || !detail) return false;
  if (detail.timeoutType && SETUP_TIMEOUTS.has(detail.timeoutType)) return true;
  if (detail.originalCode && NEVER_CONNECTED.has(detail.originalCode)) return true;
  if (detail.syscall === 'connect') return true;
  const command = detail.command ?? '';
  return ['EHLO', 'HELO', 'LHLO', 'STARTTLS'].includes(command) || command.startsWith('AUTH');
}
