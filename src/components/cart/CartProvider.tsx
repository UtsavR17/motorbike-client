'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  addToCart,
  cartCount,
  cartKey,
  clearCartOncePerOrder,
  markSignedOut,
  parseStoredCart,
  removeLine,
  restoreLine,
  setLineQty,
  shownOwnerChange,
  syncCartOwner,
  writeCart,
  type CartLine,
  type KeyValueStore,
} from '@/lib/cart/storage';
import { createClient } from '@/lib/supabase/client';

/* ------------------------- localStorage-backed store ------------------------ */
// One cart per owner on this device (DEC-10): the signed-in user's id, or the guest. Carts are
// stored on the device per account and do not roam between devices (no database cart).
// Signing out keeps the account's cart stored and shows the guest cart; signing in again on
// this device shows that account's cart with any guest items merged in (Task 53 C).

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

/** window.localStorage, or null when storage is blocked (private mode, policies). */
function storage(): KeyValueStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readRaw(ownerId: string | null): string | null {
  try {
    return storage()?.getItem(cartKey(ownerId)) ?? null;
  } catch {
    return null; // Behave as an empty cart.
  }
}

/** Saves the owner's lines; returns false when storage is blocked or full (nothing saved). */
function writeLines(ownerId: string | null, lines: CartLine[]): boolean {
  let saved = false;
  try {
    const store = storage();
    if (store) {
      writeCart(store, ownerId, lines);
      saved = true;
    }
  } catch {
    // Ignore: the cart simply will not persist.
  }
  notify();
  return saved;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Keep tabs in sync (an owner's cart cleared in one tab empties the badge in the others).
  const onStorage = () => listener();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

const noopSubscribe = () => () => {};

/* -------------------------------- Context -------------------------------- */

/** What remove() took out, for Undo. Only valid for the same owner and cart generation. */
export interface RemovedLine {
  line: CartLine;
  index: number;
  ownerId: string | null;
  epoch: number;
}

interface CartApi {
  lines: CartLine[];
  count: number;
  /** False during server rendering and hydration; render counts only when true. */
  ready: boolean;
  /**
   * Adds qty, capped at maxQty for that line. Returns "full" when the cart has no room and
   * "error" when the device could not save the cart (storage blocked or full).
   */
  add(stockId: number, qty: number, price: number, maxQty: number): 'added' | 'at_max' | 'full' | 'error';
  setQty(stockId: number, qty: number, maxQty?: number): void;
  /** Removes a line; returns what was removed (for Undo), or null when it was not in the cart. */
  remove(stockId: number): RemovedLine | null;
  /**
   * Undo of remove(): puts the line back, quantity capped at maxQty. Refused (false) after a
   * sign-out, an owner change, a cleared cart or a paid order since the removal.
   */
  restore(removed: RemovedLine, maxQty: number): boolean;
  clear(): void;
  /** Clears this owner's cart once per paid order (owner-scoped tracking). */
  clearForOrder(orderId: number): void;
  /**
   * Called just before signing out: shows the guest cart in this tab and the other open tabs.
   * The account's cart stays stored on this device for its next sign-in here.
   */
  onSignOut(): void;
}

const CartContext = createContext<CartApi | null>(null);

/**
 * accountId comes from the server layout (the signed-in user's id, or null for guests), so the
 * browser makes no extra request to know whose cart to show.
 */
export function CartProvider({ ownerId: accountId, children }: { ownerId: string | null; children: ReactNode }) {
  // The cart shown is the account's, or the guest's once a sign-out is seen in this tab or
  // another one, before the server layout catches up. A new account id starts over.
  const [seenAccount, setSeenAccount] = useState(accountId);
  const [signedOut, setSignedOut] = useState(false);
  if (seenAccount !== accountId) {
    setSeenAccount(accountId);
    setSignedOut(false);
  }
  const ownerId = signedOut ? null : accountId;

  const getSnapshot = useCallback(() => readRaw(ownerId), [ownerId]);
  const raw = useSyncExternalStore(subscribe, getSnapshot, () => null);
  const ready = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const lines = useMemo(() => parseStoredCart(raw), [raw]);

  // Undo is only allowed for the owner and cart generation it was removed from: the epoch
  // changes whenever the cart is cleared or its owner changes (sign-in, sign-out, payment).
  const ownerRef = useRef(ownerId);
  const epochRef = useRef(0);
  useEffect(() => {
    ownerRef.current = ownerId;
    epochRef.current += 1;
  }, [ownerId]);
  useEffect(() => {
    const key = cartKey(ownerId);
    // Another tab cleared this owner's cart (payment) or all storage.
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || (event.key === key && event.newValue === null)) epochRef.current += 1;
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [ownerId]);
  useEffect(() => {
    // Another tab signed out (guest cart shown) or this account signed in there again.
    const onStorage = (event: StorageEvent) => {
      const change = shownOwnerChange(accountId, event);
      if (change) setSignedOut(change === 'guest');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [accountId]);

  // On load and whenever the shown owner changes: drop the legacy cart, and merge the guest
  // cart into a signed-in user's cart.
  useEffect(() => {
    try {
      const store = storage();
      if (store && syncCartOwner(store, ownerId)) notify();
    } catch {
      // Storage unavailable: nothing to sync.
    }
  }, [ownerId]);

  // Second path for sign-out: the browser client reports SIGNED_OUT (for example after the
  // session ends in another tab). The first path is onSignOut + the owner change above.
  useEffect(() => {
    if (!accountId) return;
    let unsubscribe: (() => void) | undefined;
    try {
      const { data } = createClient().auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT') {
          epochRef.current += 1;
          setSignedOut(true);
        }
      });
      unsubscribe = () => data.subscription.unsubscribe();
    } catch {
      // Supabase env missing in the browser: the owner-change path still applies.
    }
    return () => unsubscribe?.();
  }, [accountId]);

  const add = useCallback<CartApi['add']>(
    (stockId, qty, price, maxQty) => {
      const { result, lines: next } = addToCart(parseStoredCart(readRaw(ownerId)), stockId, qty, price, maxQty);
      if (result !== 'added') return result;
      return writeLines(ownerId, next) ? 'added' : 'error';
    },
    [ownerId],
  );

  const setQty = useCallback<CartApi['setQty']>(
    (stockId, qty, maxQty) => writeLines(ownerId, setLineQty(parseStoredCart(readRaw(ownerId)), stockId, qty, maxQty)),
    [ownerId],
  );

  const remove = useCallback(
    (stockId: number): RemovedLine | null => {
      const current = parseStoredCart(readRaw(ownerId));
      const index = current.findIndex((l) => l.stockId === stockId);
      writeLines(ownerId, removeLine(current, stockId));
      return index === -1 ? null : { line: current[index], index, ownerId, epoch: epochRef.current };
    },
    [ownerId],
  );

  const restore = useCallback(
    (removed: RemovedLine, maxQty: number) => {
      if (removed.ownerId !== ownerRef.current || removed.ownerId !== ownerId) return false;
      if (removed.epoch !== epochRef.current) return false;
      const next = restoreLine(parseStoredCart(readRaw(ownerId)), removed.line, removed.index, maxQty);
      return next ? writeLines(ownerId, next) : false;
    },
    [ownerId],
  );

  const clear = useCallback(() => {
    epochRef.current += 1;
    writeLines(ownerId, []);
  }, [ownerId]);

  const clearForOrder = useCallback(
    (orderId: number) => {
      try {
        const store = storage();
        if (store && clearCartOncePerOrder(store, ownerId, orderId)) {
          epochRef.current += 1;
          notify();
        }
      } catch {
        epochRef.current += 1;
        writeLines(ownerId, []);
      }
    },
    [ownerId],
  );

  const onSignOut = useCallback(() => {
    epochRef.current += 1;
    try {
      const store = storage();
      if (store) markSignedOut(store);
    } catch {
      // Ignore: the owner change after sign-out shows the guest cart as well.
    }
    setSignedOut(true);
  }, []);

  const value = useMemo<CartApi>(
    () => ({ lines, count: cartCount(lines), ready, add, setQty, remove, restore, clear, clearForOrder, onSignOut }),
    [lines, ready, add, setQty, remove, restore, clear, clearForOrder, onSignOut],
  );
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartApi {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
