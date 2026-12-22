// Closing the Stripe payment page of a cancelled order. Pure: the Stripe calls are injected, so
// every case is unit tested. The order is always cancelled in the database first; this only
// stops the open payment page from taking money, and it never throws: when Stripe is down the
// page closes by itself after CHECKOUT_SESSION_MINUTES, and a payment made in the meantime is
// refunded by the webhook.

export interface OpenSession {
  id: string;
  client_reference_id?: string | null;
}

export interface ExpireDeps {
  /** Checkout Sessions that are still open and recent enough to be payable. */
  listOpen(): AsyncIterable<OpenSession>;
  /** Expires one session; Stripe refuses when it was paid or expired in the meantime. */
  expire(sessionId: string): Promise<unknown>;
  /** Order ids and error names only. */
  log(level: 'info' | 'error', message: string, fields: Record<string, string | number | null>): void;
}

/** Safety limit on the number of open sessions read for one cancellation. */
export const MAX_OPEN_SESSIONS = 500;

/** Expires the open sessions of these orders. Returns how many were expired. */
export async function expireOrderSessions(orderIds: number[], deps: ExpireDeps): Promise<number> {
  if (orderIds.length === 0) return 0;
  const wanted = new Map(orderIds.map((id) => [String(id), id]));
  const name = (err: unknown) => (err instanceof Error ? err.name : 'error');
  let expired = 0;
  try {
    const found: { sessionId: string; orderId: number }[] = [];
    let read = 0;
    for await (const session of deps.listOpen()) {
      const orderId = wanted.get(session.client_reference_id ?? '');
      if (orderId !== undefined) found.push({ sessionId: session.id, orderId });
      if (++read >= MAX_OPEN_SESSIONS) break;
    }
    for (const { sessionId, orderId } of found) {
      try {
        await deps.expire(sessionId);
        expired += 1;
        deps.log('info', 'Payment page of a cancelled order closed', { order: orderId });
      } catch (err) {
        deps.log('error', 'Payment page not closed: a payment made on it is refunded by the webhook', {
          order: orderId,
          error: name(err),
        });
      }
    }
  } catch (err) {
    deps.log('error', 'Open payment pages could not be read: they close by themselves', {
      order: orderIds[0],
      error: name(err),
    });
  }
  return expired;
}

/**
 * Cancels in the database, then closes the payment page. `close` runs only when this call
 * cancelled the order, and its failure never changes the answer.
 */
export async function cancelThenClose(
  orderId: number,
  deps: { cancel(orderId: number): Promise<boolean>; close(orderId: number): void; log: ExpireDeps['log'] },
): Promise<boolean> {
  const cancelled = await deps.cancel(orderId);
  if (!cancelled) return false;
  try {
    deps.close(orderId);
  } catch (err) {
    deps.log('error', 'Payment page not closed: it closes by itself', { order: orderId, error: err instanceof Error ? err.name : 'error' });
  }
  return true;
}
