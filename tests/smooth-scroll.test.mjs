// Task 60 part B: CSS-only smooth scrolling for users without a reduced-motion preference,
// the Next.js 16 data-scroll-behavior attribute, a scroll padding for the sticky header and an
// instant (never animated) restore of a saved scroll position. Run: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('src/app/globals.css');
const layout = read('src/app/layout.tsx');
const header = read('src/components/layout/SiteHeader.tsx');
const nav = read('src/components/navigation/nav-session.ts');

describe('smooth scrolling', () => {
  test('only inside prefers-reduced-motion: no-preference', () => {
    assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*html \{\s*scroll-behavior: smooth;\s*\}\s*\}/);
    const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{\s*html \{\s*scroll-behavior: smooth;\s*\}\s*\}/, '');
    assert.doesNotMatch(outside, /scroll-behavior:\s*smooth/);
  });

  test('the html element carries data-scroll-behavior="smooth" for Next.js route changes', () => {
    assert.match(layout, /<html[^>]*\sdata-scroll-behavior="smooth"/);
  });

  test('scroll-padding-top equals the sticky header height (bar, plus the nav row from lg)', () => {
    assert.match(header, /<header className="[^"]*\bsticky top-0\b/);
    assert.match(header, /container-page relative flex h-16 /);
    assert.match(header, /<nav aria-label="Main" className="hidden border-t [^"]*\blg:block"/);
    assert.match(read('src/components/layout/NavLinks.tsx'), /inline-flex h-11 /);
    assert.match(css, /html \{\s*scroll-padding-top: 4rem;\s*\}/);
    assert.match(css, /@media \(min-width: 64rem\) \{\s*html \{\s*scroll-padding-top: calc\(6\.75rem \+ 1px\);\s*\}\s*\}/);
  });

  test('a saved scroll position is restored instantly', () => {
    assert.match(nav, /window\.scrollTo\(\{ left: 0, top: Math\.min\(y, Math\.max\(0, max\)\), behavior: 'instant' \}\)/);
    assert.doesNotMatch(nav, /window\.scrollTo\(0,/);
  });
});
