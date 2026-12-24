// Webhook handling for bill payments: appointments (Task 67) and the balance of motorcycle
// reservations (Task 68). Pure, like webhook-router.ts, which
// verifies the signature and then hands bill sessions over: order code never sees them.
//
// The database decides: record_online_bill_payment locks the appointment or reservation, records each
// PaymentIntent once, and answers refund_required when the amount is more than the balance.

import { billReferenceFrom } from './bill-session';
import { paymentIntentIdFrom, type EventLike, type FinalizeResult, type SessionLike, type WebhookReason, type WebhookResult } from './webhook-router';

/** One set per kind of bill. billId is the appointment number, or the order number of a reservation. */
export interface BillDeps {
  /** MUR amount to minor units of the charge currency. */
  toMinor(amount: number): number;
  /**
   * Was any part of this payment refunded? Asked before recording, because nothing in the
   * database remembers a refund: without it, an event sent again later could record a payment
   * whose money already went back.
   */
  isRefunded(paymentIntentId: string): Promise<boolean>;
  record(billId: number, amount: number, paymentIntentId: string): Promise<FinalizeResult>;
  /**
   * Full refund, at most once per payment intent. False when Stripe only repeated the answer of an
   * earlier identical request.
   */
  refund(paymentIntentId: string, billId: number): Promise<boolean>;
  /**
   * Queues the customer's email to run after the response. It must not wait, and it can never
   * change the response. Called once per payment: only for a new record or a new refund.
   */
  scheduleEmail(kind: 'payment' | 'refund', billId: number, amount: number, eventId: string): void;
  /** Notes on the payment intent that the payment was recorded (for the success page only). */
  markRecorded(paymentIntentId: string): Promise<void>;
}

/** Errors that a retry cannot fix. */
const PERMANENT = ['UNKNOWN_BILL_TYPE', 'INVALID_AMOUNT', 'INVALID_PAYMENT_INTENT', 'PAYMENT_INTENT_IN_USE'];

type Log = (level: 'info' | 'error', message: string, fields: Record<string, string | number | null>) => void;

export async function handleBillSession(
  event: EventLike,
  session: SessionLike,
  deps: { bill: BillDeps; reservationBill: BillDeps; currency: string; log: Log },
): Promise<WebhookResult> {
  const bill = billReferenceFrom(session);
  const reservationId = bill && 'reservationId' in bill ? bill.reservationId : null;
  const appointmentId = bill && 'appointmentId' in bill ? bill.appointmentId : null;
  const billDeps = reservationId ? deps.reservationBill : deps.bill;
  const base = { event: event.id, type: event.type, order: reservationId, appointment: appointmentId };

  if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
    deps.log('info', 'Bill payment page ended without payment: nothing to undo', base);
    return { status: 200, outcome: 'ignored' };
  }
  if (event.type === 'checkout.session.completed' && session.payment_status !== 'paid') {
    deps.log('info', 'Bill checkout completed but not paid yet: ignored', { ...base, reason: 'not_paid' });
    return { status: 200, outcome: 'ignored_unpaid' };
  }

  const review = (reason: WebhookReason, detail: string): WebhookResult => {
    deps.log('error', `Bill payment not recorded (${detail}): manual review needed`, { ...base, reason });
    return { status: 200, outcome: 'manual_review' };
  };
  const billId = reservationId ?? appointmentId;
  if (!bill || !billId) return review('order_ref_invalid', 'no usable appointment, reservation or amount');
  const paymentIntent = paymentIntentIdFrom(session);
  if (!paymentIntent) return review('payment_intent_missing', 'no payment intent');
  if ((session.currency ?? '').toLowerCase() !== deps.currency.toLowerCase()) return review('currency_mismatch', 'currency');
  if (session.amount_total !== billDeps.toMinor(bill.amount)) return review('amount_mismatch', 'amount');

  if (await billDeps.isRefunded(paymentIntent)) {
    deps.log('info', 'Bill payment was already refunded: nothing recorded', { ...base, reason: 'refund_unchanged' });
    return { status: 200, outcome: 'refund_unchanged' };
  }

  const queueEmail = (kind: 'payment' | 'refund') => {
    try {
      billDeps.scheduleEmail(kind, billId, bill.amount, event.id);
    } catch (err) {
      deps.log('error', `Bill email not queued (${err instanceof Error ? err.name : 'error'})`, { ...base, reason: 'email_schedule_failed' });
    }
  };

  let result: FinalizeResult;
  try {
    result = await billDeps.record(billId, bill.amount, paymentIntent);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const token = PERMANENT.find((t) => message.includes(t));
    if (token) return review('processing_error', token);
    throw err;
  }

  if (result === 'refund_required') {
    if (await billDeps.refund(paymentIntent, billId)) queueEmail('refund');
    deps.log('info', 'Bill payment is more than the balance, or the bill is no longer payable: refunded in full', base);
    return { status: 200, outcome: 'refunded' };
  }
  // A repeated event answers already_paid, so the customer gets one email per payment.
  if (result === 'paid') queueEmail('payment');
  try {
    await billDeps.markRecorded(paymentIntent);
  } catch (err) {
    deps.log('error', `Bill payment recorded, but not noted on Stripe (${err instanceof Error ? err.name : 'error'})`, {
      ...base,
      reason: 'bill_note_failed',
    });
  }
  deps.log('info', result === 'paid' ? 'Bill payment recorded' : 'Bill payment already recorded (duplicate event)', base);
  return { status: 200, outcome: result === 'paid' ? 'finalized' : 'already_paid' };
}
