// One email per order and email type, at most once (Task 55, report section 4.7). Pure core
// with injected dependencies, so the protocol is unit tested in Node:
//   1. Claim: insert (OrderID, EmailType) into Online_Order_Email, ignoring a duplicate.
//      No row back means another delivery already claimed it: stop, send nothing.
//   2. Send.
//   3. Record: Status 'sent' with SentAt, or 'failed' with a short LastError code.
// A crash between 1 and 3 leaves the row 'sending'. Such a row is never resent
// automatically (nobody gets a duplicate); a 'failed' row is not retried automatically either.
// The recipient address is used only to send: never stored in the log table, never logged.

import type { EmailFailureCode } from './smtp';
import type { EmailMessage, OrderEmailType } from './templates';

export type DeliveryResult = { ok: true } | { ok: false; code: EmailFailureCode };

export interface PreparedEmail {
  to: string;
  message: EmailMessage;
}

export interface SendOnceDeps {
  /** Inserts the claim row; returns its EmailID, or null when the row already exists. */
  claim(orderId: number, type: OrderEmailType): Promise<number | null>;
  /** Loads the order and the recipient and builds the message; a failure code when it cannot. */
  prepare(orderId: number, type: OrderEmailType): Promise<PreparedEmail | { error: EmailFailureCode }>;
  /** Sends through SMTP. Never throws: failures come back as a code. */
  deliver(email: PreparedEmail): Promise<DeliveryResult>;
  /** Marks the claimed row sent, or failed with a short code. */
  record(emailId: number, result: DeliveryResult): Promise<void>;
  /** Ids, email type and reason codes only. */
  log(level: 'info' | 'error', message: string, fields: Record<string, string | number | null>): void;
}

export type SendOnceOutcome = 'sent' | 'already_claimed' | 'failed' | 'claim_failed';

/** Codes are short and fixed; anything else is stored as smtp_other. */
export function failureCode(code: string): EmailFailureCode {
  const known: EmailFailureCode[] = ['smtp_auth', 'smtp_timeout', 'smtp_other', 'not_configured', 'order_unavailable', 'no_recipient'];
  return (known as string[]).includes(code) ? (code as EmailFailureCode) : 'smtp_other';
}

export async function sendOrderEmailOnce(
  input: { orderId: number; type: OrderEmailType; eventId: string },
  deps: SendOnceDeps,
): Promise<SendOnceOutcome> {
  const base = { event: input.eventId, order: input.orderId, email: input.type };

  let emailId: number | null;
  try {
    emailId = await deps.claim(input.orderId, input.type);
  } catch {
    // Without a claim we cannot guarantee "once", so nothing is sent.
    deps.log('error', 'Email not sent: the email log could not be claimed', { ...base, reason: 'email_claim_failed' });
    return 'claim_failed';
  }
  if (emailId === null) {
    deps.log('info', 'Email already claimed for this order: not sent again', { ...base, reason: 'email_already_claimed' });
    return 'already_claimed';
  }

  let result: DeliveryResult;
  try {
    const prepared = await deps.prepare(input.orderId, input.type);
    result = 'error' in prepared ? { ok: false, code: prepared.error } : await deps.deliver(prepared);
  } catch {
    result = { ok: false, code: 'smtp_other' };
  }

  try {
    await deps.record(emailId, result.ok ? result : { ok: false, code: failureCode(result.code) });
  } catch {
    // The row stays 'sending': at most once is kept, the email is simply not marked.
    deps.log('error', 'Email result not recorded (row left as sending)', { ...base, reason: 'email_record_failed' });
  }

  if (result.ok) {
    deps.log('info', 'Email sent', base);
    return 'sent';
  }
  const reason = result.code === 'not_configured' ? 'email_not_configured' : result.code;
  deps.log('error', 'Email not sent', { ...base, reason });
  return 'failed';
}
