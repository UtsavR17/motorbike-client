// Cart storage format and pure operations. The browser keeps only stock ids, quantities
// and the price seen when the item was added; everything else is re-read from the database.
// Stored data is never trusted: it is validated, clamped and merged on every load.

import { MAX_CART_LINES, MAX_LINE_QTY } from '@/config/shop';

// Carts are stored on the device, one per account (DEC-10): "motohub-cart-v2:<userId>" for a
// signed-in customer and "motohub-cart-v2:guest" for guests. They do not roam between devices
// (a database cart is out of scope). Signing out does not delete the account's cart: the
// visible cart switches to the guest cart, and the account's cart comes back when the same
// account signs in on this device again (Task 53 C). Isolation comes from the keys: a guest
// only ever reads the guest key, and an account only its own key.
export const CART_KEY_PREFIX = 'motohub-cart-v2:';
export const GUEST_OWNER = 'guest';
/** Pre-v2 single cart (owner unknown): deleted on first load, never imported. */
export const LEGACY_CART_KEY = 'motohub-cart-v1';
/**
 * The account whose cart is shown on this device now (absent for a guest). Removed on
 * sign-out; other open tabs watch it (storage event) to switch to the guest cart as well.
 */
export const LAST_OWNER_KEY = 'motohub-cart-owner';
/** Ignore stored carts larger than this many characters (corrupt or tampered data). */
const MAX_STORED_LENGTH = 10_000;

export interface CartLine {
  stockId: number;
  qty: number;
  /** Price (Rs.) when the item was added; only used to show "price changed" notices. */
  addedPrice: number;
}

function isStockId(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 2_147_483_647;
}

export function clampQty(qty: number, max: number = MAX_LINE_QTY): number {
  if (!Number.isFinite(qty)) return 1;
  return Math.min(Math.max(Math.trunc(qty), 1), Math.max(1, Math.min(max, MAX_LINE_QTY)));
}

/** Merges duplicate stock ids (quantities add up, capped) and keeps at most MAX_CART_LINES. */
export function normaliseCart(lines: CartLine[]): CartLine[] {
  const out: CartLine[] = [];
  for (const line of lines) {
    const existing = out.find((l) => l.stockId === line.stockId);
    if (existing) {
      existing.qty = clampQty(existing.qty + line.qty);
    } else if (out.length < MAX_CART_LINES) {
      out.push({ stockId: line.stockId, qty: clampQty(line.qty), addedPrice: line.addedPrice });
    }
  }
  return out;
}

/** Parses the stored JSON. Malformed entries are dropped; malformed or oversized data gives []. */
export function parseStoredCart(raw: string | null | undefined): CartLine[] {
  if (!raw || raw.length > MAX_STORED_LENGTH) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const lines: CartLine[] = [];
  for (const item of data.slice(0, MAX_CART_LINES * 2)) {
    if (!item || typeof item !== 'object') continue;
    const { stockId, qty, addedPrice } = item as Record<string, unknown>;
    if (!isStockId(stockId)) continue;
    if (typeof qty !== 'number' || !Number.isFinite(qty) || qty < 1) continue;
    const price = typeof addedPrice === 'number' && Number.isFinite(addedPrice) && addedPrice >= 0 ? addedPrice : 0;
    lines.push({ stockId, qty, addedPrice: price });
  }
  return normaliseCart(lines);
}

export function serializeCart(lines: CartLine[]): string {
  return JSON.stringify(lines.map(({ stockId, qty, addedPrice }) => ({ stockId, qty, addedPrice })));
}

/** Adds qty of a stock item (merging with an existing line). Returns null when the cart is full. */
export function addLine(lines: CartLine[], line: CartLine): CartLine[] | null {
  if (!isStockId(line.stockId)) return lines;
  const exists = lines.some((l) => l.stockId === line.stockId);
  if (!exists && lines.length >= MAX_CART_LINES) return null;
  return normaliseCart([...lines, { ...line, qty: clampQty(line.qty) }]);
}

export type AddResult = 'added' | 'at_max' | 'full';

/**
 * Adds qty of a stock item, capped so the line never exceeds maxQty (stock and per-item limit).
 * "at_max" when the line is already at the cap, "full" when a new line does not fit the cart.
 */
export function addToCart(
  lines: CartLine[],
  stockId: number,
  qty: number,
  price: number,
  maxQty: number,
): { result: AddResult; lines: CartLine[] } {
  const existing = lines.find((l) => l.stockId === stockId)?.qty ?? 0;
  if (existing >= maxQty) return { result: 'at_max', lines };
  const next = addLine(lines, { stockId, qty: Math.min(qty, maxQty - existing), addedPrice: price });
  return next ? { result: 'added', lines: next } : { result: 'full', lines };
}

export function setLineQty(lines: CartLine[], stockId: number, qty: number, max?: number): CartLine[] {
  return lines.map((l) => (l.stockId === stockId ? { ...l, qty: clampQty(qty, max) } : l));
}

export function removeLine(lines: CartLine[], stockId: number): CartLine[] {
  return lines.filter((l) => l.stockId !== stockId);
}

