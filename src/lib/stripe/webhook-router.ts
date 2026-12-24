// Stripe webhook routing logic. Pure: every side effect (signature check, database, Stripe
// refunds, logging) is injected, so the decisions can be unit-tested with mocks (tests/).
// Safe to run more than once for the same event: finalize is idempotent in the database and
// refunds use an idempotency key per order.
//
// Every path that does not finalize an order logs one line with the event id, the event type
// and a short reason code (WebhookReason), so a rejected or ignored event is always visible in
// the server log. Bodies, secrets and card data are never logged.
//
// Task 55: after a paid order is finalized, the card and receipt details are saved (a failure
// there is logged and never changes the response, because the order is already paid), and
// charge.refunded events record the refunded total on the order (amounts only ever go up).

import { isBillPayment } from './bill-session';
import { handleBillSession, type BillDeps } from './bill-webhook';
import type { RefundReason } from './refund-reason';
import { nextRefund, refundedAmountMur, refundPaymentIntentId, type RefundedChargeLike } from './charge-details';

export type FinalizeResult = 'paid' | 'already_paid' | 'refund_required';

export interface SessionLike {
  id: string;
  client_reference_id?: string | null;
  payment_status?: string | null;
  amount_total?: number | null;
  currency?: string | null;
  payment_intent?: string | { id: string } | null;
  metadata?: Record<string, string> | null;
}

export interface EventLike {
  id: string;
  type: string;
  /** Unix seconds when Stripe created the event. */
  created?: number;
  data: { object: unknown };
}

/** The order a refunded charge belongs to (found by its PaymentIntent). */
export interface RefundOrder {
  orderId: number;
  /** Online_Order.TotalAmount in MUR. */
  totalAmount: number;
  refundedAmount: number;
  refundedAt: string | null;
}

export interface WebhookDeps {
  /** Verifies the signature over the raw body; throws when it is invalid. */
  constructEvent(rawBody: string, signature: string): EventLike;
  /**
   * Expected charge in minor units: a parts order's items summed, or a reservation's deposit
   * (TotalAmount). Null when the order is missing or inconsistent.
   */
  expectedAmountMinor(orderId: number): Promise<number | null>;
  finalize(orderId: number, sessionId: string, paymentIntentId: string): Promise<FinalizeResult>;
  expire(orderId: number, sessionId: string): Promise<unknown>;
  refund(paymentIntentId: string, orderId: number): Promise<void>;
  /**
   * After the automatic full refund of an order that could not be paid (sold out, or paid
   * after it was cancelled): records the refund on the order. Such orders have no
   * StripePaymentIntentID, so their charge.refunded event cannot find them.
   */
  recordFullRefund(orderId: number, refundedAt: string): Promise<void>;
  /**
   * Is the order still waiting for payment? Read before finalizing: if it is, and finalize then
   * asks for a refund, the item sold out; if not, the order was cancelled before the payment.
   */
  isPending(orderId: number): Promise<boolean>;
  /**
   * Why the payment is refunded. When the item sold out this is also stored on the payment
   * intent, so a retried event and the success page give the same reason.
   */
  refundReason(paymentIntentId: string, wasPending: boolean): Promise<RefundReason>;
  /**
   * After a paid finalize: one Stripe call (PaymentIntent with latest_charge) and an update of
   * the card brand, last 4, charge id and receipt URL, filtered by order AND payment intent.
   * Throws on failure; the router logs it and carries on.
   */
  captureChargeDetails(orderId: number, paymentIntentId: string): Promise<void>;
  /** The order whose StripePaymentIntentID is this one, or null. */
  findOrderByPaymentIntent(paymentIntentId: string): Promise<RefundOrder | null>;
  /**
   * Stores the refunded total only if it is higher than the stored one (so concurrent or out
   * of order events never lower it); `refundedAt` is set only for the first refund.
   */
  saveRefund(orderId: number, paymentIntentId: string, amount: number, refundedAt: string | null): Promise<void>;
  /**
   * Queues an order email to run after the response is sent (next/server after()). It must
   * not throw or wait: the email can never change the webhook's status code. Sending at most
   * once per order and email type is enforced by the email log (lib/email/send-once.ts).
   */
  scheduleOrderEmail(orderId: number, kind: 'confirmation' | 'refund', eventId: string, reason?: RefundReason): void;
  /** Appointment bill payments (Task 67); never used for orders and deposits. */
  bill: BillDeps;
  /** Balance payments of motorcycle reservations (Task 68); never used for the deposit. */
  reservationBill: BillDeps;
  /** Charge currency in use (for example "mur"). */
  currency: string;
  /** Logs ids, types and reason codes only, never bodies, keys or card data. */
  log(level: 'info' | 'error', message: string, fields: Record<string, string | number | null>): void;
}

