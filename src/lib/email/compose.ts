// Builds an order email from an order (Task 56). Pure: used by the webhook's email loader and by
// scripts/test-order-email.mjs, so both render exactly the same way. A rendering error comes
// back as "render_failed" with a sanitized detail instead of being thrown, so it is never
// mistaken for an SMTP failure.

import type { MyOrder, MyOrderItem } from '@/lib/orders/my-order';
import { buildOrderDocument, type DocumentBuyer } from '@/lib/orders/documents';
import type { RefundReason } from '@/lib/stripe/refund-reason';
import { errorDetail, type EmailErrorDetail } from './smtp';
import { confirmationEmail, refundEmail, type EmailMessage, type OrderEmailType } from './templates';

export type ComposeResult = { message: EmailMessage } | { error: 'render_failed'; detail: EmailErrorDetail };

export function composeOrderEmail(
  type: OrderEmailType,
  order: MyOrder,
  items: MyOrderItem[],
  buyer: DocumentBuyer,
  siteUrl: string,
  refundReason?: RefundReason,
): ComposeResult {
  try {
    const doc = buildOrderDocument(order, items, buyer);
    const ctx = { firstName: buyer.firstName, siteUrl, refundReason };
    return { message: type === 'refund_issued' ? refundEmail(doc, ctx) : confirmationEmail(doc, ctx) };
  } catch (err) {
    return { error: 'render_failed', detail: errorDetail(err) };
  }
}
