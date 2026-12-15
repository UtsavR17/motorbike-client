'use client';

import Link from 'next/link';
import { Trash2, TriangleAlert } from 'lucide-react';
import type { RefObject } from 'react';
import { ProductImage } from '@/components/ui/ProductImage';
import { priceChanged } from '@/lib/cart/rows';
import { itemCountLabel } from '@/lib/cart/drawer';
import { formatMoney } from '@/lib/format';
import { useCart } from './CartProvider';
import { useCartItems } from './CartView';
import { QuantityStepper } from './QuantityStepper';

interface CartDrawerItemsProps {
  onClose: () => void;
  /** The drawer heading, focused when the focused control disappears (for example after Remove). */
  headingRef: RefObject<HTMLHeadingElement | null>;
}

function SkeletonRows() {
  return (
    <ul aria-hidden="true" className="space-y-3 p-4">
      {[0, 1, 2].map((i) => (
        <li key={i} className="flex gap-3 rounded-card border border-line bg-card p-3">
          <div className="h-20 w-20 shrink-0 animate-pulse rounded-control bg-line/70" />
          <div className="flex-1 space-y-2 py-1">
            <div className="h-3 w-1/3 animate-pulse rounded bg-line/70" />
            <div className="h-4 w-3/4 animate-pulse rounded bg-line/70" />
            <div className="h-4 w-1/4 animate-pulse rounded bg-line/70" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Drawer body: the same priced and validated lines as /cart (useCartItems re-reads prices and
 * stock from the database), in a compact layout, with the summary and the two buttons.
 */
export function CartDrawerItems({ onClose, headingRef }: CartDrawerItemsProps) {
  const { setQty, remove, count } = useCart();
  const { ready, loading, failed, rows, subtotal, blocked } = useCartItems();

  if (!ready || (loading && rows.length > 0)) {
    return (
      <div role="status" aria-label="Loading your cart" className="flex-1 overflow-hidden">
        <SkeletonRows />
        <span className="sr-only">Loading your cart</span>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-ink-muted">
        Your cart is empty.
      </div>
    );
  }

  function onRemove(stockId: number) {
    remove(stockId);
    headingRef.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <div className="flex-1 overflow-y-auto overscroll-contain">
        {failed && (
          <p role="alert" className="m-4 mb-0 rounded-control bg-bad-soft px-3 py-2 text-sm font-medium text-bad">
            We could not check prices and stock right now. Please try again.
          </p>
        )}
        <ul className="divide-y divide-line px-4">
          {rows.map(({ line, info, problem }) => {
            const name = info ? info.name : 'Item no longer available';
            const href = info ? `/parts/${info.partId}?brand=${info.brandId}&variant=${info.stockId}` : null;
            const changed = info && priceChanged(line, info);
            return (
              <li key={line.stockId} className="flex gap-3 py-4">
                <div
                  className={`relative h-20 w-20 shrink-0 overflow-hidden rounded-control border bg-card ${
                    problem ? 'border-warn' : 'border-line'
                  }`}
                >
                  <ProductImage src={info?.imageUrl} alt={name} sizes="80px" />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  {info && (
                    <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">
                      {info.brand}
                      {info.category ? ` / ${info.category}` : ''}
                    </p>
                  )}
                  <h3 className="text-sm font-semibold leading-snug">
                    {href ? (
                      <Link href={href} onClick={onClose} className="hover:text-accent-strong hover:underline">
                        {name}
                      </Link>
                    ) : (
                      name
                    )}
                  </h3>
                  {info && info.size !== 'Standard' && <p className="text-xs text-ink-muted">Size {info.size}</p>}
                  {info && <p className="text-sm font-bold">{formatMoney(info.price)}</p>}

                  {changed && (
                    <p className="text-xs font-medium text-warn">
                      Price changed from {formatMoney(line.addedPrice)} to {formatMoney(info.price)}.
                    </p>
                  )}
                  {problem === 'missing' && <p className="text-xs font-medium text-bad">This item is no longer sold. Please remove it.</p>}
                  {problem === 'out_of_stock' && <p className="text-xs font-medium text-bad">Out of stock. Remove it to continue to checkout.</p>}
                  {problem === 'too_many' && info && (
                    <p className="text-xs font-medium text-warn">Only {info.maxQty} available. Reduce the quantity to continue.</p>
                  )}

                  <div className="mt-1 flex items-center justify-between gap-2">
                    {info && info.maxQty > 0 ? (
                      <QuantityStepper
                        value={line.qty}
                        max={Math.max(info.maxQty, line.qty)}
                        onChange={(q) => setQty(line.stockId, Math.min(q, info.maxQty))}
                        label={`quantity of ${name}`}
                      />
                    ) : (
                      <span className="text-sm text-ink-muted">Quantity: {line.qty}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemove(line.stockId)}
                      aria-label={`Remove ${name}`}
                      className="flex h-10 w-10 items-center justify-center rounded-control border border-line bg-card text-bad hover:border-bad"
                    >
                      <Trash2 aria-hidden="true" className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-3 border-t border-line bg-card p-4">
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-ink-muted">Subtotal</span>
          <span className="text-lg font-bold">{formatMoney(subtotal)}</span>
        </div>
        {/* Announces quantity and subtotal changes politely. */}
        <p className="sr-only" aria-live="polite">
          {itemCountLabel(count)}, subtotal {formatMoney(subtotal)}
        </p>
        <p className="text-xs text-ink-muted">Delivery or pickup is chosen at checkout.</p>
        {blocked && (
          <p className="flex gap-1.5 text-xs font-medium text-warn">
            <TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0" />
            Some items need your attention before checkout.
          </p>
        )}
        <Link href="/cart" onClick={onClose} className="btn-primary h-11 w-full">
          View Cart / Checkout
        </Link>
        <button type="button" onClick={onClose} className="btn-outline h-11 w-full">
          Continue Shopping
        </button>
      </div>
    </>
  );
}
