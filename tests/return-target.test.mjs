// Unit tests for the return-after-add decision (Task 52, 3.1): which catalogue the customer
// goes back to, and when history may be used. Run: npm test

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addedMessage } from '../src/lib/cart/messages.ts';
import {
  MAX_SAVED_SCROLLS,
  fallbackCatalogue,
  forgetScroll,
  internalPath,
  isPartsListing,
  parseNavRecord,
  parseScrollMap,
  planReturn,
  productPathname,
  recordOnClientNavigation,
  recordOnLoad,
  saveScroll,
} from '../src/lib/navigation/return-target.ts';

const DOC = 'doc-1';
const PRODUCT = '/parts/11?brand=1';
const entry = (path, sameDocument = true) => ({ path, sameDocument });

/** History entries ending with the product page. */
const entries = (...paths) => [...paths, PRODUCT].map((p) => entry(p));

function plan(overrides = {}) {
  return planReturn({ current: PRODUCT, brandId: 1, record: null, doc: DOC, historyLength: 2, ...overrides });
}

describe('internalPath: only plain internal paths', () => {
  test('keeps path and query, drops the hash', () => {
    assert.equal(internalPath('/parts?brand=1&sort=price_asc'), '/parts?brand=1&sort=price_asc');
    assert.equal(internalPath('/parts?q=chain#top'), '/parts?q=chain');
  });

  for (const bad of [
    'https://evil.example/parts',
    '//evil.example/parts',
    '/\\evil.example/parts',
    '\\\\evil.example',
    'javascript:alert(1)',
    'parts?brand=1',
    '',
    '/parts\u0000',
    '/parts\n?brand=1',
    `/${'a'.repeat(2100)}`,
    null,
    undefined,
    42,
    { href: '/parts' },
  ]) {
    test(`rejects ${JSON.stringify(bad)?.slice(0, 40)}`, () => assert.equal(internalPath(bad), null));
  }
});

describe('listing and product detection', () => {
  test('catalogue with any query shape is a listing', () => {
    for (const url of [
      '/parts',
      '/parts/',
      '/parts?brand=1',
      '/parts?brand=1&category=14&stock=1&min=100&max=5000&sort=price_desc&page=2&q=chain+kit',
      '/parts?model=3&year=2020',
      '/parts?q=%F0%9F%8F%8D',
    ]) {
      assert.equal(isPartsListing(url), true, url);
    }
  });

  test('product, motorcycle, cart, search and off-site pages are not listings', () => {
    for (const url of ['/parts/11', '/parts/11?brand=1', '/bikes', '/bikes/4', '/cart', '/search?q=chain', '/', '/partsx', 'https://evil.example/parts']) {
      assert.equal(isPartsListing(url), false, url);
    }
  });

  test('productPathname ignores brand and option', () => {
    assert.equal(productPathname('/parts/11?brand=1&variant=26'), '/parts/11');
    assert.equal(productPathname('/parts/11/'), '/parts/11');
    assert.equal(productPathname('/parts?brand=1'), null);
    assert.equal(productPathname('/bikes/11'), null);
  });

  test('fallback is the brand catalogue, or /parts for an invalid brand', () => {
    assert.equal(fallbackCatalogue(1), '/parts?brand=1');
    assert.equal(fallbackCatalogue(null), '/parts');
    assert.equal(fallbackCatalogue(0), '/parts');
    assert.equal(fallbackCatalogue(-3), '/parts');
    assert.equal(fallbackCatalogue(1.5), '/parts');
    assert.equal(fallbackCatalogue(Number.NaN), '/parts');
    assert.equal(fallbackCatalogue(3_000_000_000), '/parts');
  });
});

