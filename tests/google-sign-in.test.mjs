// Task 55 phase 1: Google sign-in routing, profile completion keeping "next", the register
// "account exists" message and the Google name prefill. Run: npm test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  ACCOUNT_EXISTS_MSG,
  accountExistsMessage,
  isAccountExistsMessage,
} from '../src/lib/auth/errors.ts';
import { splitFullName } from '../src/lib/auth/profile-prefill.ts';
import {
  COMPLETE_PROFILE_PATH,
  afterProfilePath,
  completeProfileHref,
  oauthCallbackPath,
  profileNext,
} from '../src/lib/auth/redirect.ts';

const HOSTILE = ['//evil.example', 'https://evil.example/x', '/\\evil.example', 'javascript:alert(1)', '/a\nb', `/${'a'.repeat(600)}`];

describe('oauthCallbackPath (/auth/callback)', () => {
  test('no code or a failed exchange goes back to /login with the generic error', () => {
    assert.equal(oauthCallbackPath({ hasCode: false, exchangeOk: false, hasCustomer: null, next: '/checkout' }), '/login?error=oauth');
    assert.equal(oauthCallbackPath({ hasCode: true, exchangeOk: false, hasCustomer: null, next: '/checkout' }), '/login?error=oauth');
    // A cancelled Google consent returns without a code.
    assert.equal(oauthCallbackPath({ hasCode: false, exchangeOk: true, hasCustomer: true, next: null }), '/login?error=oauth');
  });

  test('a returning customer goes to the safe next, or home', () => {
    assert.equal(oauthCallbackPath({ hasCode: true, exchangeOk: true, hasCustomer: true, next: '/checkout' }), '/checkout');
    assert.equal(oauthCallbackPath({ hasCode: true, exchangeOk: true, hasCustomer: true, next: '/parts?brand=1&page=2' }), '/parts?brand=1&page=2');
    assert.equal(oauthCallbackPath({ hasCode: true, exchangeOk: true, hasCustomer: true, next: null }), '/');
  });

  test('a new Google user (no Customer) completes the profile first and keeps next', () => {
    assert.equal(
      oauthCallbackPath({ hasCode: true, exchangeOk: true, hasCustomer: false, next: '/checkout' }),
      '/account/profile/complete?next=%2Fcheckout',
    );
    assert.equal(
      oauthCallbackPath({ hasCode: true, exchangeOk: true, hasCustomer: false, next: '/bikes/4' }),
      '/account/profile/complete?next=%2Fbikes%2F4',
    );
    assert.equal(oauthCallbackPath({ hasCode: true, exchangeOk: true, hasCustomer: false, next: null }), COMPLETE_PROFILE_PATH);
  });

  test('a failed customer lookup falls back to next (pages that need a profile still ask for it)', () => {
    assert.equal(oauthCallbackPath({ hasCode: true, exchangeOk: true, hasCustomer: null, next: '/checkout' }), '/checkout');
  });

  test('a hostile next never leaves the site', () => {
    for (const next of HOSTILE) {
      assert.equal(oauthCallbackPath({ hasCode: true, exchangeOk: true, hasCustomer: true, next }), '/', String(next));
      assert.equal(oauthCallbackPath({ hasCode: true, exchangeOk: true, hasCustomer: false, next }), COMPLETE_PROFILE_PATH, String(next));
    }
  });
});

describe('profile completion keeps "next"', () => {
  test('profileNext keeps real destinations only', () => {
    assert.equal(profileNext('/checkout'), '/checkout');
    assert.equal(profileNext('/reserve/12'), '/reserve/12');
    assert.equal(profileNext('/checkout/success?session_id=cs_test_1'), '/checkout/success?session_id=cs_test_1');
    for (const v of ['/', '/account', COMPLETE_PROFILE_PATH, `${COMPLETE_PROFILE_PATH}?next=%2Fcheckout`, '/login', '/register?next=%2Fcart', '/auth/callback', '', null, undefined, ...HOSTILE]) {
      assert.equal(profileNext(v), '', String(v));
    }
  });

  test('completeProfileHref carries a safe next and drops the rest', () => {
    assert.equal(completeProfileHref('/checkout'), '/account/profile/complete?next=%2Fcheckout');
    assert.equal(completeProfileHref('/book?service=2'), '/account/profile/complete?next=%2Fbook%3Fservice%3D2');
    assert.equal(completeProfileHref('/account'), COMPLETE_PROFILE_PATH);
    assert.equal(completeProfileHref('//evil.example'), COMPLETE_PROFILE_PATH);
    assert.equal(completeProfileHref(undefined), COMPLETE_PROFILE_PATH);
  });

  test('the next built by completeProfileHref comes back unchanged through the form', () => {
    const href = completeProfileHref('/parts?q=chain kit&page=2');
    const next = new URL(href, 'http://x.invalid').searchParams.get('next');
    assert.equal(afterProfilePath(next, false), '/parts?q=chain kit&page=2');
  });

  test('afterProfilePath: next wins; otherwise the account overview with the right notice', () => {
    assert.equal(afterProfilePath('/checkout', false), '/checkout');
    assert.equal(afterProfilePath('/checkout', true), '/checkout');
    assert.equal(afterProfilePath('', false), '/account?notice=profile-created');
    assert.equal(afterProfilePath(null, true), '/account?notice=profile-linked');
    assert.equal(afterProfilePath('https://evil.example', true), '/account?notice=profile-linked');
    assert.equal(afterProfilePath(COMPLETE_PROFILE_PATH, false), '/account?notice=profile-created');
  });
});

describe('register "account exists" message', () => {
  test('Google off: the neutral message, unchanged', () => {
    assert.equal(accountExistsMessage(false), ACCOUNT_EXISTS_MSG);
  });

  test('Google on: also suggests Continue with Google', () => {
    const msg = accountExistsMessage(true);
    assert.ok(msg.startsWith(ACCOUNT_EXISTS_MSG));
    assert.match(msg, /Continue with Google/);
  });

  test('both variants show the Sign in and Reset links on the form', () => {
    assert.equal(isAccountExistsMessage(accountExistsMessage(false)), true);
    assert.equal(isAccountExistsMessage(accountExistsMessage(true)), true);
    assert.equal(isAccountExistsMessage('Enter a valid email address.'), false);
    assert.equal(isAccountExistsMessage(undefined), false);
  });
});

describe('splitFullName (Google name prefill)', () => {
  test('splits on the first space', () => {
    assert.deepEqual(splitFullName('Ada Lovelace'), { firstName: 'Ada', lastName: 'Lovelace' });
    assert.deepEqual(splitFullName('Jean Marc de la Tour'), { firstName: 'Jean', lastName: 'Marc de la Tour' });
  });

  test('one word, blanks, extra spaces and control characters', () => {
    assert.deepEqual(splitFullName('Cher'), { firstName: 'Cher', lastName: '' });
    assert.deepEqual(splitFullName('  Ada   Lovelace  '), { firstName: 'Ada', lastName: 'Lovelace' });
    assert.deepEqual(splitFullName('Ada\u0000 Love\nlace'), { firstName: 'Ada', lastName: 'Love lace' });
    for (const v of ['', '   ', null, undefined]) assert.deepEqual(splitFullName(v), { firstName: '', lastName: '' });
  });

  test('caps each part at the form limit of 50 characters', () => {
    const { firstName, lastName } = splitFullName(`${'a'.repeat(80)} ${'b'.repeat(80)}`);
    assert.equal(firstName.length, 50);
    assert.equal(lastName.length, 50);
  });
});
