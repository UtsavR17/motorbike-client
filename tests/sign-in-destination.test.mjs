// Task 53 D: where a customer lands after signing in, and the "Sign in" link that remembers the
// page it was clicked on. Run: npm test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AFTER_SIGN_IN, afterSignInPath, safeNext, signInHref } from '../src/lib/auth/redirect.ts';

describe('afterSignInPath', () => {
  test('a safe next wins (the cart to checkout redirect still works)', () => {
    for (const next of ['/checkout', '/parts?brand=1&sort=price_asc', '/bikes/4', '/search?q=chain', '/account/orders']) {
      assert.equal(afterSignInPath(next), next);
    }
  });

  test('an unsafe next goes to the home page, never off-site', () => {
    for (const next of ['//evil.example', 'https://evil.example/x', '/\\evil.example', 'javascript:alert(1)', '/a\nb', 'parts', `/${'a'.repeat(600)}`, ['//evil.example']]) {
      assert.equal(afterSignInPath(next), '/', String(next));
    }
  });

  test('no next goes to the home page, not the profile page', () => {
    assert.equal(AFTER_SIGN_IN, '/');
    for (const next of [undefined, null, '', 42]) assert.equal(afterSignInPath(next), '/');
  });

  test('other flows keep their own fallback', () => {
    assert.equal(safeNext(undefined), '/account');
    assert.equal(safeNext(undefined, '/account/profile/complete'), '/account/profile/complete');
  });
});

describe('signInHref (header Sign in link)', () => {
  test('carries the current path and query as next', () => {
    assert.equal(signInHref('/parts'), '/login?next=%2Fparts');
    assert.equal(signInHref('/parts?brand=1&page=2'), '/login?next=%2Fparts%3Fbrand%3D1%26page%3D2');
    assert.equal(signInHref('/cart'), '/login?next=%2Fcart');
    assert.equal(signInHref('/bikes/4'), '/login?next=%2Fbikes%2F4');
  });

  test('the next it builds comes back unchanged through the login page', () => {
    const href = signInHref('/search?q=chain kit&page=2');
    const next = new URL(href, 'http://x.invalid').searchParams.get('next');
    assert.equal(afterSignInPath(next), '/search?q=chain kit&page=2');
  });

  test('plain /login on home, the auth pages and unsafe values', () => {
    for (const path of [
      '/',
      '/login',
      '/login?next=%2Fparts',
      '/register',
      '/register?next=%2Fcart',
      '/verify?email=a%40b.c',
      '/forgot-password',
      '/reset-password',
      '/auth/callback?code=x',
      '//evil.example',
      'https://evil.example/parts',
      '/\\evil',
      '',
      null,
      `/parts?q=${'a'.repeat(600)}`,
    ]) {
      assert.equal(signInHref(path), '/login', String(path));
    }
  });

  test('pages that only start like an auth page still carry next', () => {
    assert.equal(signInHref('/loginhelp'), '/login?next=%2Floginhelp');
  });
});
