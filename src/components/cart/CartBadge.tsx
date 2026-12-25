'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ShoppingCart } from 'lucide-react';
import { isCartFlowPath, shouldOpenCartDrawer } from '@/lib/cart/drawer';
import { useCartDrawer } from './CartDrawer';
import { useCart } from './CartProvider';

/**
 * Header cart link with an item count (rendered only after mount to avoid hydration mismatch).
 * A plain click opens the cart drawer; it stays a real link to /cart, so middle click,
 * Ctrl/Cmd+click and no-JS still work. On /cart and the checkout pages it just navigates.
 */
export function CartBadge() {
  const { count, ready } = useCart();
  const drawer = useCartDrawer();
  const pathname = usePathname();
  const opensDrawer = !isCartFlowPath(pathname);
  const shown = ready && count > 0;
  return (
    <Link
      href="/cart"
      data-cart-trigger=""
      aria-haspopup={opensDrawer ? 'dialog' : undefined}
      aria-expanded={opensDrawer ? drawer.isOpen : undefined}
      onClick={(event) => {
        if (shouldOpenCartDrawer(pathname, event)) {
          event.preventDefault();
          drawer.open(event.currentTarget);
        }
      }}
      className="relative inline-flex h-10 w-10 items-center justify-center rounded-control text-white/90 hover:bg-white/10 hover:text-white"
    >
      <ShoppingCart aria-hidden="true" className="h-5 w-5" />
      <span className="sr-only">{shown ? `Cart, ${count} ${count === 1 ? 'item' : 'items'}` : 'Cart'}</span>
      {shown && (
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-xs font-bold text-on-accent"
        >
          {count > 99 ? '99+' : count}
        </span>
      )}
    </Link>
  );
}
