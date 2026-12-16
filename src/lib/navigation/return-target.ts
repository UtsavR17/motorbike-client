// Where to send the customer after a successful "Add to cart" on a product page.
// Pure functions (no window access) so every case is unit tested; the browser glue lives in
// src/components/navigation/.
//
// Rules: go back through history only when the page before this product (skipping option or
// brand changes on the same product) is an internal browsing page (isReturnTarget: home, /parts
// listings, search results, the motorcycles list, a motorcycle page, services) in the same
// document, so the exact filters, sort, page and scroll come back. Otherwise reopen the
// remembered browsing page URL, and as a last resort the product's brand catalogue
// (/parts?brand=<id>) at the top. Cart, checkout, sign-in, account, another product page and
// anything else are never return targets. Nothing taken from storage or history is used unless
// it is an internal path.

/** sessionStorage key of the navigation record kept by NavigationTracker. */
export const NAV_RECORD_KEY = 'motohub-nav';
/** sessionStorage key of the saved scroll positions of browsing pages (return targets). */
export const LISTING_SCROLL_KEY = 'motohub-listing-scroll';
/** sessionStorage key of the browsing page URL whose scroll position should be restored next. */
export const SCROLL_RESTORE_KEY = 'motohub-scroll-restore';
/** Most scroll positions kept (oldest dropped first). */
export const MAX_SAVED_SCROLLS = 20;

const BASE = 'http://internal.invalid';
const MAX_PATH_LENGTH = 2000;

/**
 * The value as an internal "/path?query" string, or null when it is not a plain internal path
 * (absolute or protocol-relative URL, backslashes, control characters, javascript: and so on).
 * The hash is dropped.
 */
export function internalPath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_LENGTH) return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const url = new URL(value, BASE);
    if (url.origin !== BASE) return null;
    return url.pathname + url.search;
  } catch {
    return null;
  }
}

function pathnameOf(path: string): string {
  const q = path.indexOf('?');
  return q === -1 ? path : path.slice(0, q);
}

/** Browsing pages (any query) the customer may be sent back to after Add to cart. */
const RETURN_PATHS = new Set(['/', '/parts', '/search', '/bikes', '/services']);

/**
 * True for an internal storefront browsing page: home, the /parts catalogue, search results,
 * the motorcycles list, a motorcycle page (/bikes/<id>) or services, with any query. False for
 * everything else: product pages, cart, checkout, sign-in and account pages, API routes,
 * unknown paths, and anything that is not a plain internal path.
 */
export function isReturnTarget(value: unknown): boolean {
  const path = internalPath(value);
  if (!path) return false;
  let pathname = pathnameOf(path);
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
  return RETURN_PATHS.has(pathname) || /^\/bikes\/\d{1,10}$/.test(pathname);
}

/** "/parts/11" for any URL of that product page (any brand or option), otherwise null. */
export function productPathname(value: unknown): string | null {
  const path = internalPath(value);
  if (!path) return null;
  const match = /^\/parts\/(\d{1,10})\/?$/.exec(pathnameOf(path));
  return match ? `/parts/${match[1]}` : null;
}

/** The product's brand catalogue, or the whole catalogue when the brand id is not valid. */
export function fallbackCatalogue(brandId: number | null | undefined): string {
  return typeof brandId === 'number' && Number.isInteger(brandId) && brandId > 0 && brandId <= 2_147_483_647
    ? `/parts?brand=${brandId}`
    : '/parts';
}

/* ------------------------------ Navigation record ----------------------------- */

/**
 * What NavigationTracker remembers for this tab (sessionStorage).
 * - current: the page shown now.
 * - previous: the page shown just before, when the move happened inside this document.
 * - listing: the browsing page URL (isReturnTarget) the visit to the current product started
 *   from, kept while the customer changes brand or option on the same product.
 * - doc: id of the document that recorded previous; history.back() is only trusted for it.
 */
export interface NavRecord {
  current: string;
  previous: string | null;
  listing: string | null;
  doc: string | null;
}

export function parseNavRecord(raw: string | null | undefined): NavRecord | null {
  if (!raw || raw.length > 10_000) return null;
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    const current = internalPath(data?.current);
    if (!current) return null;
    return {
      current,
      previous: internalPath(data.previous),
      listing: isReturnTarget(data.listing) ? internalPath(data.listing) : null,
      doc: typeof data.doc === 'string' && data.doc.length <= 64 ? data.doc : null,
    };
  } catch {
    return null;
  }
}

function sameProduct(a: string | null, b: string): boolean {
  const pa = productPathname(a);
  return pa !== null && pa === productPathname(b);
}

