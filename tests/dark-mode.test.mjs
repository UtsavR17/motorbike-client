// Task 72: dark mode. The colours are CSS variables with a light and a dark value, the saved
// choice is applied before the first paint, and documents and printing stay light. Run: npm test
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, test } from 'node:test';
import vm from 'node:vm';
import { THEME_KEY, THEME_SCRIPT, applySavedTheme, currentTheme, setTheme, subscribeTheme } from '../src/lib/ui/theme.ts';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n');
const css = read('src/app/globals.css');
const layout = read('src/app/layout.tsx');

/** The colour variables of the first block that follows `start`. */
function colours(start) {
  const from = css.indexOf(start);
  assert.notEqual(from, -1, `missing block: ${start}`);
  const block = css.slice(from, css.indexOf('}', from));
  return Object.fromEntries([...block.matchAll(/--color-([a-z-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
}
const light = colours('@theme {');
const darkOnly = colours("html[data-theme='dark'] {");
const dark = { ...light, ...darkOnly };
const doc = { ...dark, ...colours("html[data-theme='dark'] [data-print-document] {") };

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE = '#ffffff';
/** [text, background] pairs the components use. */
const PAIRS = [
  ...['page', 'card', 'field', 'accent-soft'].flatMap((bg) => [['ink', bg], ['ink-muted', bg], ['accent-strong', bg]]),
  ['ink-muted', 'line'], // disabled buttons
  ...['ok', 'warn', 'bad'].flatMap((c) => [[c, `${c}-soft`], [c, 'card'], [c, 'page'], ['ink', `${c}-soft`]]),
  ['on-accent', 'accent'], ['on-accent', 'accent-hover'],
  [WHITE, 'strong'], [WHITE, 'strong-hover'], [WHITE, 'navy'], [WHITE, 'navy-soft'], [WHITE, 'accent-deep'], [WHITE, 'ok-solid'],
  ['accent', 'navy'], ['accent', 'navy-soft'],
];

describe('dark mode: colours', () => {
  for (const [name, set] of [['light', light], ['dark', dark]]) {
    test(`text contrast is at least 4.5 to 1 in the ${name} theme`, () => {
      const at = (c) => (c.startsWith('#') ? c : set[c]);
      const low = PAIRS.map(([t, b]) => [t, b, at(t) && at(b) ? contrast(at(t), at(b)) : 0]).filter(([, , r]) => r < 4.5);
      assert.deepEqual(low, []);
    });
  }

  test('surfaces, text and lines all have their own dark value', () => {
    for (const name of ['ink', 'ink-muted', 'accent-strong', 'accent-soft', 'page', 'card', 'field', 'line', 'strong',
      'strong-hover', 'ok', 'ok-soft', 'warn', 'warn-soft', 'bad', 'bad-soft']) {
      assert.ok(darkOnly[name], name);
      assert.notEqual(darkOnly[name], light[name], name);
    }
    assert.ok(luminance(dark.page) < 0.05 && luminance(dark.card) < 0.05);
  });

  test('light colours are the ones from before', () => {
    assert.deepEqual(
      [light.ink, light['ink-muted'], light.accent, light['accent-strong'], light.page, light.card, light.line],
      ['#1a2332', '#5b6472', '#e67e22', '#b45309', '#f5f6f8', '#ffffff', '#e5e7eb'],
    );
    assert.equal(light.navy, light.ink);
    assert.equal(light.strong, light.ink);
    assert.equal(light['on-accent'], light.ink);
    assert.equal(light.field, light.card);
  });

  test('dark: classes follow the switch of the shop, not the computer', () => {
    assert.ok(css.includes("@custom-variant dark (&:where([data-theme='dark'], [data-theme='dark'] *));"));
  });

  test('native controls follow the theme', () => {
    assert.match(css, /html\[data-theme='dark'\] \{[^}]*color-scheme: dark;/);
    assert.match(css, /html \{[^}]*color-scheme: light;/);
  });
});

describe('dark mode: invoices, receipts and printing stay light', () => {
  test('every colour is light again inside a document', () => {
    assert.deepEqual(doc, light);
    assert.match(css, /html\[data-theme='dark'\] \[data-print-document\] \{[^}]*color-scheme: light;[^}]*color: var\(--color-ink\);/);
    assert.match(read('src/components/orders/OrderDocuments.tsx'), /<article data-print-document /);
  });

  test('the dark values exist on screens only', () => {
    // The block ends at the first closing brace in column 0: both dark rules are inside it.
    const at = css.indexOf('@media screen {\n');
    assert.notEqual(at, -1);
    const end = css.indexOf('\n}', at);
    const inside = css.slice(at, end);
    assert.ok(inside.includes("html[data-theme='dark'] {"));
    assert.ok(inside.includes("html[data-theme='dark'] [data-print-document] {"));
    assert.doesNotMatch(css.slice(0, at) + css.slice(end), /html\[data-theme='dark'\]/);
  });

  test('emails do not use the theme', () => {
    for (const file of readdirSync(new URL('src/lib/email/', root))) {
      assert.doesNotMatch(read(`src/lib/email/${file}`), /data-theme|--color-/, file);
    }
  });
});

describe('dark mode: components', () => {
  const files = readdirSync(new URL('src/', root), { recursive: true })
    .map((f) => `src/${String(f).replaceAll('\\', '/')}`)
    .filter((f) => /\.tsx$/.test(f));

  test('no surface or text colour that works in one theme only', () => {
    const wrong = [];
    for (const file of files) {
      for (const [i, line] of read(file).split('\n').entries()) {
        // The text colour turns light in dark mode, so it is never a surface.
        if (/(?<![\w-])(?:[\w-]+:)*(?:bg|from|via|to)-ink(?:-soft)?(?![\w-])/.test(line)) wrong.push(`${file}:${i + 1} ink surface`);
        if (/(?<![\w-])(?:[\w-]+:)*bg-(?:white|black|ok|warn|bad)(?![\w/-])/.test(line)) wrong.push(`${file}:${i + 1} fixed surface`);
        for (const [cls] of line.matchAll(/(["'`])(?:(?!\1).)*\1/g)) {
          if (/(?<![\w:-])bg-accent(?![\w-])/.test(cls) && /(?<![\w:-])text-ink(?![\w-])/.test(cls)) wrong.push(`${file}:${i + 1} text on orange`);
        }
      }
    }
    assert.deepEqual(wrong, []);
  });

  test('muted text is not dimmed a second time', () => {
    // ink-muted is chosen for contrast; opacity on top of it goes below 4.5 to 1.
    const dimmed = files.filter((f) => /["'`][^"'`]*text-ink-muted[^"'`]*\sopacity-[1-9]/.test(read(f)));
    assert.deepEqual(dimmed, []);
  });

  test('the /partners photo is darker behind its text in dark mode', () => {
    const page = read('src/app/partners/page.tsx');
    assert.match(page, /absolute inset-0 -z-10 bg-navy\/45 [^"]*dark:bg-navy\/75 [^"]*dark:lg:from-navy\/85 dark:lg:via-navy\/75/);
    assert.match(page, /backdrop-blur-md dark:bg-navy\/70/);
    assert.match(page, /bg-navy\/70 [^"]*backdrop-blur-xl dark:bg-navy\/60/);
  });

  test('the /partners photo has a shade behind its text only in light mode', () => {
    const page = read('src/app/partners/page.tsx');
    // The shade belongs to the text block (relative isolate), not to the photo.
    assert.match(page, /<div className="relative isolate text-shadow-lg sm:w-fit">\s*(?:\{\/\*[^*]*\*\/\}\s*)?<div aria-hidden="true" className="absolute -inset-6 -z-10 [^"]*\bbg-navy\/90 blur-lg dark:hidden" \/>/);
    assert.match(page, /w-fit [^"]*bg-navy\/75 [^"]*dark:bg-transparent dark:p-0">\s*<Handshake/);
    assert.match(page, /rounded-card bg-navy\/70 /);
    // The light fade over the photo itself is the one from before.
    assert.match(page, /absolute inset-0 -z-10 bg-navy\/45 lg:bg-transparent lg:bg-linear-to-r lg:from-navy\/70 lg:via-navy\/35 lg:via-35% lg:to-transparent lg:to-55% /);
  });

  test('the orange line on the home photo has a shade on small screens', () => {
    assert.match(read('src/app/page.tsx'), /<div className="relative isolate">\s*<p className="relative w-fit [^"]*text-accent">\s*(?:\{\/\*[^*]*\*\/\}\s*)?<span aria-hidden="true" className="absolute -inset-4 -z-10 [^"]*bg-navy\/75 blur-sm lg:hidden" \/>/);
  });

  test('the switch is in the header at every width', () => {
    assert.match(read('src/components/layout/SiteHeader.tsx'), /<ThemeToggle \/>\s*<CartBadge \/>/);
    const toggle = read('src/components/layout/ThemeToggle.tsx');
    assert.match(toggle, /type="button"/);
    assert.match(toggle, /aria-pressed=\{theme === 'dark'\}/);
    assert.match(toggle, /<span className="sr-only">Dark mode<\/span>/);
    assert.doesNotMatch(toggle.match(/<button[\s\S]*?className="([^"]*)"/)[1], /hidden/);
    // The icon follows the page, not React, so it is right before hydration.
    assert.match(toggle, /<Moon [^>]*dark:hidden/);
    assert.match(toggle, /<Sun [^>]*hidden [^>]*dark:block/);
  });
});

describe('dark mode: the saved choice', () => {
  /** Runs the head script like a browser would. */
  function boot(localStorage) {
    const dataset = {};
    const context = { document: { documentElement: { dataset } } };
    if (typeof localStorage === 'function') Object.defineProperty(context, 'localStorage', { get: localStorage });
    else context.localStorage = localStorage;
    vm.runInNewContext(THEME_SCRIPT, context);
    return dataset.theme;
  }
  const holding = (value) => ({ getItem: (key) => (key === THEME_KEY ? value : null) });

  test('light is the default; only a saved "dark" makes the page dark', () => {
    assert.equal(boot(holding(null)), undefined);
    assert.equal(boot(holding('light')), undefined);
    assert.equal(boot(holding('<b>')), undefined);
    assert.equal(boot(holding('dark')), 'dark');
  });

  test('blocked storage does not break the page', () => {
    assert.equal(boot(() => { throw new Error('SecurityError'); }), undefined);
    assert.equal(boot({ getItem() { throw new Error('denied'); } }), undefined);
    assert.equal(boot(undefined), undefined);
  });

  test('the script runs in the head, before the body is drawn, without a hydration warning', () => {
    assert.match(layout, /<html[^>]*suppressHydrationWarning>\s*<head>\s*<ThemeScript \/>\s*<\/head>\s*<body/);
    const script = read('src/components/layout/ThemeScript.tsx');
    assert.match(script, /typeof window === 'undefined' \? 'text\/javascript' : 'text\/plain'/);
    assert.match(script, /suppressHydrationWarning\s+dangerouslySetInnerHTML=\{\{ __html: THEME_SCRIPT \}\}/);
    assert.doesNotMatch(THEME_SCRIPT, /<\//);
  });

  describe('switching', () => {
    let store;
    beforeEach(() => {
      store = new Map();
      globalThis.window = Object.assign(new EventTarget(), {
        localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
      });
      globalThis.document = { documentElement: { dataset: {} } };
    });
    afterEach(() => {
      delete globalThis.window;
      delete globalThis.document;
    });

    test('changes the page, saves the choice and tells the button', () => {
      let calls = 0;
      const stop = subscribeTheme(() => { calls += 1; });
      assert.equal(currentTheme(), 'light');
      setTheme('dark');
      assert.equal(document.documentElement.dataset.theme, 'dark');
      assert.equal(currentTheme(), 'dark');
      assert.equal(boot({ getItem: (k) => store.get(k) ?? null }), 'dark');
      setTheme('light');
      assert.equal(currentTheme(), 'light');
      assert.equal('theme' in document.documentElement.dataset, false);
      assert.equal(boot({ getItem: (k) => store.get(k) ?? null }), undefined);
      assert.equal(calls, 2);
      stop();
      setTheme('dark');
      assert.equal(calls, 2);
    });

    test('a page built in the browser gets the saved theme from the button', () => {
      // Next.js builds a page that ends in notFound() in the browser: its head script never runs.
      const toggle = read('src/components/layout/ThemeToggle.tsx');
      assert.match(toggle, /useLayoutEffect\(applySavedTheme, \[\]\);/);
      applySavedTheme();
      assert.equal(currentTheme(), 'light');
      store.set(THEME_KEY, 'dark');
      applySavedTheme();
      assert.equal(currentTheme(), 'dark');
      store.set(THEME_KEY, 'light');
      setTheme('dark');
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError'); } });
      applySavedTheme(); // keeps what the page shows
      assert.equal(currentTheme(), 'dark');
    });

    test('still switches when nothing can be saved', () => {
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError'); } });
      setTheme('dark');
      assert.equal(currentTheme(), 'dark');
      window = Object.assign(new EventTarget(), { localStorage: { setItem() { throw new Error('QuotaExceededError'); } } });
      setTheme('light');
      assert.equal(currentTheme(), 'light');
    });

    test('a page restored by the Back button gets the choice made meanwhile', () => {
      let calls = 0;
      const stop = subscribeTheme(() => { calls += 1; });
      const show = (persisted) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
      store.set(THEME_KEY, 'dark');
      show(false); // a normal load: the head script has done it
      assert.equal(currentTheme(), 'light');
      show(true);
      assert.equal(currentTheme(), 'dark');
      store.set(THEME_KEY, 'light');
      show(true);
      assert.equal(currentTheme(), 'light');
      assert.equal(calls, 2);
      setTheme('dark');
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError'); } });
      show(true); // keeps what the page shows
      assert.equal(currentTheme(), 'dark');
      stop();
    });

    test('follows a change made in another tab', () => {
      let calls = 0;
      const stop = subscribeTheme(() => { calls += 1; });
      const other = (key, newValue) => window.dispatchEvent(Object.assign(new Event('storage'), { key, newValue }));
      other('something-else', 'dark');
      assert.equal(currentTheme(), 'light');
      other(THEME_KEY, 'dark');
      assert.equal(currentTheme(), 'dark');
      other(null, null); // the other tab cleared its storage
      assert.equal(currentTheme(), 'light');
      assert.equal(calls, 2);
      stop();
    });
  });
});
