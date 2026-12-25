import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Check, XCircle } from 'lucide-react';
import { Notice } from '@/components/forms/FormMessage';
import { CancelOrderButton } from '@/components/orders/CancelOrderButton';
import { OrderStatusBadge } from '@/components/orders/OrderStatusBadge';
import { PaymentSummary } from '@/components/orders/PaymentSummary';
import { FulfilmentDetails, OrderItemsTable } from '@/components/orders/OrderSummary';
import {
  ReservationBalance,
  ReservationDetails,
  ReservationExpiredNotice,
  ReservationHandover,
} from '@/components/orders/ReservationSummary';
import { Breadcrumbs } from '@/components/ui/PageIntro';
import { noticeText } from '@/lib/account/notices';
import { getMyOrder, getMyOrderItems } from '@/lib/account/orders';
import { getMyReservationBill } from '@/lib/account/reservations';
import { requireCustomer } from '@/lib/auth/session';
import { orderIdSchema } from '@/lib/checkout/validation';
import { isReservationExpired } from '@/lib/commerce/reservation';
import { formatDate, formatOrderId } from '@/lib/format';
import { cancellationText } from '@/lib/orders/documents';
import { orderSteps } from '@/lib/orders/progress';
import { orderTypeLabel } from '@/lib/orders/status';
import type { SearchParams } from '@/lib/params';

export const metadata: Metadata = { title: 'Order details' };

export default async function OrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { orderId: raw } = await params;
  const { customer } = await requireCustomer('/account/orders');
  const parsed = orderIdSchema.safeParse(raw);
  if (!parsed.success) notFound();
  // my_orders only returns the signed-in customer's orders: anyone else's id is a 404.
  const order = await getMyOrder(parsed.data);
  if (!order) notFound();
  const reservation = order.orderType === 'Reservation';
  // Reservations have no items: the motorcycle is described on the order itself.
  const items = reservation ? [] : await getMyOrderItems(order.id);
  // The page still works without the bill; only paying and choosing the handover are then unavailable.
  const bill = reservation && order.paidAt ? await getMyReservationBill(order.id).catch(() => null) : null;
  const paidInFull = bill !== null && bill.balance <= 0;
  const notice = noticeText((await searchParams).notice);
  const steps = orderSteps(order);

  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs items={[{ href: '/account/orders', label: 'My orders' }, { label: formatOrderId(order.id) }]} />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            {reservation ? 'Reservation' : 'Order'} {formatOrderId(order.id)}
          </h1>
          <OrderStatusBadge status={order.status} orderType={order.orderType} fulfilment={order.fulfilment} />
        </div>
        <p className="mt-1 text-ink-muted">
          Placed {formatDate(order.date) ?? 'recently'}
          {order.paidAt ? `, ${reservation ? 'deposit paid' : 'paid'} ${formatDate(order.paidAt)}` : ''}
        </p>
        {reservation && <p className="text-sm font-medium text-ink-muted">{orderTypeLabel(order.orderType)}</p>}
      </div>

      {notice && <Notice tone={notice.includes('no longer') ? 'warn' : 'success'}>{notice}</Notice>}

      {order.status === 'Pending Payment' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-warn-soft px-4 py-3 text-sm text-warn">
          <span>
            {reservation
              ? 'This reservation is awaiting the deposit payment. It is cancelled automatically if the payment is not completed.'
              : 'This order is awaiting payment. It is cancelled automatically if the payment is not completed.'}
          </span>
          <CancelOrderButton orderId={order.id} label={reservation ? 'Cancel reservation' : undefined} />
        </div>
      )}

      {reservation && !paidInFull && isReservationExpired(order) && <ReservationExpiredNotice />}

      {order.status === 'Cancelled' ? (
        <div className="flex gap-3 rounded-control bg-bad-soft px-4 py-3 text-sm text-bad" role="status">
          <XCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
          {/* From the refund the Stripe webhook recorded, never guessed from the paid date. */}
          <span>{cancellationText(order)}</span>
        </div>
      ) : (
        order.status !== 'Pending Payment' && (
          <section aria-labelledby="timeline-heading" className="card p-5">
            <h2 id="timeline-heading" className="mb-4 font-semibold">Progress</h2>
            <ol className={`grid gap-3 ${steps.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-4'}`}>
              {steps.map((step, i) => (
                <li key={step.label} className="flex items-center gap-2 sm:flex-col sm:items-start" aria-current={step.done && !steps[i + 1]?.done ? 'step' : undefined}>
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold ${
                      step.done ? 'border-ok-solid bg-ok-solid text-white' : 'border-line bg-card text-ink-muted'
                    }`}
                  >
                    {step.done ? <Check aria-hidden="true" className="h-4 w-4" /> : i + 1}
                  </span>
                  <span className={`text-sm ${step.done ? 'font-semibold' : 'text-ink-muted'}`}>
                    {step.label}
                    <span className="sr-only">{step.done ? ' (done)' : ' (not yet)'}</span>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )
      )}

      {order.status !== 'Pending Payment' && <PaymentSummary order={order} />}

      {reservation ? (
        <>
          <ReservationDetails order={order} paidInFull={paidInFull} />
          {bill ? (
            <ReservationBalance bill={bill} />
          ) : (
            order.status === 'Paid' && <Notice tone="warn">The balance could not be loaded. Please try again in a moment.</Notice>
          )}
          {order.status !== 'Cancelled' && <ReservationHandover order={order} bill={bill} customer={customer} />}
        </>
      ) : (
        <>
          <section aria-labelledby="items-heading" className="space-y-3">
            <h2 id="items-heading" className="font-semibold">Items</h2>
            <OrderItemsTable items={items} total={order.total} fulfilment={order.fulfilment} />
          </section>
          <FulfilmentDetails order={order} />
        </>
      )}

      <Link href="/account/orders" className="link inline-block text-sm">Back to My orders</Link>
    </div>
  );
}
