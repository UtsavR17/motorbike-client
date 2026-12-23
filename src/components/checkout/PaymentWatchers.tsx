'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useCart } from '@/components/cart/CartProvider';

/**
 * Clears the current owner's cart once per paid order (revisiting the page later does not wipe a
 * new cart). The tracking is per owner, like the cart itself.
 */
export function ClearCartOnce({ orderId }: { orderId: number }) {
  const { clearForOrder, ready } = useCart();
  useEffect(() => {
    if (ready) clearForOrder(orderId);
  }, [orderId, clearForOrder, ready]);
  return null;
}

/**
 * While the webhook confirms the payment, re-renders the server page every 2 seconds for
 * about 30 seconds, then shows a reassuring message instead.
 */
export function AwaitPaymentConfirmation({
  intervalMs = 2000,
  attempts = 15,
  what = 'order',
}: {
  intervalMs?: number;
  attempts?: number;
  /** What is being finalised, for the message. */
  what?: 'order' | 'reservation' | 'bill';
}) {
  const router = useRouter();
  const [tries, setTries] = useState(0);
  const done = tries >= attempts;

  useEffect(() => {
    if (done) return;
    const t = setTimeout(() => {
      setTries((n) => n + 1);
      router.refresh();
    }, intervalMs);
    return () => clearTimeout(t);
  }, [tries, done, intervalMs, router]);

  return (
    <p role="status" aria-live="polite" className="text-sm text-ink-muted">
      {done
        ? `We have received your payment and are finalising your ${what}. It will appear in ${what === 'bill' ? 'My appointments' : 'My orders'} shortly.`
        : 'Confirming your payment with the bank. This usually takes a few seconds...'}
    </p>
  );
}