describe('planReturn with the Navigation API (exact history)', () => {
  for (const listing of [
    '/parts?brand=1',
    '/parts?brand=1&sort=price_asc',
    '/parts?q=chain&page=2',
    '/parts?brand=1&min=1000&max=5000&stock=1',
    '/parts',
  ]) {
    test(`internal catalogue ${listing}: go back one step`, () => {
      assert.deepEqual(plan({ entries: entries('/', listing) }), { kind: 'back', steps: 1, target: listing });
    });
  }

  test('option and brand changes on the same product are skipped over', () => {
    const result = plan({
      entries: [
        entry('/parts?brand=1&page=2'),
        entry('/parts/11?brand=1'),
        entry('/parts/11?brand=1&variant=27'),
        entry('/parts/11?brand=2'),
        entry(PRODUCT),
      ],
    });
    assert.deepEqual(result, { kind: 'back', steps: 4, target: '/parts?brand=1&page=2' });
  });

  test('direct visit or new tab (Ctrl+click): no earlier entry, brand fallback', () => {
    assert.deepEqual(plan({ entries: [entry(PRODUCT)] }), { kind: 'push', href: '/parts?brand=1', restoreScroll: false });
  });

  test('new tab whose copied tracker says "catalogue" still falls back (history wins)', () => {
    const record = { current: PRODUCT, previous: '/parts?brand=1', listing: '/parts?brand=1', doc: DOC };
    assert.deepEqual(plan({ entries: [entry(PRODUCT)], record, historyLength: 1 }), {
      kind: 'push',
      href: '/parts?brand=1',
      restoreScroll: true,
    });
  });

  test('external referrer: the off-site entry is not listed, brand fallback', () => {
    assert.equal(plan({ entries: [entry(null, false), entry(PRODUCT)] }).kind, 'push');
    assert.equal(plan({ entries: [entry(null, false), entry(PRODUCT)] }).href, '/parts?brand=1');
  });

  test('previous page is a motorcycle page, another product, the cart or search: fallback', () => {
    for (const prev of ['/bikes/4', '/bikes?brand=1', '/parts/12?brand=1', '/cart', '/search?q=chain', '/']) {
      assert.deepEqual(plan({ entries: entries('/parts?brand=1', prev) }), {
        kind: 'push',
        href: '/parts?brand=1',
        restoreScroll: false,
      }, prev);
    }
  });

  test('listing loaded in another document (before a reload) is not used for back()', () => {
    const result = plan({ entries: [entry('/parts?brand=1', false), entry(PRODUCT)] });
    assert.equal(result.kind, 'push');
  });

  test('current page missing from the entries: no back()', () => {
    assert.equal(plan({ entries: [entry('/parts?brand=1'), entry('/parts/12?brand=1')] }).kind, 'push');
  });

  test('malformed or off-site entry paths are never targets', () => {
    for (const bad of ['//evil.example/parts', 'https://evil.example/parts', 'javascript:alert(1)']) {
      assert.equal(plan({ entries: entries(bad) }).kind, 'push', bad);
    }
  });
});

describe('planReturn without the Navigation API (tracker + history.length)', () => {
  const record = (previous, extra = {}) => ({ current: PRODUCT, previous, listing: null, doc: DOC, ...extra });

  test('tracked catalogue in this document with history: back one step', () => {
    assert.deepEqual(plan({ record: record('/parts?brand=1&sort=price_asc') }), {
      kind: 'back',
      steps: 1,
      target: '/parts?brand=1&sort=price_asc',
    });
  });

  test('new tab: tracker says catalogue but history.length is 1: fallback', () => {
    assert.equal(plan({ record: record('/parts?brand=1'), historyLength: 1 }).kind, 'push');
  });

  test('record from another document (reload) or for another page is not trusted', () => {
    assert.equal(plan({ record: record('/parts?brand=1', { doc: 'other' }) }).kind, 'push');
    assert.equal(plan({ record: record('/parts?brand=1', { current: '/parts/12?brand=1' }) }).kind, 'push');
  });

  test('previous page is not a listing: remembered listing, else brand fallback', () => {
    assert.deepEqual(plan({ record: record('/parts/11?brand=1&variant=27', { listing: '/parts?q=chain&page=2' }) }), {
      kind: 'push',
      href: '/parts?q=chain&page=2',
      restoreScroll: true,
    });
    assert.deepEqual(plan({ record: record('/bikes/4') }), { kind: 'push', href: '/parts?brand=1', restoreScroll: false });
  });

  test('no record at all, or a broken current URL: brand fallback', () => {
    assert.deepEqual(plan(), { kind: 'push', href: '/parts?brand=1', restoreScroll: false });
    assert.deepEqual(plan({ current: '//evil.example', brandId: null }), { kind: 'push', href: '/parts', restoreScroll: false });
  });
});