/**
 * Undo of a removal: puts the line back at its old position with its old quantity, capped at
 * maxQty (current stock and per-item limit; a maxQty of 0 keeps the old quantity so the line
 * shows as unavailable again). If the item was added again meanwhile the quantities add up.
 * Returns null when a new line no longer fits the cart.
 */
export function restoreLine(lines: CartLine[], removed: CartLine, index: number, maxQty: number): CartLine[] | null {
  if (!isStockId(removed.stockId)) return lines;
  const cap = maxQty > 0 ? Math.min(maxQty, MAX_LINE_QTY) : MAX_LINE_QTY;
  if (lines.some((l) => l.stockId === removed.stockId)) {
    return lines.map((l) => (l.stockId === removed.stockId ? { ...l, qty: clampQty(l.qty + removed.qty, cap) } : l));
  }
  if (lines.length >= MAX_CART_LINES) return null;
  const at = Math.min(Math.max(0, Math.trunc(index) || 0), lines.length);
  return [...lines.slice(0, at), { ...removed, qty: clampQty(removed.qty, cap) }, ...lines.slice(at)];
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((n, l) => n + l.qty, 0);
}

/* --------------------------- Per-owner storage --------------------------- */

/** Minimal Storage interface (window.localStorage, or a fake in tests). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Storage key of an owner's cart; null or '' is the guest. */
export function cartKey(ownerId: string | null | undefined): string {
  return CART_KEY_PREFIX + (ownerId ? ownerId : GUEST_OWNER);
}

export function readCart(store: KeyValueStore, ownerId: string | null): CartLine[] {
  return parseStoredCart(store.getItem(cartKey(ownerId)));
}

export function writeCart(store: KeyValueStore, ownerId: string | null, lines: CartLine[]): void {
  if (lines.length === 0) store.removeItem(cartKey(ownerId));
  else store.setItem(cartKey(ownerId), serializeCart(lines));
}

/** Guest lines added to the user's cart: quantities add up per stock id, line and cart limits apply. */
export function mergeCarts(user: CartLine[], guest: CartLine[]): CartLine[] {
  return normaliseCart([...user, ...guest]);
}

/**
 * Brings the device in line with the owner shown now (call on load and whenever it changes):
 * - deletes the legacy single cart (owner unknown, never imported);
 * - for a signed-in owner, merges the guest cart into theirs (quantities add up per stock id
 *   within the caps), deletes the guest cart and records the owner as the one shown;
 * - for a guest, clears the shown owner.
 * Other accounts' carts are left alone: they stay on the device for their own next sign-in
 * and are never read for anyone else.
 * Returns true when any cart changed.
 */
export function syncCartOwner(store: KeyValueStore, ownerId: string | null): boolean {
  let changed = false;
  if (store.getItem(LEGACY_CART_KEY) !== null) {
    store.removeItem(LEGACY_CART_KEY);
    changed = true;
  }
  if (ownerId) {
    const guest = readCart(store, null);
    if (guest.length > 0) {
      writeCart(store, ownerId, mergeCarts(readCart(store, ownerId), guest));
      store.removeItem(cartKey(null));
      changed = true;
    }
    // Same value: no write, so other tabs get no storage event.
    if (store.getItem(LAST_OWNER_KEY) !== ownerId) store.setItem(LAST_OWNER_KEY, ownerId);
  } else if (store.getItem(LAST_OWNER_KEY) !== null) {
    store.removeItem(LAST_OWNER_KEY);
  }
  return changed;
}

/**
 * Sign-out on this device (before the request): the account's cart and its paid-order
 * tracking stay stored; only the shown owner is cleared, so this tab and, through the storage
 * event, the other open tabs show the guest cart.
 */
export function markSignedOut(store: KeyValueStore): void {
  store.removeItem(LAST_OWNER_KEY);
}

/**
 * For a tab that shows `accountId`'s cart: what a storage event on another tab means.
 * "guest" when the shown owner was removed or became another account (sign-out or a different
 * sign-in elsewhere), "account" when it is this account again, null when the event is unrelated.
 */
export function shownOwnerChange(
  accountId: string | null,
  event: { key: string | null; newValue: string | null },
): 'guest' | 'account' | null {
  if (!accountId || event.key !== LAST_OWNER_KEY) return null;
  return event.newValue === accountId ? 'account' : 'guest';
}

/* ------------------- Cleared-once tracking after payment ------------------ */

export function clearedOrdersKey(ownerId: string | null): string {
  return `motohub-cart-cleared-orders:${ownerId ? ownerId : GUEST_OWNER}`;
}

/**
 * Clears the owner's cart once per paid order. Returns true when it cleared now; a later visit
 * to the same success page does not wipe a newer cart.
 */
export function clearCartOncePerOrder(store: KeyValueStore, ownerId: string | null, orderId: number): boolean {
  let done: number[] = [];
  try {
    const parsed = JSON.parse(store.getItem(clearedOrdersKey(ownerId)) ?? '[]') as unknown;
    done = Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === 'number') : [];
  } catch {
    done = [];
  }
  if (done.includes(orderId)) return false;
  store.removeItem(cartKey(ownerId));
  store.setItem(clearedOrdersKey(ownerId), JSON.stringify([...done, orderId].slice(-20)));
  return true;
}
