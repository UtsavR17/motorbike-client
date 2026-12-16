// Pure helpers for the slide-in cart drawer (unit tested; the component is in
// src/components/cart/CartDrawer.tsx).

/** Pages that already show the cart: there the header icon just navigates to /cart. */
export function isCartFlowPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return (
    pathname === '/cart' ||
    pathname.startsWith('/cart/') ||
    pathname === '/checkout' ||
    pathname.startsWith('/checkout/')
  );
}

export interface ClickLike {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
}

/**
 * True when a click on the header cart link should open the drawer instead of following the
 * link. Middle click and modifier clicks (new tab, new window, download) keep the link.
 */
export function shouldOpenCartDrawer(pathname: string | null | undefined, click: ClickLike): boolean {
  if (click.defaultPrevented) return false;
  if (click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return false;
  return !isCartFlowPath(pathname);
}

/**
 * Focus trap: index of the element to focus instead of the browser's default Tab move, or
 * null to let the browser move focus normally. `current` is -1 when focus is outside.
 */
export function trapFocusIndex(current: number, count: number, backwards: boolean): number | null {
  if (count <= 0) return null;
  if (current < 0) return backwards ? count - 1 : 0;
  if (backwards && current === 0) return count - 1;
  if (!backwards && current === count - 1) return 0;
  return null;
}

/** Drawer header text: "1 item", "4 items". */
export function itemCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'item' : 'items'}`;
}