/**
 * First record of a freshly loaded document. A reload or a back/forward load of the same page
 * keeps the stored record (the listing is still known). Anything else (direct visit, new tab,
 * external link) starts with no previous page, so history is never trusted for it.
 */
export function recordOnLoad(stored: NavRecord | null, url: string, loadType: string | null): NavRecord {
  const current = internalPath(url) ?? '/';
  if (stored && stored.current === current && (loadType === 'reload' || loadType === 'back_forward')) {
    // A new document: the old history entries belong to another document now.
    return { ...stored, previous: null, doc: null };
  }
  return { current, previous: null, listing: null, doc: null };
}

/**
 * Record after a client-side navigation inside this document. `pop` is true for browser
 * back/forward, where the page before is not necessarily the previous history entry.
 */
export function recordOnClientNavigation(
  stored: NavRecord | null,
  url: string,
  doc: string,
  pop: boolean,
): NavRecord {
  const current = internalPath(url) ?? '/';
  if (!stored) return { current, previous: null, listing: null, doc: null };
  if (stored.current === current) return stored;
  const from = stored.current;
  const listing = isReturnTarget(from) ? from : sameProduct(from, current) ? stored.listing : null;
  return { current, previous: pop ? null : from, listing, doc: pop ? null : doc };
}

/* ----------------------------------- Decision ---------------------------------- */

/** A same-origin history entry (Navigation API); path is null when it is unusable. */
export interface HistoryEntryInfo {
  path: string | null;
  sameDocument: boolean;
}

export type ReturnPlan =
  | { kind: 'back'; steps: number; target: string }
  | { kind: 'push'; href: string; restoreScroll: boolean };

export interface ReturnInput {
  /** The product page URL now (path and query). */
  current: string;
  /** Brand of the product, for the fallback catalogue. */
  brandId: number | null;
  record: NavRecord | null;
  /** Id of the running document (compared with record.doc). */
  doc: string;
  /**
   * Same-origin history entries up to and including the current one, oldest first, from the
   * Navigation API; undefined when the browser does not support it.
   */
  entries?: HistoryEntryInfo[];
  /** window.history.length. */
  historyLength: number;
}

export function planReturn(input: ReturnInput): ReturnPlan {
  const fallback: ReturnPlan = { kind: 'push', href: fallbackCatalogue(input.brandId), restoreScroll: false };
  const current = internalPath(input.current);
  if (!current) return fallback;
  const record = input.record && input.record.current === current ? input.record : null;

  if (input.entries) {
    // Exact: walk back over this product's own entries (brand or option changes).
    const entries = input.entries;
    const last = entries.length - 1;
    if (last >= 1 && internalPath(entries[last].path) === current) {
      const product = productPathname(current);
      let i = last - 1;
      while (i >= 0 && entries[i].sameDocument && product && productPathname(entries[i].path) === product) i--;
      if (i >= 0 && entries[i].sameDocument && isReturnTarget(entries[i].path)) {
        return { kind: 'back', steps: last - i, target: internalPath(entries[i].path) as string };
      }
    }
  } else if (
    record &&
    record.doc === input.doc &&
    input.historyLength > 1 &&
    record.previous &&
    isReturnTarget(record.previous)
  ) {
    // No Navigation API: trust the tracker only for a move it saw in this document.
    return { kind: 'back', steps: 1, target: record.previous };
  }

  if (record?.listing && isReturnTarget(record.listing)) {
    return { kind: 'push', href: record.listing, restoreScroll: true };
  }
  return fallback;
}

/* --------------------------------- Scroll memory -------------------------------- */

export type ScrollMap = Record<string, number>;

export function parseScrollMap(raw: string | null | undefined): ScrollMap {
  if (!raw || raw.length > 20_000) return {};
  try {
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const out: ScrollMap = {};
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (isReturnTarget(key) && typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        out[internalPath(key) as string] = Math.round(value);
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Saves the scroll position of a browsing page URL (most recent last, at most MAX_SAVED_SCROLLS). */
export function saveScroll(map: ScrollMap, url: string, y: number): ScrollMap {
  const key = internalPath(url);
  if (!key || !isReturnTarget(key) || !Number.isFinite(y) || y < 0) return map;
  const entries = Object.entries(map).filter(([k]) => k !== key);
  entries.push([key, Math.round(y)]);
  return Object.fromEntries(entries.slice(-MAX_SAVED_SCROLLS));
}

export function forgetScroll(map: ScrollMap, url: string): ScrollMap {
  const key = internalPath(url);
  if (!key || !(key in map)) return map;
  const copy = { ...map };
  delete copy[key];
  return copy;
}
