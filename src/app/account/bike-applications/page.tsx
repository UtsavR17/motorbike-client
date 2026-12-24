import type { Metadata } from 'next';
import Link from 'next/link';
import { Bike as BikeIcon } from 'lucide-react';
import { Notice } from '@/components/forms/FormMessage';
import { ApplicationStatusBadge } from '@/components/reservation/ApplicationStatusBadge';
import { EmptyState } from '@/components/ui/EmptyState';
import { noticeText } from '@/lib/account/notices';
import { listMyApplications } from '@/lib/account/reservations';
import { requireCustomer } from '@/lib/auth/session';
import { formatDateTimeMauritius, formatOrderId } from '@/lib/format';
import type { SearchParams } from '@/lib/params';
import type { ReservationApplication } from '@/lib/reservation/application';

export const metadata: Metadata = {
  title: 'My bike applications',
  robots: { index: false, follow: false },
};

function explanation(a: ReservationApplication): string {
  switch (a.status) {
    case 'Pending':
      return `The motorcycle is on hold for you. The dealership answers by ${formatDateTimeMauritius(a.decideBy)}. Come back here to see the answer: it is not sent by email.`;
    case 'Approved':
      return `Pay the deposit before ${formatDateTimeMauritius(a.payBy)} to reserve the motorcycle.`;
    case 'Rejected':
      return `Reason: ${a.rejectionReason ?? 'not given'}`;
    case 'Paid':
      return 'The deposit was paid. The reservation page shows the balance, the handover and any cancellation.';
    case 'Expired':
      return a.payBy
        ? 'The deposit was not paid in time, so the motorcycle is no longer held for you.'
        : 'The dealership did not answer in time, so the motorcycle is no longer held for you. You can apply again.';
  }
}

export default async function BikeApplicationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireCustomer('/account/bike-applications');
  const [applications, sp] = await Promise.all([listMyApplications(), searchParams]);
  const notice = noticeText(sp.notice);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">My bike applications</h1>
        <p className="mt-1 text-ink-muted">Your applications to reserve a motorcycle, newest first. All times are in Mauritius time.</p>
      </div>

      {notice && <Notice>{notice}</Notice>}

      {applications.length === 0 ? (
        <EmptyState
          icon={BikeIcon}
          title="No applications yet"
          action={<Link href="/bikes" className="btn-primary h-11">Browse motorcycles</Link>}
        >
          Choose a motorcycle and apply to reserve it. Your application will appear here.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {applications.map((a) => (
            <li key={a.id} className="card p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">{a.bike}</h2>
                  <p className="text-sm text-ink-muted">Sent {formatDateTimeMauritius(a.submittedAt)}</p>
                </div>
                <ApplicationStatusBadge status={a.status} />
              </div>
              <p className="mt-3 text-sm">{explanation(a)}</p>
              {a.status === 'Approved' && (
                <Link href={`/reserve/${a.bikeId}`} className="btn-primary mt-3 h-11">Pay the deposit</Link>
              )}
              {a.status === 'Paid' && a.orderId && (
                <Link href={`/account/orders/${a.orderId}`} className="link mt-3 inline-block text-sm">
                  View reservation {formatOrderId(a.orderId)}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