describe('navigation record (NavigationTracker)', () => {
  test('fresh load: nothing known about the page before', () => {
    assert.deepEqual(recordOnLoad(null, PRODUCT, 'navigate'), { current: PRODUCT, previous: null, listing: null, doc: null });
  });

  test('reload keeps the remembered listing but does not trust history any more', () => {
    const stored = { current: PRODUCT, previous: '/parts?brand=1', listing: '/parts?brand=1', doc: DOC };
    assert.deepEqual(recordOnLoad(stored, PRODUCT, 'reload'), { ...stored, previous: null, doc: null });
  });

  test('new tab with a copied record, or a later direct visit, starts over', () => {
    const stored = { current: '/parts?brand=1', previous: null, listing: null, doc: DOC };
    assert.deepEqual(recordOnLoad(stored, PRODUCT, 'navigate').listing, null);
    const same = { current: PRODUCT, previous: '/parts?brand=1', listing: '/parts?brand=1', doc: DOC };
    assert.deepEqual(recordOnLoad(same, PRODUCT, 'navigate').listing, null);
  });

  test('client navigation from a listing records it; the same URL does not overwrite itself', () => {
    const atListing = recordOnLoad(null, '/parts?brand=1&page=2', 'navigate');
    const atProduct = recordOnClientNavigation(atListing, PRODUCT, DOC, false);
    assert.deepEqual(atProduct, { current: PRODUCT, previous: '/parts?brand=1&page=2', listing: '/parts?brand=1&page=2', doc: DOC });
    assert.equal(recordOnClientNavigation(atProduct, PRODUCT, DOC, false), atProduct);
  });

  test('changing option keeps the listing; another product forgets it', () => {
    const atProduct = { current: PRODUCT, previous: '/parts?brand=1', listing: '/parts?brand=1', doc: DOC };
    const option = recordOnClientNavigation(atProduct, '/parts/11?brand=1&variant=27', DOC, false);
    assert.equal(option.listing, '/parts?brand=1');
    assert.equal(option.previous, PRODUCT);
    assert.equal(recordOnClientNavigation(option, '/parts/12?brand=1', DOC, false).listing, null);
    assert.equal(recordOnClientNavigation(option, '/bikes/4', DOC, false).listing, null);
  });

  test('browser back/forward does not claim the previous history entry', () => {
    const atListing = { current: '/parts?brand=1', previous: null, listing: null, doc: DOC };
    const popped = recordOnClientNavigation(atListing, PRODUCT, DOC, true);
    assert.equal(popped.previous, null);
    assert.equal(popped.doc, null);
    assert.equal(popped.listing, '/parts?brand=1');
  });

  test('parseNavRecord rejects tampered data', () => {
    assert.equal(parseNavRecord('not json'), null);
    assert.equal(parseNavRecord(JSON.stringify({ current: 'https://evil.example' })), null);
    assert.deepEqual(parseNavRecord(JSON.stringify({ current: PRODUCT, previous: '//evil', listing: '/cart', doc: 5 })), {
      current: PRODUCT,
      previous: null,
      listing: null,
      doc: null,
    });
  });
});

describe('listing scroll memory', () => {
  test('saves per listing URL, ignores non-listings and bad values', () => {
    let map = saveScroll({}, '/parts?brand=1', 700.4);
    assert.deepEqual(map, { '/parts?brand=1': 700 });
    assert.equal(saveScroll(map, '/parts/11', 50), map);
    assert.equal(saveScroll(map, '/parts?brand=2', -1), map);
    map = saveScroll(map, '/parts?brand=1', 120);
    assert.deepEqual(map, { '/parts?brand=1': 120 });
    assert.deepEqual(forgetScroll(map, '/parts?brand=1'), {});
  });

  test('keeps only the newest MAX_SAVED_SCROLLS', () => {
    let map = {};
    for (let i = 1; i <= MAX_SAVED_SCROLLS + 5; i++) map = saveScroll(map, `/parts?page=${i}`, i);
    assert.equal(Object.keys(map).length, MAX_SAVED_SCROLLS);
    assert.equal(map['/parts?page=1'], undefined);
    assert.equal(map[`/parts?page=${MAX_SAVED_SCROLLS + 5}`], MAX_SAVED_SCROLLS + 5);
  });

  test('parseScrollMap drops tampered entries', () => {
    assert.deepEqual(parseScrollMap(JSON.stringify({ '/parts?brand=1': 10, '//evil': 5, '/cart': 3, '/parts?x=1': 'a' })), {
      '/parts?brand=1': 10,
    });
    assert.deepEqual(parseScrollMap('[1,2]'), {});
    assert.deepEqual(parseScrollMap('{'), {});
  });
});

describe('add-to-cart toast text', () => {
  test('one item: full sentence; more: quantity first', () => {
    assert.equal(addedMessage(1, 'Chain and Sprocket Kit'), 'Chain and Sprocket Kit has been added to your cart.');
    assert.equal(addedMessage(2, 'Chain and Sprocket Kit'), '2 x Chain and Sprocket Kit added to your cart.');
  });
});
