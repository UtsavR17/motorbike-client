'use client';

import Link from 'next/link';
import { ShoppingCart } from 'lucide-react';
import { useState } from 'react';
import { useReturnToCatalogue } from '@/components/navigation/useReturnToCatalogue';
import { useToast } from '@/components/ui/Toast';
import { MAX_CART_LINES } from '@/config/shop';
import { addedMessage } from '@/lib/cart/messages';
import { useCart } from './CartProvider';
import { QuantityStepper } from './QuantityStepper';

interface AddToCartProps {
  stockId: number;
  name: string;
  price: number;
  /** min(qty_available, MAX_LINE_QTY); 0 when the selected variant is out of stock. */
  maxQty: number;
  /** Brand shown on the page; the fallback catalogue after adding is /parts?brand=<brandId>. */
  brandId: number;
}

/**
 * Quantity stepper + "Add to cart" for the selected variant. After a successful add the
 * customer returns to the catalogue they came from and a toast confirms it; a refused add
 * (stock or cart limit) stays here with the reason.
 */
export function AddToCart({ stockId, name, price, maxQty, brandId }: AddToCartProps) {
  const { add, lines, ready } = useCart();
  const toast = useToast();
  const returnToCatalogue = useReturnToCatalogue();
  const [qty, setQty] = useState(1);
  const [message, setMessage] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const inCart = ready ? (lines.find((l) => l.stockId === stockId)?.qty ?? 0) : 0;
  const outOfStock = maxQty <= 0;

  function onAdd() {
    if (leaving) return;
    const amount = Math.min(qty, maxQty);
    const result = add(stockId, amount, price, maxQty);
    if (result === 'added') {
      setMessage(null);
      setLeaving(true);
      toast.show({ tone: 'success', message: addedMessage(Math.min(amount, maxQty - inCart), name) });
      returnToCatalogue(brandId);
    } else if (result === 'at_max') {
      setMessage(`Your cart already has the most we can sell of this item (${maxQty}).`);
    } else if (result === 'full') {
      setMessage(`Your cart is full (${MAX_CART_LINES} different items). Remove something first.`);
    } else {
      setMessage('We could not save your cart on this device. Check that your browser allows this site to store data.');
    }
  }

  if (outOfStock) {
    return (
      <div>
        <button type="button" disabled className="btn-primary h-11 w-full sm:w-auto">
          <ShoppingCart aria-hidden="true" className="h-4 w-4" />
          Out of stock
        </button>
        <p className="mt-2 text-sm text-ink-muted">This option is out of stock. Choose another option or check back soon.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="add-qty" className="field-label">Quantity</label>
          <QuantityStepper id="add-qty" value={Math.min(qty, maxQty)} max={maxQty} onChange={setQty} label="quantity" />
        </div>
        <button type="button" onClick={onAdd} disabled={leaving} className="btn-primary h-11 flex-1 sm:flex-none">
          <ShoppingCart aria-hidden="true" className="h-4 w-4" />
          Add to cart
        </button>
      </div>
      {inCart > 0 && <p className="text-sm text-ink-muted">{inCart} already in your cart.</p>}
      <div role="status" aria-live="polite">
        {message && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control bg-warn-soft px-3 py-2.5 text-sm font-medium text-warn">
            <span>{message}</span>
            <Link href="/cart" className="font-semibold underline underline-offset-4">View cart</Link>
          </div>
        )}
      </div>
    </div>
  );
}
