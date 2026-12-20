// Task 60 part A: the toast stack sits at the bottom right from sm, moves left of the open
// cart drawer, keeps its live region and timings, and respects safe-area insets. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { MAX_TOASTS, TOAST_DURATION_MS, TOAST_WITH_ACTION_DURATION_MS } from '../src/lib/ui/toast-queue.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const toast = read('src/components/ui/Toast.tsx');
const css = read('src/app/globals.css');
const drawer = read('src/components/cart/CartDrawer.tsx');
const regionClass = toast.match(/id=\{TOAST_REGION_ID\}[\s\S]*?className="([^"]+)"/)?.[1] ?? '';

describe('toast region position', () => {
  test('bottom right from sm, never on the left', () => {
    assert.ok(regionClass, 'region class found');
    assert.match(regionClass, /\bsm:right-\[max\(1rem,env\(safe-area-inset-right\)\)\]/);
    assert.match(regionClass, /\bsm:left-auto\b/);
    assert.match(regionClass, /\bsm:bottom-\[max\(1rem,env\(safe-area-inset-bottom\)\)\]/);
    assert.match(regionClass, /\bsm:w-80\b/);
    assert.doesNotMatch(regionClass, /\bsm:left-4\b/);
  });

  test('phones: full width above the bottom edge with safe-area insets', () => {
    for (const side of ['bottom', 'left', 'right']) {
      assert.match(regionClass, new RegExp(`(^| )${side}-\\[max\\(0\\.75rem,env\\(safe-area-inset-${side}\\)\\)\\]`));
    }
  });

  test('keeps the live region and stays above the drawer', () => {
    assert.match(toast, /role="status"\s+aria-live="polite"/);
    assert.match(regionClass, /\bz-\[60\]/);
    assert.match(regionClass, /\btoast-region\b/);
    assert.match(regionClass, /\bpointer-events-none\b/);
  });

  test('timings and limit are unchanged', () => {
    assert.equal(TOAST_DURATION_MS, 4000);
    assert.equal(TOAST_WITH_ACTION_DURATION_MS, 5000);
    assert.equal(MAX_TOASTS, 3);
  });
});

describe('toast region and the cart drawer', () => {
  test('the drawer marks html while open and uses the shared width', () => {
    assert.match(drawer, /html\.dataset\.cartDrawer = 'open';/);
    assert.match(drawer, /delete html\.dataset\.cartDrawer;/);
    assert.match(drawer, /min-\[480px\]:w-\(--cart-drawer-width\)/);
    assert.match(css, /--cart-drawer-width: 420px;/);
  });

  test('the stack moves just left of the open drawer when both fit', () => {
    assert.match(
      css,
      /@media \(min-width: 50rem\) \{\s*html\[data-cart-drawer='open'\] \.toast-region \{\s*right: calc\(var\(--cart-drawer-width\) \+ 1rem\);/,
    );
  });

  test('toasts slide in from the right from sm, fade only with reduced motion', () => {
    assert.match(css, /@keyframes toast-in-right \{\s*from \{\s*opacity: 0;\s*transform: translateX\(1rem\);/);
    assert.match(css, /@media \(min-width: 40rem\) \{\s*\.toast-enter \{\s*animation-name: toast-in-right;/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.toast-enter \{\s*animation: toast-fade-in 150ms linear;\s*\}\s*\.toast-region \{\s*transition: none;/);
  });
});
