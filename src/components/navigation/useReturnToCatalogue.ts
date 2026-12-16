'use client';

import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { fallbackCatalogue, planReturn } from '@/lib/navigation/return-target';
import {
  DOC_ID,
  cancelScrollRestore,
  currentPath,
  historyEntries,
  readNavRecord,
  requestScrollRestore,
} from './nav-session';

/** If going back has not changed the URL by then, there was nowhere to go back to. */
const BACK_WATCHDOG_MS = 700;

/**
 * Returns a function that takes the customer back to the browsing page they came from (home,
 * the catalogue, search results, motorcycles or services, with the same query and scroll), or
 * to the product's brand catalogue when that is not known or not safe (see isReturnTarget).
 * Call it only after the item was really added.
 */
export function useReturnToCatalogue() {
  const router = useRouter();

  return useCallback(
    (brandId: number | null) => {
      const current = currentPath();
      const plan = planReturn({
        current,
        brandId,
        record: readNavRecord(),
        doc: DOC_ID,
        entries: historyEntries(),
        historyLength: window.history.length,
      });

      if (plan.kind === 'back') {
        requestScrollRestore(plan.target);
        if (plan.steps === 1) router.back();
        else window.history.go(-plan.steps);
        // A tab without the expected history entry (for example opened with Ctrl+click) stays put.
        window.setTimeout(() => {
          if (currentPath() === current) {
            cancelScrollRestore();
            router.push(fallbackCatalogue(brandId));
          }
        }, BACK_WATCHDOG_MS);
        return;
      }

      if (plan.restoreScroll) requestScrollRestore(plan.href);
      router.push(plan.href, { scroll: !plan.restoreScroll });
    },
    [router],
  );
}
