// Unit tests for the cart maths shared by /cart, /checkout and the cart drawer (Task 52, 3.4
// and 3.5): badge total, subtotal, line problems, quantity caps and the lookup cache.
// Run: npm test

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { MAX_CART_LINES, MAX_LINE_QTY } from '../src/config/shop.ts';
import {
  buildCartRows,
  capHint,
  cartSubtotal,
  emptyLookup,
  failLookup,
  lineQtyCap,
  lookupPending,
  mergeLookup,
  priceChanged,
} from '../src/lib/cart/rows.ts';
import { addToCart, cartCount, removeLine, restoreLine, setLineQty } from '../src/lib/cart/storage.ts';

const line = (stockId, qty, addedPrice = 100) => ({ stockId, qty, addedPrice });
const item = (stockId, price, maxQty) => ({ stockId, price, maxQty });
const byId = (...items) => new Map(items.map((i) => [i.stockId, i]));

describe('badge total (sum of quantities, not distinct products)', () => {
  test('2 + 1 + 1 gives 4', () => {
    assert.equal(cartCount([line(1, 2), line(2, 1), line(3, 1)]), 4);
  });

  test('follows add, plus, minus, remove and clear', () => {
    let lines = [line(1, 2), line(2, 1), line(3, 1)];
    lines = addToCart(lines, 4, 1, 50, 5).lines;
    assert.equal(cartCount(lines), 5);
    lines = setLineQty(lines, 1, 3);
    assert.equal(cartCount(lines), 6);
    lines = setLineQty(lines, 1, 2);
    assert.equal(cartCount(lines), 5);
    lines = removeLine(lines, 2);
    assert.equal(cartCount(lines), 4);
    assert.equal(cartCount([]), 0);
  });
});

describe('subtotal from database prices only', () => {
  test('several items: price x quantity summed', () => {
    const lines = [line(1, 2, 999), line(2, 1, 1), line(3, 3, 0)];
    const { subtotal, blocked } = buildCartRows(lines, byId(item(1, 2400, 5), item(2, 650, 10), item(3, 100, 10)), false);
    assert.equal(subtotal, 2 * 2400 + 650 + 3 * 100);
    assert.equal(blocked, false);
  });

  test('changes with quantity and removal', () => {
    const items = byId(item(1, 2400, 5), item(2, 650, 10));
    let lines = [line(1, 1), line(2, 1)];
    assert.equal(buildCartRows(lines, items, false).subtotal, 3050);
    lines = setLineQty(lines, 1, 2);
    assert.equal(buildCartRows(lines, items, false).subtotal, 5450);
    lines = removeLine(lines, 2);
    assert.equal(buildCartRows(lines, items, false).subtotal, 4800);
    assert.equal(buildCartRows([], items, false).subtotal, 0);
  });

  test('problem lines are flagged, left out of the subtotal and block checkout', () => {
    const lines = [line(1, 2), line(2, 1), line(3, 4), line(4, 1)];
    const { rows, subtotal, blocked } = buildCartRows(lines, byId(item(1, 100, 5), item(2, 50, 0), item(3, 10, 3)), false);
    assert.deepEqual(
      rows.map((r) => r.problem),
      [null, 'out_of_stock', 'too_many', 'missing'],
    );
    assert.equal(subtotal, 200);
    assert.equal(blocked, true);
    assert.equal(cartSubtotal(rows), 200);
  });

  test('failed lookup: no info, no claims, blocked', () => {
    const { rows, subtotal, blocked } = buildCartRows([line(1, 1)], byId(item(1, 100, 5)), true);
    assert.equal(rows[0].info, null);
    assert.equal(rows[0].problem, null);
    assert.equal(subtotal, 0);
    assert.equal(blocked, true);
  });

  test('price change notice compares with the price seen when added', () => {
    assert.equal(priceChanged(line(1, 1, 2400), item(1, 2500, 5)), true);
    assert.equal(priceChanged(line(1, 1, 2400), item(1, 2400.001, 5)), false);
    assert.equal(priceChanged(line(1, 1, 0), item(1, 2500, 5)), false, 'unknown old price');
    assert.equal(priceChanged(line(1, 1, 2400), null), false);
  });
});

