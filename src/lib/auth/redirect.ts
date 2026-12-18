// Open-redirect protection for "next" parameters. Pure: no imports, unit-tested in tests/.

export const DEFAULT_AFTER_LOGIN = '/account';

/**
 * Returns `value` only when it is a same-site path: it must start with a single "/",
 * must not start with "//" (protocol-relative), and must not contain backslashes
 * (browsers treat "/\" like "//") or control characters. Anything else falls back to `fallback`.
 */
export function safeNext(value: unknown, fallback: string = DEFAULT_AFTER_LOGIN): string {
  const v = Array.isArray(value) ? value[0] : value;
  if (typeof v !== 'string') return fallback;
  if (v.length === 0 || v.length > 512) return fallback;
  if (!v.startsWith('/')) return fallback;
  if (v.startsWith('//')) return fallback;
  if (v.includes('\\')) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(v)) return fallback;
  // A leading "/" already rules out "javascript:" or "https:" schemes; this catches
  // anything a URL parser would still treat as another origin.
  try {
    // Final guard: resolving against a dummy origin must keep that origin.
    const resolved = new URL(v, 'http://x.invalid');
    if (resolved.origin !== 'http://x.invalid') return fallback;
  } catch {
    return fallback;
  }
  return v;
}

/** Where a customer lands after signing in when there is no safe "next": the home page. */
export const AFTER_SIGN_IN = '/';

/**
 * Destination after a successful sign-in (password or Google): the safe "next" path (for
 * example /checkout from the cart, or the page where "Sign in" was clicked), otherwise the
 * home page. Registration, email verification and password reset keep their own targets.
 */
export function afterSignInPath(next: unknown): string {
  return safeNext(next, AFTER_SIGN_IN);
}

/** Sign-in, registration, verification and password pages never become the "next" of Sign in. */
const AUTH_PAGE = /^\/(?:login|register|verify|forgot-password|reset-password|auth)(?:[/?]|$)/;

/**
 * The "Sign in" link for the page the customer is on (path and query): /login?next=<that
 * page>, so they come back to it after signing in. Plain /login on the home page, on the auth
 * pages and for anything safeNext refuses.
 */
export function signInHref(currentPath: unknown): string {
  const next = safeNext(currentPath, '');
  if (!next || next === '/' || AUTH_PAGE.test(next)) return '/login';
  return `/login?next=${encodeURIComponent(next)}`;
}

/* ------------------------- Profile completion (Task 55) ------------------------- */

/** The form where a signed-in user without a Customer record creates or claims one. */
export const COMPLETE_PROFILE_PATH = '/account/profile/complete';

/**
 * A "next" worth carrying through profile completion: a safe path that is not the home page,
 * the account overview (the default anyway), the profile form itself or an auth page.
 * Returns '' when there is nothing to carry.
 */
export function profileNext(next: unknown): string {
  const v = safeNext(next, '');
  if (!v || v === '/' || v === DEFAULT_AFTER_LOGIN) return '';
  if (v === COMPLETE_PROFILE_PATH || v.startsWith(`${COMPLETE_PROFILE_PATH}?`)) return '';
  if (AUTH_PAGE.test(v)) return '';
  return v;
}

/** /account/profile/complete, carrying a safe "next" so the customer returns there afterwards. */
export function completeProfileHref(next: unknown): string {
  const v = profileNext(next);
  return v ? `${COMPLETE_PROFILE_PATH}?next=${encodeURIComponent(v)}` : COMPLETE_PROFILE_PATH;
}

/**
 * Where a customer goes after creating (or claiming) their profile: the safe "next" they were
 * heading to (for example /checkout), otherwise the account overview with a notice.
 */
export function afterProfilePath(next: unknown, claimed: boolean): string {
  return profileNext(next) || `${DEFAULT_AFTER_LOGIN}?notice=${claimed ? 'profile-linked' : 'profile-created'}`;
}

export interface OAuthCallbackInput {
  /** The one-time ?code= was present. */
  hasCode: boolean;
  /** exchangeCodeForSession succeeded. */
  exchangeOk: boolean;
  /** The user has a Customer record: true, false, or null when the lookup failed. */
  hasCustomer: boolean | null;
  /** Raw ?next= value from the callback URL (validated here). */
  next: unknown;
}

/**
 * Destination of /auth/callback (Google sign-in). A failed or cancelled sign-in goes back to
 * /login with a generic error. A user without a Customer record (a new Google user) completes
 * the profile first, keeping "next". Everyone else goes to the safe "next" or the home page.
 * A failed customer lookup (null) is treated like "has a profile": the pages that need one
 * still send the user to the form, so nothing is lost.
 */
export function oauthCallbackPath(input: OAuthCallbackInput): string {
  if (!input.hasCode || !input.exchangeOk) return '/login?error=oauth';
  const next = afterSignInPath(input.next);
  if (input.hasCustomer === false) return completeProfileHref(next);
  return next;
}
