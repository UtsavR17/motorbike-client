import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CheckCircle2, Clock, Undo2 } from 'lucide-react';
import { AwaitPaymentConfirmation } from '@/components/checkout/PaymentWatchers';
import { getMyAppointmentBill } from '@/lib/account/appointments';
import { requireCustomer } from '@/lib/auth/session';
import { sessionIdSchema } from '@/lib/checkout/validation';
import { formatMoney } from '@/lib/format';
import type { SearchParams } from '@/lib/params';
import { billPaymentState, billReferenceFrom } from '@/lib/stripe/bill-session';
import { retrieveBillSession } from '@/lib/stripe/server';

export const metadata: Metadata = {
  title: 'Bill payment',
  robots: { index: false, follow: false },
};

const VIEW = {
  confirming: { title: 'Confirming your payment', icon: Clock, tone: 'bg-warn-soft text-warn' },
  recorded: { title: 'Thank you, we have received your payment', icon: CheckCircle2, tone: 'bg-ok-soft text-ok' },
  not_recorded: { title: 'Your payment is being refunded', icon: Undo2, tone: 'bg-warn-soft text-warn' },
  refunded_later: { title: 'This payment was refunded', icon: Undo2, tone: 'bg-warn-soft text-warn' },
} as const;

// This page only reads. The payment is recorded exclusively by the Stripe webhook.
export default async function BillSuccessPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const rawId = typeof sp.session_id === 'string' ? sp.session_id : '';
  await requireCustomer(rawId ? `/checkout/bill/success?session_id=${encodeURIComponent(rawId)}` : '/account/appointments');

  const sessionId = sessionIdSchema.safeParse(rawId);
  if (!sessionId.success) notFound();
  const session = await retrieveBillSession(sessionId.data);
  const reference = billReferenceFrom(session);
  if (!session || !reference) notFound();
  const state = billPaymentState(session);
  if (state === 'unpaid') notFound();
  // Only the signed-in customer's own appointment has a bill here: any other is "not found".
  const bill = await getMyAppointmentBill(reference.appointmentId);
  if (!bill) notFound();

  const { title, icon: Icon, tone } = VIEW[state];
  return (
    <div className="container-page flex justify-center py-10">
      <div className="card w-full max-w-lg p-6 text-center sm:p-8">
        <span className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full ${tone}`}>
          <Icon aria-hidden="true" className="h-7 w-7" />
        </span>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-2 text-ink-muted">
          Amount <strong className="text-ink">{formatMoney(reference.amount)}</strong>
        </p>
        <div className="mt-4 text-sm text-ink-muted">
          {state === 'confirming' && <AwaitPaymentConfirmation what="bill" />}
          {state === 'recorded' && (
            <p>
              {bill.balance > 0
                ? `The balance left on this appointment is ${formatMoney(bill.balance)}.`
                : 'The bill for this appointment is paid in full.'}
            </p>
          )}
          {state === 'not_recorded' && (
            <p>
              The bill changed before your payment completed, for example because a payment was made at the dealership.
              Your payment was not used and is being refunded in full.
            </p>
          )}
          {state === 'refunded_later' && <p>For questions about this refund, please contact the dealership.</p>}
        </div>
        <Link href={`/account/appointments/${bill.appointmentId}`} className="btn-dark mt-6 h-11">View appointment</Link>
      </div>
    </div>
  );
}
