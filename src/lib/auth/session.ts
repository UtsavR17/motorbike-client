import 'server-only';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { supabaseEnv } from '@/lib/supabase/env';
import { createClient } from '@/lib/supabase/server';
import { loginHref } from './config';
import { completeProfileHref } from './redirect';
import { EXPIRED_COOKIE, projectRef, quietStaleSessionWarnings, readClaims } from './stale-session';

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

// auth-js also prints the raw stale-session error; readClaims logs one short line instead.
quietStaleSessionWarnings();

export interface CurrentUser {
  id: string;
  email: string | null;
  /** Sign-in methods linked to the account, e.g. ["email"] or ["google"]. */
  providers: string[];
  /** True when the account has an email + password identity. */
  hasPassword: boolean;
  /**
   * Display name from the sign-in provider (Google "full_name" or "name"), or null. Taken from
   * user_metadata, which the user can edit: used only to prefill a form, never for a decision.
   */
  providerName: string | null;
}

export interface Customer {
  id: number;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  street: string;
  town: string;
  homeNumber: string | null;
  postCode: string | null;
  nic: string;
}

// Explicit columns. AuthUserID is used only as a filter, never selected or rendered.
const CUSTOMER_COLUMNS = 'CustomerID,FirstName,LastName,PhoneNumber,Email,Street,Town,HomeNumber,PostCode,NIC';

interface CustomerRow {
  CustomerID: number;
  FirstName: string;
  LastName: string;
  PhoneNumber: string;
  Email: string;
  Street: string;
  Town: string;
  HomeNumber: string | null;
  PostCode: string | null;
  NIC: string;
}

/** The signed-in user from verified JWT claims (getClaims), or null for guests. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient();
  const cookieStore = await cookies();
  // A dead session (e.g. refresh_token_not_found) counts as signed out; its cookies are expired.
  const { claims, stale } = await readClaims(
    supabase,
    cookieStore.getAll().map((c) => c.name),
    projectRef(supabaseEnv().url),
  );
  if (stale) {
    try {
      stale.cleared.forEach((name) => cookieStore.set(name, '', EXPIRED_COOKIE));
    } catch {
      // Server Components cannot set cookies; the proxy clears them on the next request.
    }
  }
  if (!claims?.sub) return null;
  const meta = claims.app_metadata ?? {};
  const providers = Array.isArray(meta.providers)
    ? meta.providers.filter((p): p is string => typeof p === 'string')
    : typeof meta.provider === 'string'
      ? [meta.provider]
      : [];
  return {
    id: claims.sub,
    email: typeof claims.email === 'string' && claims.email ? claims.email : null,
    providers,
    hasPassword: providers.includes('email'),
    providerName: providerNameOf(claims.user_metadata),
  };
});

function providerNameOf(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object') return null;
  const m = meta as Record<string, unknown>;
  const name = typeof m.full_name === 'string' && m.full_name.trim() ? m.full_name : m.name;
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 200) : null;
}

/** The signed-in user's own Customer record, or null (guest, or no profile yet). */
export const getCustomerOrNull = cache(async (): Promise<Customer | null> => {
  const user = await getCurrentUser();
  if (!user) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('Customer')
    .select(CUSTOMER_COLUMNS)
    .eq('AuthUserID', user.id)
    .maybeSingle();
  if (error) {
    console.error(`[account] customer lookup failed: ${error.code ?? 'unknown'}`);
    throw new Error('Could not load your profile.');
  }
  if (!data) return null;
  const row = data as CustomerRow;
  return {
    id: row.CustomerID,
    firstName: row.FirstName,
    lastName: row.LastName,
    phone: row.PhoneNumber,
    email: row.Email,
    street: row.Street,
    town: row.Town,
    homeNumber: row.HomeNumber,
    postCode: row.PostCode,
    nic: row.NIC,
  };
});

/**
 * Whether the user `userId` has a Customer record, read with a client that already holds their
 * session (the OAuth callback uses the client that just exchanged the code). Null when the
 * lookup fails, so the caller can fall back safely.
 */
export async function customerExistsFor(supabase: SupabaseServerClient, userId: string): Promise<boolean | null> {
  const { data, error } = await supabase.from('Customer').select('CustomerID').eq('AuthUserID', userId).maybeSingle();
  if (error) {
    console.error(`[account] customer check failed: ${error.code ?? 'unknown'}`);
    return null;
  }
  return Boolean(data);
}

/** Redirects guests to /login (returning to `next` afterwards). */
export async function requireUser(next = '/account'): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(loginHref(next));
  return user;
}

/**
 * Like requireUser, and also sends users without a profile to the profile form, which returns
 * them to `next` once the profile exists.
 */
export async function requireCustomer(next = '/account'): Promise<{ user: CurrentUser; customer: Customer }> {
  const user = await requireUser(next);
  const customer = await getCustomerOrNull();
  if (!customer) redirect(completeProfileHref(next));
  return { user, customer };
}

/** Name for greetings: first name, else the part of the email before "@". */
export function displayName(user: CurrentUser, customer: Customer | null): string {
  if (customer?.firstName) return customer.firstName;
  if (user.email) return user.email.split('@')[0];
  return 'there';
}