export interface WebhookResult {
  status: 200 | 400 | 500;
  outcome:
    | 'bad_signature'
    | 'ignored'
    | 'ignored_unpaid'
    | 'ignored_no_order'
    | 'finalized'
    | 'already_paid'
    | 'refunded'
    | 'expired'
    | 'manual_review'
    | 'refund_recorded'
    | 'refund_unchanged'
    | 'error';
}

/** Short reason code logged for every event that is rejected, ignored or not finalized. */
export type WebhookReason =
  | 'signature_missing'
  | 'signature_header_malformed'
  | 'signature_expired'
  | 'signature_invalid'
  | 'config_error'
  | 'event_type_ignored'
  | 'not_paid'
  | 'order_ref_invalid'
  | 'payment_intent_missing'
  | 'order_amount_unknown'
  | 'currency_mismatch'
  | 'amount_mismatch'
  | 'order_not_found'
  | 'session_mismatch'
  | 'processing_error'
  | 'charge_details_unavailable'
  | 'refund_record_failed'
  | 'refund_amount_invalid'
  | 'refund_unchanged'
  | 'refund_reason_unavailable'
  | 'email_schedule_failed'
  | 'bill_note_failed'
  | 'bill_refund';

/** Permanent errors from finalize_online_order: retrying will not help. */
const PERMANENT: { token: string; reason: WebhookReason }[] = [
  { token: 'ORDER_NOT_FOUND', reason: 'order_not_found' },
  { token: 'SESSION_MISMATCH', reason: 'session_mismatch' },
];

const SIGNATURE_HINT =
  'check that STRIPE_WEBHOOK_SECRET matches the signing secret of this endpoint (the one `stripe listen` prints), then restart the server';

export function orderIdFrom(session: SessionLike): number | null {
  const ref = session.client_reference_id ?? '';
  if (!/^\d{1,9}$/.test(ref)) return null;
  const id = Number(ref);
  return id > 0 ? id : null;
}

export function paymentIntentIdFrom(session: SessionLike): string | null {
  const pi = session.payment_intent;
  if (!pi) return null;
  return typeof pi === 'string' ? pi : pi.id ?? null;
}

/**
 * Event id and type read from a body whose signature was NOT verified, for logging only.
 * Values that do not look like a Stripe event id or type are dropped, so nothing else from the
 * body can reach the log.
 */
export function unverifiedEventIds(rawBody: string): { event: string | null; type: string | null } {
  const none = { event: null, type: null };
  if (rawBody.length > 512_000) return none;
  try {
    const data = JSON.parse(rawBody) as { id?: unknown; type?: unknown } | null;
    const id = typeof data?.id === 'string' && /^evt_[A-Za-z0-9_]{1,100}$/.test(data.id) ? data.id : null;
    const type = typeof data?.type === 'string' && /^[a-z0-9_.]{1,100}$/.test(data.type) ? data.type : null;
    return { event: id, type };
  } catch {
    return none;
  }
}

/** Reason code for a signature check failure, from the Stripe library's error message. */
export function signatureReason(err: unknown): WebhookReason {
  const message = err instanceof Error ? err.message : String(err);
  if (/tolerance/i.test(message)) return 'signature_expired';
  if (/unable to extract timestamp and signatures/i.test(message)) return 'signature_header_malformed';
  return 'signature_invalid';
}