describe('quantity cap (+ button)', () => {
  test('stock 5, 4 in the cart: add 1 works, then + is disabled and adding is refused', () => {
    let lines = [line(26, 4, 2400)];
    const first = addToCart(lines, 26, 1, 2400, 5);
    assert.equal(first.result, 'added');
    lines = first.lines;
    assert.equal(lines[0].qty, 5);
    const cap = lineQtyCap(item(26, 2400, 5));
    assert.deepEqual(cap, { max: 5, reason: 'stock' });
    assert.equal(lines[0].qty >= cap.max, true, '+ disabled');
    assert.equal(capHint(cap), 'Only 5 in stock.');
    assert.equal(addToCart(lines, 26, 1, 2400, 5).result, 'at_max');
  });

  test('adding more than fits is capped at the stock', () => {
    const { result, lines } = addToCart([line(26, 3)], 26, 5, 2400, 5);
    assert.equal(result, 'added');
    assert.equal(lines[0].qty, 5);
  });

  test('plenty of stock: the per-item limit is the cap', () => {
    const cap = lineQtyCap(item(1, 100, MAX_LINE_QTY));
    assert.deepEqual(cap, { max: MAX_LINE_QTY, reason: 'line_limit' });
    assert.equal(capHint(cap), `Limit of ${MAX_LINE_QTY} per item.`);
  });

  test('out of stock or unknown: no cap (the line cannot be bought)', () => {
    assert.equal(lineQtyCap(item(1, 100, 0)), null);
    assert.equal(lineQtyCap(null), null);
  });

  test('a new line does not fit a full cart', () => {
    const full = Array.from({ length: MAX_CART_LINES }, (_, i) => line(i + 1, 1));
    assert.equal(addToCart(full, 999, 1, 10, 5).result, 'full');
    assert.equal(addToCart(full, 1, 1, 10, 5).result, 'added', 'an existing line still grows');
  });
});

describe('lookup cache (no loading flash after remove or undo)', () => {
  test('first lookup: pending until known', () => {
    const lines = [line(1, 1), line(2, 1)];
    let cache = emptyLookup();
    assert.equal(lookupPending(cache, lines), true);
    cache = mergeLookup(cache, [1, 2], [item(1, 100, 5)]);
    assert.equal(lookupPending(cache, lines), false);
    assert.equal(cache.byId.has(2), false, 'id 2 is no longer sold');
  });

  test('removing a line needs no new loading state; restoring it reuses the cached data', () => {
    let cache = mergeLookup(emptyLookup(), [1, 2], [item(1, 100, 5), item(2, 50, 5)]);
    assert.equal(lookupPending(cache, [line(1, 1)]), false);
    cache = mergeLookup(cache, [1], [item(1, 120, 5)]);
    assert.equal(lookupPending(cache, [line(1, 1), line(2, 1)]), false);
    assert.equal(cache.byId.get(1).price, 120, 'fresh data replaces the old');
    assert.equal(cache.byId.get(2).price, 50);
  });

  test('an item that disappears is dropped on the next lookup', () => {
    let cache = mergeLookup(emptyLookup(), [1, 2], [item(1, 100, 5), item(2, 50, 5)]);
    cache = mergeLookup(cache, [1, 2], [item(1, 100, 5)]);
    assert.equal(cache.byId.has(2), false);
  });

  test('a failed lookup is not pending and is flagged; the next success clears it', () => {
    let cache = failLookup(emptyLookup(), [1]);
    assert.equal(lookupPending(cache, [line(1, 1)]), false);
    assert.equal(cache.failed, true);
    cache = mergeLookup(cache, [1], [item(1, 100, 5)]);
    assert.equal(cache.failed, false);
  });
});

describe('remove and Undo (drawer)', () => {
  test('undo puts the line back at its old place with its old quantity; badge and subtotal follow', () => {
    const items = byId(item(1, 2400, 5), item(2, 650, 10), item(3, 100, 10));
    const lines = [line(1, 2), line(2, 1), line(3, 1)];
    const after = removeLine(lines, 2);
    assert.equal(cartCount(after), 3);
    assert.equal(buildCartRows(after, items, false).subtotal, 4900);
    const undone = restoreLine(after, line(2, 1), 1, 10);
    assert.deepEqual(undone, lines);
    assert.equal(cartCount(undone), 4);
    assert.equal(buildCartRows(undone, items, false).subtotal, 5550);
  });

  test('restored quantity is capped at the current stock', () => {
    const undone = restoreLine([], line(26, 5, 2400), 0, 3);
    assert.deepEqual(undone, [line(26, 3, 2400)]);
  });

  test('out of stock now: the old quantity comes back (and the line shows as unavailable)', () => {
    assert.deepEqual(restoreLine([], line(26, 2), 0, 0), [line(26, 2)]);
  });

  test('re-added meanwhile: quantities add up within the cap', () => {
    assert.deepEqual(restoreLine([line(26, 1)], line(26, 3), 0, 5), [line(26, 4)]);
    assert.deepEqual(restoreLine([line(26, 4)], line(26, 3), 0, 5), [line(26, 5)]);
  });

  test('an old index past the end appends; a full cart refuses', () => {
    assert.deepEqual(restoreLine([line(1, 1)], line(2, 1), 9, 5), [line(1, 1), line(2, 1)]);
    const full = Array.from({ length: MAX_CART_LINES }, (_, i) => line(i + 1, 1));
    assert.equal(restoreLine(full, line(999, 1), 0, 5), null);
  });

  test('remove again after undo, then clear: badge back to 0', () => {
    let lines = restoreLine(removeLine([line(1, 2)], 1), line(1, 2), 0, 5);
    lines = removeLine(lines, 1);
    assert.equal(cartCount(lines), 0);
  });
});
