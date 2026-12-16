// Pure cart maths shared by /cart, /checkout and the cart drawer: lines joined with the prices
// and stock re-read from the database, the subtotal, line problems and quantity caps.
// The browser's stored lines never supply prices; only the looked-up items do.

import { MAX_LINE_QTY } from '@/config/shop';
import type { CartLine } from './storage';

/** The fields of a looked-up cart item that the cart maths needs. */
export interface PricedItem {
  stockId: number;
  price: number;
  /** Most the customer can order: min(qty_available, MAX_LINE_QTY); 0 when out of stock. */
  maxQty: number;
}

export type LineProblem = 'missing' | 'out_of_stock' | 'too_many' | null;

export interface CartRow<T extends PricedItem> {
  line: CartLine;
  info: T | null;
  problem: LineProblem;
}

/**
 * Joins the stored lines with the looked-up items. When the lookup failed, nothing is claimed
 * about the items (no info, no problem) and checkout is blocked.
 */
export function buildCartRows<T extends PricedItem>(
  lines: CartLine[],
  byId: ReadonlyMap<number, T>,
  failed: boolean,
): { rows: CartRow<T>[]; subtotal: number; blocked: boolean } {
  const rows = lines.map((line) => {
    const info = failed ? null : (byId.get(line.stockId) ?? null);
    const problem: LineProblem = !info
      ? failed
        ? null // Lookup failed: we cannot tell, so do not claim the item is gone.
        : 'missing'
      : info.maxQty <= 0
        ? 'out_of_stock'
        : line.qty > info.maxQty
          ? 'too_many'
          : null;
    return { line, info, problem };
  });
  const blocked = failed || rows.some((r) => r.problem !== null || !r.info);
  return { rows, subtotal: cartSubtotal(rows), blocked };
}

/** Sum of price x quantity over the lines that can be bought (problem lines are left out). */
export function cartSubtotal(rows: CartRow<PricedItem>[]): number {
  return rows.reduce((sum, r) => (r.info && !r.problem ? sum + r.info.price * r.line.qty : sum), 0);
}

/** True when the price now differs from the price seen when the item was added. */
export function priceChanged(line: CartLine, info: PricedItem | null): boolean {
  return Boolean(info && line.addedPrice > 0 && Math.abs(line.addedPrice - info.price) >= 0.005);
}

export interface QtyCap {
  max: number;
  /** Why the line cannot go higher: available stock, or the per-item order limit. */
  reason: 'stock' | 'line_limit';
}

/**
 * Highest quantity the + button may reach for a line, or null when the item cannot be bought.
 * catalog_part_variants caps qty_available at the same value as MAX_LINE_QTY, so a maxQty below
 * the limit means the stock is the cap. (The cart limit counts different items, so it never
 * stops + on a line that is already in the cart.)
 */
export function lineQtyCap(info: PricedItem | null): QtyCap | null {
  if (!info || info.maxQty <= 0) return null;
  const max = Math.min(info.maxQty, MAX_LINE_QTY);
  return { max, reason: max < MAX_LINE_QTY ? 'stock' : 'line_limit' };
}

/** Short hint shown when a line is at its cap. */
export function capHint(cap: QtyCap): string {
  return cap.reason === 'stock' ? `Only ${cap.max} in stock.` : `Limit of ${cap.max} per item.`;
}

/* ------------------------ Lookup cache (stale while revalidate) ------------------------ */
// Removing or restoring a line re-reads the cart, but the lines already looked up keep their
// data meanwhile, so the cart does not flash back to a loading state.

export interface LookupCache<T extends { stockId: number }> {
  byId: Map<number, T>;
  /** Ids that have been looked up at least once (found or not). */
  known: Set<number>;
  failed: boolean;
}

export function emptyLookup<T extends { stockId: number }>(): LookupCache<T> {
  return { byId: new Map(), known: new Set(), failed: false };
}

/** Result of a lookup of `requested`: requested ids missing from `items` are no longer sold. */
export function mergeLookup<T extends { stockId: number }>(
  prev: LookupCache<T>,
  requested: number[],
  items: T[],
): LookupCache<T> {
  const byId = new Map(prev.byId);
  for (const id of requested) byId.delete(id);
  for (const item of items) byId.set(item.stockId, item);
  return { byId, known: new Set([...prev.known, ...requested]), failed: false };
}

export function failLookup<T extends { stockId: number }>(prev: LookupCache<T>, requested: number[]): LookupCache<T> {
  return { ...prev, known: new Set([...prev.known, ...requested]), failed: true };
}

/** True while a line has never been looked up (show a skeleton for it). */
export function lookupPending(cache: LookupCache<{ stockId: number }>, lines: CartLine[]): boolean {
  return lines.some((l) => !cache.known.has(l.stockId));
}
