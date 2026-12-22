// Task 58: deployment readiness for Vercel. Every environment variable the app or its scripts
// read is listed in .env.example (with no real value) and in the README's "Deploying to
// Vercel" table, the Stripe webhook keeps the Node.js runtime with a maxDuration, and
// localhost only appears as a development fallback. Run: npm test
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const DASHES = /[\u2013\u2014]/;

/** Repository-relative paths of the source files under a folder. */
function sourceFiles(folder) {
  return readdirSync(new URL(folder, root), { recursive: true })
    .map((name) => `${folder}/${String(name).replaceAll('\\', '/')}`)
    .filter((path) => /\.(ts|tsx|mjs|js)$/.test(path));
}

const CODE_FILES = [...sourceFiles('src'), ...sourceFiles('scripts'), 'next.config.ts'];

/** Names read as process.env.NAME, or env.NAME where an env object is passed in. */
function envNamesRead() {
  const names = new Set();
  for (const path of CODE_FILES) {
    for (const m of read(path).matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)) names.add(m[1]);
  }
  return [...names].sort();
}

const example = read('.env.example');
const readme = read('README.md');
const deploySection = (() => {
  const start = readme.indexOf('## Deploying to Vercel');
  const end = readme.indexOf('\n## ', start + 1);
  return start === -1 ? '' : readme.slice(start, end === -1 ? undefined : end);
})();

/** Names .env.example declares, set (NAME=) or commented out (# NAME=). */
const exampleNames = [...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]);

describe('.env.example', () => {
  test('lists every environment variable the code and scripts read', () => {
    const names = envNamesRead();
    assert.ok(names.includes('NEXT_PUBLIC_SITE_URL') && names.includes('SMTP_PASSWORD'), 'the scan finds env reads');
    for (const name of names) {
      assert.match(example, new RegExp(`\\b${name}\\b`), `${name} is missing from .env.example`);
    }
  });

  test('holds no real secret values', () => {
    for (const name of [
      'NEXT_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'SUPABASE_SERVICE_ROLE_KEY',
      'SMTP_USER',
      'SMTP_PASSWORD',
      'EMAIL_FROM',
    ]) {
      assert.match(example, new RegExp(`^${name}=$`, 'm'), `${name} must be listed with an empty value`);
    }
    assert.doesNotMatch(example, /(sk|rk)_(test|live)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,}|eyJ[A-Za-z0-9_-]{20,}|sb_secret_/);
  });

  test('marks the values that differ in production', () => {
    for (const name of ['NEXT_PUBLIC_SITE_URL', 'NEXT_PUBLIC_SUPPLIER_PORTAL_URL', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET']) {
      assert.match(example, new RegExp(`# \\[PROD\\][^\\n]*\\n(#[^\\n]*\\n)*${name}=`), `${name} is marked [PROD]`);
    }
  });

  test('uses no em or en dash', () => {
    assert.doesNotMatch(example, DASHES);
  });
});

describe('README: Deploying to Vercel', () => {
  test('the section exists with the build command and Node version', () => {
    assert.ok(deploySection, 'section missing');
    assert.match(deploySection, /`npm run build`/);
    assert.match(deploySection, /Node\.js version: \*\*24\.x\*\*/);
  });

  test('the table names every variable from .env.example', () => {
    assert.ok(exampleNames.length >= 15);
    for (const name of exampleNames) assert.ok(deploySection.includes(`\`${name}\``), `${name} is missing from the table`);
  });

  test('documents the redirect paths, the webhook endpoint and its five events', () => {
    for (const text of [
      'https://<vercel-domain>/**',
      'https://<vercel-domain>/auth/callback',
      'https://<vercel-domain>/reset-password',
      'https://<project-ref>.supabase.co/auth/v1/callback',
      'https://<vercel-domain>/api/stripe/webhook',
      'checkout.session.completed',
      'checkout.session.async_payment_succeeded',
      'checkout.session.async_payment_failed',
      'checkout.session.expired',
      'charge.refunded',
      '4242 4242 4242 4242',
    ]) {
      assert.ok(deploySection.includes(text), `missing: ${text}`);
    }
  });

  test('uses no em or en dash', () => {
    assert.doesNotMatch(deploySection, DASHES);
  });
});

describe('Stripe webhook route on Vercel', () => {
  const route = read('src/app/api/stripe/webhook/route.ts');

  test('runs on the Node.js runtime and verifies the raw body', () => {
    assert.match(route, /^export const runtime = 'nodejs';$/m);
    assert.match(route, /await request\.text\(\)/);
  });

  test('sets a maxDuration that covers the email retry and fits the Hobby plan', () => {
    const m = route.match(/^export const maxDuration = (\d+);$/m);
    assert.ok(m, 'maxDuration missing');
    const seconds = Number(m[1]);
    assert.ok(seconds >= 70 && seconds <= 300, `maxDuration ${seconds}`);
  });
});

describe('supplier document upload on Vercel', () => {
  test('the largest allowed file plus the form fields fits under the 4.5 MB request body limit', () => {
    const shop = read('src/config/shop.ts');
    const mb = Number(shop.match(/^export const SUPPLIER_APPLICATION_MAX_FILE_MB = (\d+);$/m)?.[1]);
    assert.equal(mb, 4);
    // 100 KB covers the text fields and the multipart framing with room to spare.
    assert.ok(mb * 1024 * 1024 + 100 * 1024 < 4_500_000);
  });
});

describe('no hardcoded localhost in production code', () => {
  test('localhost appears only as a development fallback in the three config spots', () => {
    const withLocalhost = sourceFiles('src').filter((path) => /localhost|127\.0\.0\.1/.test(read(path))).sort();
    assert.deepEqual(withLocalhost, ['src/config/shop.ts', 'src/lib/auth/config.ts', 'src/lib/email/templates.ts']);
    assert.match(read('src/lib/auth/config.ts'), /process\.env\.NEXT_PUBLIC_SITE_URL \|\| 'http:\/\/localhost:3000'/);
    assert.match(read('src/config/shop.ts'), /process\.env\.NEXT_PUBLIC_SUPPLIER_PORTAL_URL \|\| 'http:\/\/localhost:5000\/supplier-portal\/login'/);
  });

  test('absolute links are built from SITE_URL', () => {
    assert.match(read('src/lib/stripe/server.ts'), /success_url: `\$\{SITE_URL\}\/checkout\/success/);
    assert.match(read('src/lib/stripe/server.ts'), /cancel_url: `\$\{SITE_URL\}\/checkout\/cancelled/);
    assert.match(read('src/lib/actions/auth.ts'), /const CALLBACK_URL = `\$\{SITE_URL\}\/auth\/callback`;/);
    assert.match(read('src/app/auth/callback/route.ts'), /NextResponse\.redirect\(new URL\(path, SITE_URL\)\)/);
    assert.match(read('src/app/api/stripe/webhook/order-email.ts'), /composeOrderEmail\(type, view, items, buyer, SITE_URL, refundReason\)/);
  });
});
