import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ReadOnlyValue } from '@/components/forms/Field';
import { ProfileForm } from '@/components/account/ProfileForm';
import { splitFullName } from '@/lib/auth/profile-prefill';
import { completeProfileHref, profileNext } from '@/lib/auth/redirect';
import { getCustomerOrNull, requireUser } from '@/lib/auth/session';
import type { SearchParams } from '@/lib/params';

export const metadata: Metadata = { title: 'Complete your profile' };

export default async function CompleteProfilePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // The page the customer was heading to (for example /checkout): kept through the form.
  const next = profileNext((await searchParams).next);
  const user = await requireUser(completeProfileHref(next));
  if (await getCustomerOrNull()) redirect(next || '/account/profile');

  // Google sign-in: prefill the names from the Google profile (editable, prefill only).
  const { firstName, lastName } = splitFullName(user.providerName);
  const initial = firstName
    ? { firstName, lastName, phone: '', street: '', town: '', homeNumber: '', postCode: '' }
    : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Complete your profile</h1>
        <p className="mt-1 max-w-2xl text-ink-muted">
          We need a few details to set up your customer account. If you have bought from or serviced with us before,
          use the same NIC number and email as in our records and we will link your existing customer record.
        </p>
      </div>
      <div className="card space-y-5 p-5 sm:p-6">
        <ReadOnlyValue
          label="Email"
          value={user.email ?? 'Not available'}
          note="Your profile uses the email you signed in with."
        />
        <ProfileForm mode="create" initial={initial} next={next || undefined} />
      </div>
    </div>
  );
}
