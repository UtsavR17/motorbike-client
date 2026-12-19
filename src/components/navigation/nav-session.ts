// Browser glue for the return-after-add navigation (see src/lib/navigation/return-target.ts).
// Client only: every function touches window or sessionStorage and fails quietly when storage
// is blocked (the customer then simply gets the fallback catalogue).

import {
  LISTING_SCROLL_KEY,
  NAV_RECORD_KEY,
  SCROLL_RESTORE_KEY,
  forgetScroll,
  internalPath,
  isReturnTarget,
  parseNavRecord,
  parseScrollMap,
  saveScroll,
  type HistoryEntryInfo,
  type NavRecord,
} from '@/lib/navigation/return-target';

/** Id of this document (a reload or a new tab gets a new one). */
export const DOC_ID = Math.random().toString(36).slice(2, 12);

function session(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function read(key: string): string | null {
  try {
    return session()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    const store = session();
    if (!store) return;
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
  } catch {
    // Storage full or blocked: the fallback catalogue still works.
  }
}

export function currentPath(): string {
  return window.location.pathname + window.location.search;
}

export function readNavRecord(): NavRecord | null {
  return parseNavRecord(read(NAV_RECORD_KEY));
}

export function writeNavRecord(record: NavRecord): void {
  write(NAV_RECORD_KEY, JSON.stringify(record));
}

/** How this document was loaded: navigate, reload, back_forward, or null when unknown. */
export function loadType(): string | null {
  try {
    const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return entry?.type ?? null;
  } catch {
    return null;
  }
}

interface NavigationEntryLike {
  url: string | null;
  sameDocument: boolean;
  index: number;
}

interface NavigationLike {
  entries(): NavigationEntryLike[];
  currentEntry: NavigationEntryLike | null;
}

function sameOriginPath(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.origin === window.location.origin ? internalPath(parsed.pathname + parsed.search) : null;
  } catch {
    return null;
  }
}

/**
 * Same-origin history entries up to the current one (Navigation API), or undefined when the
 * browser does not support it. A tab opened with Ctrl+click has only one entry here.
 */
export function historyEntries(): HistoryEntryInfo[] | undefined {
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  if (!nav || typeof nav.entries !== 'function' || !nav.currentEntry) return undefined;
  try {
    const index = nav.currentEntry.index;
    if (index < 0) return undefined;
    return nav
      .entries()
      .slice(0, index + 1)
      .map((entry, i) => ({ path: sameOriginPath(entry.url), sameDocument: i === index || entry.sameDocument }));
  } catch {
    return undefined;
  }
}

/* ---------------------------------- Scroll ---------------------------------- */

/** Remembers the scroll position of the browsing page shown now (called when leaving it). */
export function saveListingScroll(): void {
  const path = currentPath();
  if (!isReturnTarget(path)) return;
  const map = saveScroll(parseScrollMap(read(LISTING_SCROLL_KEY)), path, window.scrollY);
  write(LISTING_SCROLL_KEY, JSON.stringify(map));
}

export function requestScrollRestore(url: string): void {
  write(SCROLL_RESTORE_KEY, internalPath(url));
}

export function cancelScrollRestore(): void {
  write(SCROLL_RESTORE_KEY, null);
}

const RESTORE_TIMEOUT_MS = 3000;
const RESTORE_POLL_MS = 50;

/**
 * When a return to this browsing page was requested, scrolls back to the saved position (once the
 * page is tall enough), then forgets both. Stops if the customer scrolls first.
 */
export function restoreScrollIfRequested(url: string): void {
  const path = internalPath(url);
  const pending = read(SCROLL_RESTORE_KEY);
  if (!path || pending !== path) return;
  write(SCROLL_RESTORE_KEY, null);
  const map = parseScrollMap(read(LISTING_SCROLL_KEY));
  const y = map[path];
  write(LISTING_SCROLL_KEY, JSON.stringify(forgetScroll(map, path)));
  if (y === undefined) return;

  let cancelled = false;
  const cancel = () => {
    cancelled = true;
  };
  const events = ['wheel', 'touchstart', 'keydown'] as const;
  events.forEach((e) => window.addEventListener(e, cancel, { once: true, passive: true }));
  const started = performance.now();
  const step = () => {
    if (cancelled) return;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if (max >= y || performance.now() - started > RESTORE_TIMEOUT_MS) {
      // "instant": the page uses smooth scrolling, but a restore must not animate from the top.
      if (Math.abs(window.scrollY - y) > 1) {
        window.scrollTo({ left: 0, top: Math.min(y, Math.max(0, max)), behavior: 'instant' });
      }
      events.forEach((e) => window.removeEventListener(e, cancel));
      return;
    }
    window.setTimeout(step, RESTORE_POLL_MS);
  };
  window.setTimeout(step, 0);
}
