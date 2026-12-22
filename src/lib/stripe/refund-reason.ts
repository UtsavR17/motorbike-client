// Why a payment was refunded automatically although the order was never marked paid. Kept on the
// PaymentIntent (metadata.cancel_reason), because the order row does not say why it was cancelled.

/** sold_out: the item or motorcycle went to someone else. cancelled: cancelled before the payment. */
export type RefundReason = 'sold_out' | 'cancelled';

export const REFUND_REASON_KEY = 'cancel_reason';

/** Anything that is not clearly "sold out" is described as cancelled, which is true either way. */
export function refundReasonFrom(metadata: Record<string, string> | null | undefined): RefundReason {
  return metadata?.[REFUND_REASON_KEY] === 'sold_out' ? 'sold_out' : 'cancelled';
}

/** Reason for an expanded PaymentIntent; an id only (not expanded) or null reads as cancelled. */
export function refundReasonOfIntent(intent: unknown): RefundReason {
  if (!intent || typeof intent !== 'object') return 'cancelled';
  return refundReasonFrom((intent as { metadata?: Record<string, string> | null }).metadata);
}