async function finalizePaid(event: EventLike, session: SessionLike, deps: WebhookDeps): Promise<WebhookResult> {
  const orderId = orderIdFrom(session);
  const base = { event: event.id, type: event.type, order: orderId };
  if (!orderId) {
    deps.log('error', 'Paid session without a valid order id', { ...base, reason: 'order_ref_invalid' });
    return { status: 200, outcome: 'ignored_no_order' };
  }
  const paymentIntent = paymentIntentIdFrom(session);
  if (!paymentIntent) {
    deps.log('error', 'Paid session without a payment intent: manual review', { ...base, reason: 'payment_intent_missing' });
    return { status: 200, outcome: 'manual_review' };
  }

  const expected = await deps.expectedAmountMinor(orderId);
  const currencyOk = (session.currency ?? '').toLowerCase() === deps.currency.toLowerCase();
  const mismatch: WebhookReason | null =
    expected === null ? 'order_amount_unknown' : !currencyOk ? 'currency_mismatch' : expected !== session.amount_total ? 'amount_mismatch' : null;
  if (mismatch) {
    deps.log('error', 'Amount or currency mismatch: order not finalized, manual review needed', { ...base, reason: mismatch });
    return { status: 200, outcome: 'manual_review' };
  }

  // Only the wording of a refund depends on this, so a failed read never stops the payment.
  let wasPending = false;
  try {
    wasPending = await deps.isPending(orderId);
  } catch (err) {
    deps.log('error', `Order status not read before finalizing (${errorName(err)})`, { ...base, reason: 'refund_reason_unavailable' });
  }

  let result: FinalizeResult;
  try {
    result = await deps.finalize(orderId, session.id, paymentIntent);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const permanent = PERMANENT.find((p) => message.includes(p.token));
    if (permanent) {
      deps.log('error', `finalize_online_order refused (${permanent.token}): manual review`, { ...base, reason: permanent.reason });
      return { status: 200, outcome: 'manual_review' };
    }
    throw err;
  }

  if (result === 'refund_required') {
    let reason: RefundReason = wasPending ? 'sold_out' : 'cancelled';
    try {
      reason = await deps.refundReason(paymentIntent, wasPending);
    } catch (err) {
      deps.log('error', `Refund reason not stored or read (${errorName(err)})`, { ...base, reason: 'refund_reason_unavailable' });
    }
    await deps.refund(paymentIntent, orderId);
    try {
      await deps.recordFullRefund(orderId, eventTime(event));
      // Full refund email with its reason (once per order), only for a recorded refund.
      queueEmail(deps, orderId, 'refund', event, base, reason);
    } catch (err) {
      deps.log('error', `Refund issued but not recorded on the order (${errorName(err)})`, { ...base, reason: 'refund_record_failed' });
    }
    deps.log(
      'info',
      reason === 'sold_out'
        ? 'Item or motorcycle no longer available, or approval expired, when payment completed: order cancelled and payment refunded'
        : 'Payment on an order that was already cancelled: payment refunded',
      base,
    );
    return { status: 200, outcome: 'refunded' };
  }

  // The order is paid whatever happens next: a failure here is logged, never retried by a 500.
  try {
    await deps.captureChargeDetails(orderId, paymentIntent);
  } catch (err) {
    deps.log('error', `Card and receipt details not saved (${errorName(err)}): the order stays paid`, {
      ...base,
      reason: 'charge_details_unavailable',
    });
  }
  // Confirmation email, after the response. A duplicate event reaches here too; the email log
  // makes sure the customer still gets only one.
  queueEmail(deps, orderId, 'confirmation', event, base);
  deps.log('info', result === 'paid' ? 'Order paid' : 'Order already paid (duplicate event)', base);
  return { status: 200, outcome: result === 'paid' ? 'finalized' : 'already_paid' };
}

/** Error class name only: messages can carry ids or provider text, so they are not logged. */
function errorName(err: unknown): string {
  return err instanceof Error ? err.name : 'error';
}

/** Queues an order email; a failure to queue is logged and never changes the response. */
function queueEmail(
  deps: WebhookDeps,
  orderId: number,
  kind: 'confirmation' | 'refund',
  event: EventLike,
  base: Record<string, string | number | null>,
  reason?: RefundReason,
): void {
  try {
    deps.scheduleOrderEmail(orderId, kind, event.id, reason);
  } catch (err) {
    deps.log('error', `${kind === 'refund' ? 'Refund' : 'Confirmation'} email not queued (${errorName(err)})`, {
      ...base,
      reason: 'email_schedule_failed',
    });
  }
}

/** When the event happened (ISO), falling back to now. */
function eventTime(event: EventLike): string {
  return typeof event.created === 'number' && event.created > 0
    ? new Date(event.created * 1000).toISOString()
    : new Date().toISOString();
}

