// One email per order and email type, at most once (Task 55, report section 4.7). Pure core
// with injected dependencies, so the protocol is unit tested in Node:
//   1. Claim: insert (OrderID, EmailType) into Online_Order_Email, ignoring a duplicate.
//      No row back means another delivery already claimed it: stop, send nothing.
//   2. Send. One retry, about 2 seconds later, only for a transient failure that provably
//      happened before any message data was sent (see isRetryableFailure).
//   3. Record: Status 'sent' with SentAt, or 'failed' with a short LastError code, and the
//      number of attempts.
// A crash between 1 and 3 leaves the row 'sending'. Such a row is never resent
// automatically (nobody gets a duplicate); a 'failed' row is not retried automatically either.
// The recipient address is used only to send: never stored in the log table, never logged.

import { EMAIL_FAILURE_CODES, errorDetail, type EmailErrorDetail, type EmailFailureCode } from './smtp';
import type { EmailMessage, OrderEmailType } from './templates';

export type DeliveryResult =
  | { ok: true }
  | { ok: false; code: EmailFailureCode; retryable?: boolean; detail?: EmailErrorDetail | null };

export interface PreparedEmail {
  to: string;
  message: EmailMessage;
}

export type PrepareFailure = { error: EmailFailureCode; detail?: EmailErrorDetail | null };

export type LogFields = Record<string, string | number | null>;

export interface SendOnceDeps {
  /** Inserts the claim row; returns its EmailID, or null when the row already exists. */
  claim(orderId: number, type: OrderEmailType): Promise<number | null>;
  /** Loads the order and the recipient and builds the message; a failure code when it cannot. */
  prepare(orderId: number, type: OrderEmailType): Promise<PreparedEmail | PrepareFailure>;
  /** Sends through SMTP. Never throws: failures come back as a code (and whether a retry is safe). */
  deliver(email: PreparedEmail): Promise<DeliveryResult>;
  /** Marks the claimed row sent, or failed with a short code, with the number of attempts. */
  record(emailId: number, result: DeliveryResult, attempts: number): Promise<void>;
  /** Ids, email type, reason codes and sanitized error details only. */
  log(level: 'info' | 'error', message: string, fields: LogFields): void;
  /** Waits before the retry (injected so tests do not wait). */
  sleep?(ms: number): Promise<void>;
}

export type SendOnceOutcome = 'sent' | 'already_claimed' | 'failed' | 'claim_failed';

export const MAX_SEND_ATTEMPTS = 2;
export const RETRY_DELAY_MS = 2000;

/** Codes are short and fixed; anything else is stored as unknown. */
export function failureCode(code: string): EmailFailureCode {
  return (EMAIL_FAILURE_CODES as readonly string[]).includes(code) ? (code as EmailFailureCode) : 'unknown';
}

/** The log fields of a failure: never the address, the body or a secret. */
export function failureFields(code: EmailFailureCode, detail: EmailErrorDetail | null | undefined): LogFields {
  return {
    reason: code === 'not_configured' ? 'email_not_configured' : code,
    error_name: detail?.name ?? null,
    error_code: detail?.code ?? null,
    error_original_code: detail?.originalCode ?? null,
    smtp_response_code: detail?.responseCode ?? null,
    smtp_command: detail?.command ?? null,
    timeout_type: detail?.timeoutType ?? null,
    error_message: detail?.message ?? null,
  };
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Builds and sends one email, with the single safe retry. Never throws. Whether the email may be
 * sent at all (at most once) is decided by the caller.
 */
export async function deliverWithRetry(
  prepare: () => Promise<PreparedEmail | PrepareFailure>,
  deps: Pick<SendOnceDeps, 'deliver' | 'log' | 'sleep'>,
  base: LogFields,
): Promise<{ result: DeliveryResult; attempts: number }> {
  let outcome: DeliveryResult | null = null;
  let attempts = 0;
  let prepared: PreparedEmail | PrepareFailure | null = null;
  try {
    prepared = await prepare();
  } catch (err) {
    outcome = { ok: false, code: 'unknown', detail: errorDetail(err) };
  }

  if (prepared && 'error' in prepared) {
    outcome = { ok: false, code: failureCode(prepared.error), detail: prepared.detail ?? null };
  } else if (prepared) {
    for (;;) {
      attempts += 1;
      let sent: DeliveryResult;
      try {
        sent = await deps.deliver(prepared);
      } catch (err) {
        sent = { ok: false, code: 'unknown', detail: errorDetail(err) };
      }
      outcome = sent;
      if (sent.ok || !sent.retryable || attempts >= MAX_SEND_ATTEMPTS) break;
      deps.log('error', 'Email attempt failed, retrying once', {
        ...base,
        attempt: attempts,
        ...failureFields(sent.code, sent.detail),
      });
      await (deps.sleep ?? realSleep)(RETRY_DELAY_MS);
    }
  }
  const result: DeliveryResult = outcome ?? { ok: false, code: 'unknown', detail: null };
  return { result, attempts };
}

export async function sendOrderEmailOnce(
  input: { orderId: number; type: OrderEmailType; eventId: string },
  deps: SendOnceDeps,
): Promise<SendOnceOutcome> {
  const base = { event: input.eventId, order: input.orderId, email: input.type };

  let emailId: number | null;
  try {
    emailId = await deps.claim(input.orderId, input.type);
  } catch (err) {
    // Without a claim we cannot guarantee "once", so nothing is sent.
    deps.log('error', 'Email not sent: the email log could not be claimed', {
      ...base,
      ...failureFields('unknown', errorDetail(err)),
      reason: 'email_claim_failed',
    });
    return 'claim_failed';
  }
  if (emailId === null) {
    deps.log('info', 'Email already claimed for this order: not sent again', { ...base, reason: 'email_already_claimed' });
    return 'already_claimed';
  }

  const { result, attempts } = await deliverWithRetry(() => deps.prepare(input.orderId, input.type), deps, base);

  try {
    await deps.record(emailId, result.ok ? result : { ...result, code: failureCode(result.code) }, Math.max(attempts, 1));
  } catch (err) {
    // The row stays 'sending': at most once is kept, the email is simply not marked.
    deps.log('error', 'Email result not recorded (row left as sending)', {
      ...base,
      ...failureFields('unknown', errorDetail(err)),
      reason: 'email_record_failed',
    });
  }

  if (result.ok) {
    deps.log('info', 'Email sent', { ...base, attempt: attempts });
    return 'sent';
  }
  deps.log('error', 'Email not sent', { ...base, attempt: attempts, ...failureFields(result.code, result.detail) });
  return 'failed';
}
