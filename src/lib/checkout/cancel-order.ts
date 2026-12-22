import 'server-only';

import { after } from 'next/server';
import { cancelMyPendingOrder } from '@/lib/account/orders';
import { cancelThenClose, expireOrderSessions } from '@/lib/stripe/expire-sessions';
import { expireSessionDeps, logCheckout } from '@/lib/stripe/server';

/**
 * Closes the Stripe payment pages of orders that are already cancelled, after the response is
 * sent: the customer never waits for Stripe, and a Stripe failure cannot undo the cancellation.
 * Pass only ids of the signed-in customer's own cancelled orders. Never throws.
 */
export function closePaymentPages(orderIds: number[]): void {
  if (orderIds.length === 0) return;
  const failed = (err: unknown) =>
    logCheckout('error', 'Payment page not closed: it closes by itself', {
      order: orderIds[0],
      error: err instanceof Error ? err.name : 'error',
    });
  try {
    after(async () => {
      try {
        // Throws only when Stripe is not configured.
        await expireOrderSessions(orderIds, expireSessionDeps());
      } catch (err) {
        failed(err);
      }
    });
  } catch (err) {
    failed(err);
  }
}

/**
 * Cancels the customer's own Pending Payment order, then closes its payment page. True when it
 * was cancelled. Nothing is sent to Stripe for another customer's order or one that moved on,
 * because the database function returns false for those.
 */
export async function cancelPendingOrder(orderId: number): Promise<boolean> {
  return cancelThenClose(orderId, { cancel: cancelMyPendingOrder, close: (id) => closePaymentPages([id]), log: logCheckout });
}
