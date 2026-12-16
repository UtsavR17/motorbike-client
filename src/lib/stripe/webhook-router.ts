// Stripe webhook routing logic. Pure: every side effect (signature check, database, Stripe
// refunds, logging) is injected, so the decisions can be unit-tested with mocks (tests/).
// Safe to run more than once for the same event: finalize is idempotent in the database and
// refunds use an idempotency key per order.
//
// Every path that does not finalize an order logs one line with the event id, the event type
// and a short reason code (WebhookReason), so a rejected or ignored event is always visible in
// the server log. Bodies, secrets and card data are never logged.

export type FinalizeResult = 'paid' | 'already_paid' | 'refund_required';

export interface SessionLike {
  id: string;
  client_reference_id?: string | null;
  payment_status?: string | null;
  amount_total?: number | null;
  currency?: string | null;
  payment_intent?: string | { id: string } | null;
}

export interface EventLike {
  id: string;
  type: string;
  data: { object: unknown };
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
  | 'processing_error';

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
    await deps.refund(paymentIntent, orderId);
    deps.log('info', 'Item or motorcycle no longer available when payment completed: order cancelled and payment refunded', base);
    return { status: 200, outcome: 'refunded' };
  }
  deps.log('info', result === 'paid' ? 'Order paid' : 'Order already paid (duplicate event)', base);
  return { status: 200, outcome: result === 'paid' ? 'finalized' : 'already_paid' };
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
