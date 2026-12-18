// Task 57: the supplier partnership landing page (/partners). Its buttons must lead to the
// existing supplier application and the configured Supplier Portal, the page must be public,
// and its copy must contain no em or en dash. Run: npm test
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import {
  isExternalUrl,
  PARTNER_IMAGES,
  PARTNER_LINKS,
  PARTNER_PAGE,
  PARTNERS_PATH,
  PARTNERSHIP_FOOTER_LINKS,
  SUPPLIER_APPLICATION_PATH,
} from '../src/config/partners.ts';
import { SHOP_NAME, SUPPLIER_PORTAL_URL } from '../src/config/shop.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const DASHES = /[\u2013\u2014]/;

/** Every string inside a nested object or array. */
function strings(value) {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

describe('partnership page links', () => {
  test('the page lives at /partners', () => {
    assert.equal(PARTNERS_PATH, '/partners');
    assert.ok(existsSync(new URL('../src/app/partners/page.tsx', import.meta.url)));
  });

  test('"Join as a Supplier" goes to the existing supplier application start page', () => {
    assert.equal(PARTNER_LINKS.apply, '/become-a-supplier');
    assert.equal(PARTNER_LINKS.apply, SUPPLIER_APPLICATION_PATH);
    assert.ok(existsSync(new URL('../src/app/become-a-supplier/page.tsx', import.meta.url)));
    // ...which leads on to the existing application form.
    assert.match(read('src/app/become-a-supplier/page.tsx'), /APPLICATION_PAGE = '\/account\/supplier-application'/);
  });

  test('"Enter Supplier Portal" uses the configured Supplier Portal login URL', () => {
    assert.equal(PARTNER_LINKS.portal, SUPPLIER_PORTAL_URL);
    if (!process.env.NEXT_PUBLIC_SUPPLIER_PORTAL_URL) {
      assert.equal(PARTNER_LINKS.portal, 'http://localhost:5000/supplier-portal/login');
    }
  });

  test('external links are recognised', () => {
    assert.equal(isExternalUrl('http://localhost:5000/supplier-portal/login'), true);
    assert.equal(isExternalUrl('https://portal.example.mu/supplier-portal/login'), true);
    assert.equal(isExternalUrl('/become-a-supplier'), false);
  });

  test('the page wires both buttons to these links, the portal without a referrer', () => {
    const src = read('src/app/partners/page.tsx');
    assert.match(src, /<Link href=\{PARTNER_LINKS\.apply\}/);
    assert.match(src, /const href = PARTNER_LINKS\.portal;/);
    assert.match(src, /rel=\{isExternalUrl\(href\) \? 'noopener noreferrer' : undefined\}/);
    assert.ok(!/target=/.test(src), 'same tab, like the existing Supplier Portal link');
    assert.match(src, /title: PARTNER_PAGE\.title/);
    assert.match(src, /description: PARTNER_PAGE\.description/);
  });

  test('the page is public: not behind the sign-in redirect and not reading the session', () => {
    const proxy = read('src/lib/supabase/proxy.ts');
    const guarded = proxy.match(/!signedIn && \[([^\]]*)\]/)[1];
    assert.ok(!guarded.includes('/partners'));
    const src = read('src/app/partners/page.tsx');
    assert.ok(!/require(User|Customer)\(/.test(src));
  });
});

describe('partnership page copy', () => {
  test('hero', () => {
    assert.equal(SHOP_NAME, 'Bike World');
    assert.equal(PARTNER_PAGE.heading, 'Partner with Bike World.');
    assert.equal(
      PARTNER_PAGE.intro,
      'Join our supplier network and work with Bike World to supply motorcycles, spare parts and accessories.',
    );
    assert.equal(PARTNER_PAGE.applyLabel, 'Join as a Supplier');
    assert.equal(PARTNER_PAGE.portalLabel, 'Enter Supplier Portal');
    assert.equal(PARTNER_PAGE.hint, 'New here? Apply first. Already approved? Enter the portal.');
  });

  test('three supply cards', () => {
    assert.deepEqual(
      PARTNER_PAGE.supply.map((c) => [c.title, c.text]),
      [
        ['Motorcycles', 'Supply motorcycles and expand your business partnership with Bike World.'],
        ['Spare Parts', 'Provide quality motorcycle parts and components for our customers.'],
        ['Accessories', 'Offer motorcycle accessories and related products.'],
      ],
    );
  });

  test('three steps, with no promised times or emails', () => {
    assert.deepEqual(
      PARTNER_PAGE.steps.map((s) => s.title),
      ['Apply to Become a Supplier', 'Application Review', 'Access the Supplier Portal'],
    );
    assert.equal(PARTNER_PAGE.steps[0].text, 'Submit your supplier application through the Bike World application process.');
    assert.equal(
      PARTNER_PAGE.steps[1].text,
      'The Bike World team reviews your application and decides whether it can be approved.',
    );
    assert.equal(
      PARTNER_PAGE.steps[2].text,
      'Once approved, you get access to the Supplier Portal to manage your supplier activities.',
    );
    const all = strings(PARTNER_PAGE).join(' ');
    assert.ok(!/\b(days?|hours?|weeks?|email)\b/i.test(all));
  });

  test('no em or en dash in the copy, the config or the page source', () => {
    for (const s of strings(PARTNER_PAGE)) assert.ok(!DASHES.test(s), s);
    for (const s of strings(PARTNER_IMAGES)) assert.ok(!DASHES.test(s), s);
    assert.ok(!DASHES.test(read('src/config/partners.ts')));
    assert.ok(!DASHES.test(read('src/app/partners/page.tsx')));
  });

  test('image slots: local paths only, each with alt text and the documented size', () => {
    for (const [key, image] of Object.entries(PARTNER_IMAGES)) {
      assert.ok(image.src === null || /^\/partners\/[a-z0-9-]+\.(webp|jpg|png)$/.test(image.src), key);
      assert.ok(image.alt.length > 10, key);
    }
    assert.deepEqual([PARTNER_IMAGES.hero.width, PARTNER_IMAGES.hero.height], [1200, 900]);
    for (const key of ['motorcycles', 'parts', 'accessories']) {
      assert.deepEqual([PARTNER_IMAGES[key].width, PARTNER_IMAGES[key].height], [800, 450]);
    }
  });
});

describe('footer Partnership column', () => {
  const footer = read('src/components/layout/SiteFooter.tsx');

  test('the only Partnership link is "Partner with Bike World" (orange) to the landing page', () => {
    assert.deepEqual(PARTNERSHIP_FOOTER_LINKS, [{ href: '/partners', label: 'Partner with Bike World', primary: true }]);
  });

  test('the supplier application is reached through the landing page, not a second footer link', () => {
    assert.ok(!PARTNERSHIP_FOOTER_LINKS.some((l) => l.href === PARTNER_LINKS.apply));
    assert.equal(PARTNER_LINKS.apply, '/become-a-supplier');
  });

  test('the footer renders these links as internal links, in orange', () => {
    assert.match(footer, /PARTNERSHIP_FOOTER_LINKS\.map/);
    assert.match(footer, /<Link\s+href=\{link\.href\}/);
    assert.match(footer, /link\.primary \? 'font-semibold text-accent/);
    assert.ok(!/ExternalLink/.test(footer), 'no external-link icon');
    assert.ok(!/target=/.test(footer));
  });

  test('one Partnership heading and no duplicate supplier link', () => {
    assert.equal(footer.match(/>\s*Partnership\s*</g)?.length, 1);
    assert.ok(!footer.includes('/become-a-supplier'), 'only through PARTNERSHIP_FOOTER_LINKS');
    assert.ok(!footer.includes('Become a supplier'));
    assert.ok(!footer.includes('Partner with'));
  });

  test('the column shows for guests and signed-in users alike', () => {
    assert.ok(!/getCurrentUser|accountName|signedIn/.test(footer));
  });
});
