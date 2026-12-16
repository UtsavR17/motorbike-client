'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { recordOnClientNavigation, recordOnLoad } from '@/lib/navigation/return-target';
import {
  DOC_ID,
  currentPath,
  loadType,
  readNavRecord,
  restoreScrollIfRequested,
  saveListingScroll,
  writeNavRecord,
} from './nav-session';

/**
 * Remembers the previous internal page of this tab (sessionStorage), so "Add to cart" can
 * return to the catalogue the customer came from. Render it once, in the root layout, inside
 * <Suspense> (it reads the search params). Renders nothing.
 */
export function NavigationTracker() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const loaded = useRef(false);
  const popped = useRef(false);

  // Browser back/forward: the page before is not necessarily the previous history entry.
  useEffect(() => {
    const onPop = () => {
      popped.current = true;
    };
    window.addEventListener('popstate', onPop, true);
    return () => window.removeEventListener('popstate', onPop, true);
  }, []);

  // Save a browsing page's scroll position when the customer leaves it (link click or form submit;
  // capture phase, before the navigation starts) or the tab.
  useEffect(() => {
    const save = () => saveListingScroll();
    document.addEventListener('click', save, true);
    document.addEventListener('submit', save, true);
    window.addEventListener('pagehide', save);
    return () => {
      document.removeEventListener('click', save, true);
      document.removeEventListener('submit', save, true);
      window.removeEventListener('pagehide', save);
    };
  }, []);

  useEffect(() => {
    // The browser URL is already updated here; read it directly so it matches history entries.
    const url = currentPath();
    if (!loaded.current) {
      // First run in this document (also after a reload): never overwrite the record with itself.
      loaded.current = true;
      writeNavRecord(recordOnLoad(readNavRecord(), url, loadType()));
    } else {
      // React may render a back/forward navigation inside the router's popstate listener, before
      // ours has run; record it once the event has finished.
      window.setTimeout(() => {
        writeNavRecord(recordOnClientNavigation(readNavRecord(), url, DOC_ID, popped.current));
        popped.current = false;
      }, 0);
    }
    restoreScrollIfRequested(url);
  }, [pathname, search]);

  return null;
}
