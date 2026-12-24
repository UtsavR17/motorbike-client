import type { Metadata } from 'next';
import Link from 'next/link';
import { CircleSlash } from 'lucide-react';
import { appointmentIdSchema } from '@/lib/appointments/validation';
import { requireCustomer } from '@/lib/auth/session';
import { orderIdSchema } from '@/lib/checkout/validation';
import type { SearchParams } from '@/lib/params';

export const metadata: Metadata = {
  title: 'Payment cancelled',
  robots: { index: false, follow: false },
};

// Changes nothing: the bill stays as it was and can be paid later.
export default async function BillCancelledPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  await requireCustomer('/account/appointments');
  const id = appointmentIdSchema.safeParse(typeof sp.appointment === 'string' ? sp.appointment : '');
  const reservation = orderIdSchema.safeParse(typeof sp.reservation === 'string' ? sp.reservation : '');

  return (
    <div className="container-page flex justify-center py-16">
      <div className="card w-full max-w-lg p-8 text-center">
        <span className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-accent-soft text-accent-strong">
          <CircleSlash aria-hidden="true" className="h-7 w-7" />
        </span>
        <h1 className="text-2xl font-bold tracking-tight">Payment cancelled</h1>
        <p className="mt-3 text-ink-muted">Nothing was charged. You can pay later, online or at the dealership.</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {id.success && (
            <Link href={`/account/appointments/${id.data}`} className="btn-primary h-11">Back to the appointment</Link>
          )}
          {reservation.success ? (
            <Link href={`/account/orders/${reservation.data}`} className="btn-primary h-11">Back to the reservation</Link>
          ) : (
            <Link href="/account/appointments" className="btn-outline h-11">My appointments</Link>
          )}
        </div>
      </div>
    </div>
  );
}