/** charge.refunded: full or partial refunds, from the Dashboard or the automatic oversell refund. */
async function recordRefund(event: EventLike, charge: RefundedChargeLike, deps: WebhookDeps): Promise<WebhookResult> {
  const base = { event: event.id, type: event.type };
  if (isBillPayment(charge as { metadata?: Record<string, string> | null })) {
    // The Payment table has no refund field, so the payment row (if there is one) stays as it is.
    deps.log('info', 'Refund of a bill or balance payment: nothing to record, any Payment row is unchanged', {
      ...base,
      order: null,
      reason: 'bill_refund',
    });
    return { status: 200, outcome: 'ignored' };
  }
  const paymentIntent = refundPaymentIntentId(charge);
  if (!paymentIntent) {
    deps.log('error', 'Refunded charge without a payment intent: ignored', { ...base, order: null, reason: 'payment_intent_missing' });
    return { status: 200, outcome: 'ignored_no_order' };
  }
  const order = await deps.findOrderByPaymentIntent(paymentIntent);
  if (!order) {
    deps.log(
      'info',
      'No order has this payment intent: refund not recorded (automatic refunds of cancelled orders are recorded when issued)',
      { ...base, order: null, reason: 'order_not_found' },
    );
    return { status: 200, outcome: 'ignored_no_order' };
  }
  const refunded = refundedAmountMur(charge, order.totalAmount);
  if (refunded === null) {
    deps.log('error', 'Refunded charge with unusable amounts: manual review', { ...base, order: order.orderId, reason: 'refund_amount_invalid' });
    return { status: 200, outcome: 'manual_review' };
  }
  const change = nextRefund(order, refunded);
  if (!change) {
    deps.log('info', 'Refund already recorded (duplicate or older event)', { ...base, order: order.orderId, reason: 'refund_unchanged' });
    return { status: 200, outcome: 'refund_unchanged' };
  }
  await deps.saveRefund(order.orderId, paymentIntent, change.amount, change.first ? eventTime(event) : null);
  deps.log('info', change.amount >= order.totalAmount ? 'Full refund recorded' : 'Partial refund recorded', {
    ...base,
    order: order.orderId,
  });
  // One "refund issued" email per order, on the first recorded refund.
  if (change.first) queueEmail(deps, order.orderId, 'refund', event, { ...base, order: order.orderId });
  return { status: 200, outcome: 'refund_recorded' };
}

export async function handleStripeWebhook(
  rawBody: string,
  signature: string | null,
  deps: WebhookDeps,
): Promise<WebhookResult> {
  if (!signature) {
    deps.log('error', 'Request without a Stripe-Signature header: rejected (event id and type unverified)', {
      ...unverifiedEventIds(rawBody),
      order: null,
      reason: 'signature_missing',
    });
    return { status: 400, outcome: 'bad_signature' };
  }
  let event: EventLike;
  try {
    event = deps.constructEvent(rawBody, signature);
  } catch (err) {
    const reason = signatureReason(err);
    deps.log('error', `Signature check failed: rejected (event id and type unverified); ${SIGNATURE_HINT}`, {
      ...unverifiedEventIds(rawBody),
      order: null,
      reason,
    });
    return { status: 400, outcome: 'bad_signature' };
  }

  try {
    const session = event.data.object as SessionLike;
    if (event.type.startsWith('checkout.session.') && isBillPayment(session)) {
      return await handleBillSession(event, session, deps);
    }
    switch (event.type) {
      case 'checkout.session.completed':
        // Delayed methods complete later with async_payment_succeeded.
        if (session.payment_status !== 'paid') {
          deps.log('info', 'Checkout completed but not paid yet: ignored', {
            event: event.id,
            type: event.type,
            order: orderIdFrom(session),
            reason: 'not_paid',
          });
          return { status: 200, outcome: 'ignored_unpaid' };
        }
        return await finalizePaid(event, session, deps);
      case 'checkout.session.async_payment_succeeded':
        return await finalizePaid(event, session, deps);
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed': {
        const orderId = orderIdFrom(session);
        if (!orderId) {
          deps.log('error', 'Ended session without a valid order id: ignored', {
            event: event.id,
            type: event.type,
            order: null,
            reason: 'order_ref_invalid',
          });
          return { status: 200, outcome: 'ignored_no_order' };
        }
        await deps.expire(orderId, session.id);
        deps.log('info', 'Checkout ended without payment: pending order cancelled', {
          event: event.id,
          type: event.type,
          order: orderId,
        });
        return { status: 200, outcome: 'expired' };
      }
      case 'charge.refunded':
        return await recordRefund(event, event.data.object as RefundedChargeLike, deps);
      default:
        deps.log('info', 'Event type not handled: ignored', {
          event: event.id,
          type: event.type,
          order: null,
          reason: 'event_type_ignored',
        });
        return { status: 200, outcome: 'ignored' };
    }
  } catch (err) {
    deps.log('error', `Webhook processing failed: ${err instanceof Error ? err.name : 'error'}`, {
      event: event.id,
      type: event.type,
      order: orderIdFrom((event.data?.object ?? {}) as SessionLike),
      reason: 'processing_error',
    });
    // 500 makes Stripe retry later.
    return { status: 500, outcome: 'error' };
  }
}
