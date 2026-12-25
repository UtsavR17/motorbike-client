'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { X } from 'lucide-react';
import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { TOAST_REGION_ID } from '@/components/ui/Toast';
import { itemCountLabel, trapFocusIndex } from '@/lib/cart/drawer';
import { useCart } from './CartProvider';
import { CartDrawerItems } from './CartDrawerItems';

// The slide-in uses CSS @starting-style (Tailwind starting:), so opening needs no extra state.
type Phase = 'closed' | 'open' | 'closing';

interface CartDrawerApi {
  /** True while the drawer is open or opening (the page behind is inert). */
  isOpen: boolean;
  /** Opens the drawer; focus returns to `trigger` (the header cart icon) when it closes. */
  open(trigger?: HTMLElement | null): void;
  close(): void;
}

const CartDrawerContext = createContext<CartDrawerApi | null>(null);

const SLIDE_MS = 250;
const REDUCED_MOTION_MS = 150;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Drawer state for the whole app (root layout); renders the drawer next to the page. */
export function CartDrawerProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('closed');
  const triggerRef = useRef<HTMLElement | null>(null);

  const open = useCallback((trigger?: HTMLElement | null) => {
    if (trigger) triggerRef.current = trigger;
    setPhase('open');
  }, []);
  const close = useCallback(() => setPhase((p) => (p === 'closed' || p === 'closing' ? p : 'closing')), []);

  // Closing: give focus back to the cart icon at once, unmount after the slide-out.
  useEffect(() => {
    if (phase !== 'closing') return;
    const trigger =
      triggerRef.current && triggerRef.current.isConnected
        ? triggerRef.current
        : document.querySelector<HTMLElement>('[data-cart-trigger]');
    trigger?.focus({ preventScroll: true });
    const t = window.setTimeout(
      () => setPhase((p) => (p === 'closing' ? 'closed' : p)),
      prefersReducedMotion() ? REDUCED_MOTION_MS : SLIDE_MS,
    );
    return () => window.clearTimeout(t);
  }, [phase]);

  const active = phase === 'open';

  // Lets the toast stack (outside this provider) move left of the open drawer (globals.css).
  useEffect(() => {
    if (!active) return;
    const html = document.documentElement;
    html.dataset.cartDrawer = 'open';
    return () => {
      delete html.dataset.cartDrawer;
    };
  }, [active]);

  const api = useMemo<CartDrawerApi>(() => ({ isOpen: active, open, close }), [active, open, close]);

  return (
    <CartDrawerContext.Provider value={api}>
      {children}
      {phase !== 'closed' && <CartDrawerFrame active={active} onClose={close} />}
    </CartDrawerContext.Provider>
  );
}

export function useCartDrawer(): CartDrawerApi {
  const ctx = useContext(CartDrawerContext);
  if (!ctx) throw new Error('useCartDrawer must be used inside CartDrawerProvider');
  return ctx;
}

/**
 * Wraps the page (header, main, footer). While the drawer is open the page is inert: no
 * clicks, no tabbing, hidden from screen readers. display: contents keeps the layout as is.
 */
export function PageShell({ children }: { children: ReactNode }) {
  const { isOpen } = useCartDrawer();
  return (
    <div className="contents" inert={isOpen}>
      {children}
    </div>
  );
}

/** Locks page scroll while active, without a layout jump (the scrollbar width is padded). */
function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const html = document.documentElement;
    const body = document.body;
    const gap = window.innerWidth - html.clientWidth;
    const previous = { overflow: html.style.overflow, paddingRight: body.style.paddingRight };
    html.style.overflow = 'hidden';
    if (gap > 0) body.style.paddingRight = `${gap}px`;
    return () => {
      html.style.overflow = previous.overflow;
      body.style.paddingRight = previous.paddingRight;
    };
  }, [active]);
}

/** Escape closes; Tab and Shift+Tab stay inside the drawer (and an open toast, for Undo). */
function useDrawerKeys(active: boolean, panelRef: RefObject<HTMLDivElement | null>, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const containers = [panelRef.current, document.getElementById(TOAST_REGION_ID)].filter(
        (c): c is HTMLElement => Boolean(c),
      );
      const focusables = containers.flatMap((c) =>
        Array.from(c.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0),
      );
      const index = focusables.indexOf(document.activeElement as HTMLElement);
      const target = trapFocusIndex(index, focusables.length, event.shiftKey);
      if (target !== null) {
        event.preventDefault();
        focusables[target]?.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, panelRef, onClose]);
}

/** Closes the drawer when the URL changes (any link, back/forward, search change). */
function CloseOnRouteChange({ onChange }: { onChange: () => void }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const key = `${pathname}?${search}`;
  const initial = useRef(key);
  useEffect(() => {
    if (key !== initial.current) onChange();
  }, [key, onChange]);
  return null;
}

function CartDrawerFrame({ active, onClose }: { active: boolean; onClose: () => void }) {
  const { count, ready } = useCart();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useScrollLock(active);
  useDrawerKeys(active, panelRef, onClose);

  // Move focus into the drawer when it opens (also when reopened during the slide-out).
  useEffect(() => {
    if (active) closeRef.current?.focus({ preventScroll: true });
  }, [active]);

  const shown = ready ? count : 0;

  return (
    <div className="print-hide fixed inset-0 z-50">
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`absolute inset-0 bg-navy/50 dark:bg-black/60 transition-opacity duration-200 motion-reduce:duration-150 ${
          active ? 'opacity-100 starting:opacity-0' : 'opacity-0'
        }`}
      />
      <div
        ref={panelRef}
        id="cart-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`absolute inset-y-0 right-0 flex w-full flex-col bg-page shadow-2xl transition duration-[250ms] ease-out motion-reduce:transition-opacity motion-reduce:duration-150 min-[480px]:w-(--cart-drawer-width) ${
          active
            ? 'translate-x-0 opacity-100 starting:translate-x-full motion-reduce:starting:translate-x-0 motion-reduce:starting:opacity-0'
            : 'translate-x-full motion-reduce:translate-x-0 motion-reduce:opacity-0'
        }`}
      >
        <div className="flex items-center gap-2 border-b border-line bg-card px-4 py-3">
          <h2 id={titleId} ref={headingRef} tabIndex={-1} className="text-lg font-semibold">
            Your Cart
          </h2>
          <span className="text-sm text-ink-muted">({itemCountLabel(shown)})</span>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close cart"
            onClick={onClose}
            className="ml-auto flex h-10 w-10 items-center justify-center rounded-control text-ink-muted hover:bg-page hover:text-ink"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>
        <CartDrawerItems onClose={onClose} headingRef={headingRef} />
      </div>
      <Suspense fallback={null}>
        <CloseOnRouteChange onChange={onClose} />
      </Suspense>
    </div>
  );
}
