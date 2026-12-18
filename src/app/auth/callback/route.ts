import { NextResponse, type NextRequest } from 'next/server';
import { SITE_URL } from '@/lib/auth/config';
import { oauthCallbackPath } from '@/lib/auth/redirect';
import { customerExistsFor } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * OAuth (PKCE) return point: swaps the one-time code for a session cookie, then sends a user
 * without a Customer record to the profile form (keeping "next") and everyone else to "next".
 * The decision itself is the pure oauthCallbackPath (unit tested).
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  let exchangeOk = false;
  let hasCustomer: boolean | null = null;

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    exchangeOk = !error && Boolean(data.user);
    // The same client already holds the new session, so RLS sees this user.
    if (exchangeOk && data.user) hasCustomer = await customerExistsFor(supabase, data.user.id);
  }

  const path = oauthCallbackPath({
    hasCode: Boolean(code),
    exchangeOk,
    hasCustomer,
    next: request.nextUrl.searchParams.get('next'),
  });
  return NextResponse.redirect(new URL(path, SITE_URL));
}
