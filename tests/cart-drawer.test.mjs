// Unit tests for the cart drawer helpers (Task 52, 3.3): when the header icon opens the
// drawer, the focus trap and the item count label. Run: npm test

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isCartFlowPath, itemCountLabel, shouldOpenCartDrawer, trapFocusIndex } from '../src/lib/cart/drawer.ts';

const click = (extra = {}) => ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...extra });

describe('header cart icon: drawer or link', () => {
  test('plain left click on shop pages opens the drawer', () => {
    for (const path of ['/', '/parts', '/parts/11', '/bikes', '/services', '/account/orders', '/search']) {
      assert.equal(shouldOpenCartDrawer(path, click()), true, path);
    }
  });

  test('on /cart, /checkout and the payment result pages the icon just navigates', () => {
    for (const path of ['/cart', '/checkout', '/checkout/success', '/checkout/cancelled']) {
      assert.equal(isCartFlowPath(path), true, path);
      assert.equal(shouldOpenCartDrawer(path, click()), false, path);
    }
    assert.equal(isCartFlowPath('/cartoons'), false);
    assert.equal(isCartFlowPath('/checkouts'), false);
    assert.equal(isCartFlowPath(null), false);
  });

  test('middle click and modifier clicks keep the normal link (new tab, new window)', () => {
    assert.equal(shouldOpenCartDrawer('/parts', click({ button: 1 })), false);
    assert.equal(shouldOpenCartDrawer('/parts', click({ ctrlKey: true })), false);
    assert.equal(shouldOpenCartDrawer('/parts', click({ metaKey: true })), false);
    assert.equal(shouldOpenCartDrawer('/parts', click({ shiftKey: true })), false);
    assert.equal(shouldOpenCartDrawer('/parts', click({ altKey: true })), false);
    assert.equal(shouldOpenCartDrawer('/parts', click({ defaultPrevented: true })), false);
  });
});

describe('focus trap', () => {
  test('Tab on the last element wraps to the first; Shift+Tab on the first wraps to the last', () => {
    assert.equal(trapFocusIndex(4, 5, false), 0);
    assert.equal(trapFocusIndex(0, 5, true), 4);
  });

  test('inside the list the browser moves focus normally', () => {
    assert.equal(trapFocusIndex(1, 5, false), null);
    assert.equal(trapFocusIndex(3, 5, true), null);
  });

  test('focus outside the drawer is pulled back in', () => {
    assert.equal(trapFocusIndex(-1, 5, false), 0);
    assert.equal(trapFocusIndex(-1, 5, true), 4);
  });

  test('a single element keeps focus; nothing focusable means no trap', () => {
    assert.equal(trapFocusIndex(0, 1, false), 0);
    assert.equal(trapFocusIndex(0, 1, true), 0);
    assert.equal(trapFocusIndex(-1, 0, false), null);
  });
});

describe('item count label', () => {
  test('singular and plural', () => {
    assert.equal(itemCountLabel(0), '0 items');
    assert.equal(itemCountLabel(1), '1 item');
    assert.equal(itemCountLabel(4), '4 items');
  });
});
