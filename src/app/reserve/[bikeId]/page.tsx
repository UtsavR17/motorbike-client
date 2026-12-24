import type { Metadata } from 'next';
import Link from 'next/link';
import { Bike as BikeIcon, Clock, Info, Truck } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApplicationForm } from '@/components/reservation/ApplicationForm';
import { ReserveForm } from '@/components/reservation/ReserveForm';
import { EmptyState } from '@/components/ui/EmptyState';
import { PageIntro } from '@/components/ui/PageIntro';
import { ProductImage } from '@/components/ui/ProductImage';
import { RESERVE_IMAGE_SIZES } from '@/components/catalog/image-sizes';
import { BIKE_DEPOSIT_PERCENT, RESERVATION_DECISION_DAYS, RESERVATION_PAY_HOURS, RESERVATION_VALID_DAYS } from '@/config/shop';
import { getMyOrder } from '@/lib/account/orders';
import { listMyApplications } from '@/lib/account/reservations';
import { requireCustomer } from '@/lib/auth/session';
import { getBikeForSale } from '@/lib/catalog/bikes';
import { bikeIdSchema } from '@/lib/checkout/validation';
import { balanceFor, depositFor } from '@/lib/commerce/reservation';
import { formatDateTimeMauritius, formatMoney, formatOrderId, formatWarranty } from '@/lib/format';
import { modelLabel } from '@/lib/labels';
import { reserveView } from '@/lib/reservation/application';

export const metadata: Metadata = {
  title: 'Reserve a motorcycle',
  robots: { index: false, follow: false },
};

const CRUMBS = [
  { href: '/', label: 'Home' },
  { href: '/bikes', label: 'Motorcycles' },
  { label: 'Reserve' },
];

function Message({ title, action, children }: { title: string; action: { href: string; label: string }; children: ReactNode }) {
  return (
    <>
      <PageIntro title="Reserve a motorcycle" crumbs={CRUMBS} />
      <div className="container-page py-8">
        <EmptyState icon={BikeIcon} title={title} action={<Link href={action.href} className="btn-primary h-11">{action.label}</Link>}>
          {children}
        </EmptyState>
      </div>
    </>
  );
}

function Unavailable() {
  return (
    <Message title="This motorcycle is not available" action={{ href: '/bikes', label: 'Browse motorcycles' }}>
      It is on hold for another customer, or it has been reserved or sold. Other units and models are waiting for you in
      the catalogue.
    </Message>
  );
}

const APPLICATIONS = { href: '/account/bike-applications', label: 'My bike applications' };

export default async function ReservePage({ params }: { params: Promise<{ bikeId: string }> }) {
  const { bikeId: raw } = await params;
  const id = bikeIdSchema.safeParse(raw);
  await requireCustomer(id.success ? `/reserve/${id.data}` : '/bikes');
  if (!id.success) return <Unavailable />;

  // catalog_bikes leaves out held motorcycles, also for the customer who holds one: that customer
  // sees the motorcycle through the application. Neither has a VIN column.
  const [applications, bike] = await Promise.all([listMyApplications(), getBikeForSale(id.data)]);
  const view = reserveView(id.data, applications, bike !== null);

  if (view.kind === 'unavailable') return <Unavailable />;
  if (view.kind === 'other_open') {
    return (
      <Message title="You already have an open application" action={APPLICATIONS}>
        You applied for the {view.application.bike}. You can apply for one motorcycle at a time.
      </Message>
    );
  }
  if (view.kind === 'reserved') {
    // The application stays Paid when the dealership cancels the reservation later.
    const order = await getMyOrder(view.application.orderId ?? 0);
    if (!order || order.status === 'Cancelled') return <Unavailable />;
    return (
      <Message
        title="You have reserved this motorcycle"
        action={{ href: `/account/orders/${order.id}`, label: 'View reservation' }}
      >
        Your deposit is paid. Follow it as {formatOrderId(order.id)} in My orders.
      </Message>
    );
  }

  const application = view.kind === 'apply' ? null : view.application;
  const modelId = application?.modelId ?? bike?.model_id;
  const price = application ? application.price : (bike?.price ?? null);
  if (price === null) return <Unavailable />;
  const name = application?.bike ?? (bike ? modelLabel(bike.brand, bike.model) : 'Motorcycle');
  const deposit = depositFor(price);
  const imageUrl = application ? application.imageUrl : (bike?.image_url ?? null);

  const specs = [
    { label: 'Year', value: bike?.year ? String(bike.year) : null },
    { label: 'Colour', value: bike?.color },
    { label: 'Engine', value: bike?.engine_cc ? `${bike.engine_cc} cc` : null },
    { label: 'Fuel', value: bike?.fuel_type },
    { label: 'Transmission', value: bike?.transmission },
    { label: 'Warranty', value: bike ? formatWarranty(bike.warranty_months) : null },
  ].filter((s): s is { label: string; value: string } => Boolean(s.value));

  return (
    <>
      <PageIntro
        title="Reserve a motorcycle"
        description="Apply with two documents. When the dealership approves, a deposit reserves the motorcycle for you."
        crumbs={[
          { href: '/', label: 'Home' },
          { href: '/bikes', label: 'Motorcycles' },
          { href: `/bikes/${modelId}`, label: name },
          { label: 'Reserve' },
        ]}
      />
      <div className="container-page grid gap-6 py-6 lg:grid-cols-[1fr_380px] lg:items-start lg:py-8">
        <div className="space-y-6">
          <section aria-labelledby="bike-heading" className="card overflow-hidden sm:flex">
            <div className="relative aspect-[4/3] sm:w-2/5 sm:shrink-0">
              <ProductImage src={imageUrl} alt={name} kind="bike" sizes={RESERVE_IMAGE_SIZES} eager="high" />
            </div>
            <div className="p-5">
              {bike && <p className="text-sm font-medium uppercase tracking-wide text-ink-muted">{bike.brand}</p>}
              <h2 id="bike-heading" className="text-xl font-bold">{name}</h2>
              {specs.length > 0 && (
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  {specs.map((s) => (
                    <div key={s.label}>
                      <dt className="text-ink-muted">{s.label}</dt>
                      <dd className="font-semibold">{s.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </section>

          <section aria-labelledby="how-heading" className="card space-y-3 p-5 text-sm">
            <h2 id="how-heading" className="text-lg font-semibold">How the reservation works</h2>
            <ol className="list-decimal space-y-1.5 pl-5 text-ink-muted">
              <li>
                Apply with a proof of address and a bank statement. The motorcycle is put on hold for you and the
                dealership answers within {RESERVATION_DECISION_DAYS} days.
              </li>
              <li>
                When you are approved, pay a deposit of {BIKE_DEPOSIT_PERCENT}% of the price by card within{' '}
                {RESERVATION_PAY_HOURS} hours. This reserves the motorcycle.
              </li>
              <li>Pay the balance within {RESERVATION_VALID_DAYS} days, online or at the dealership, in one or more payments.</li>
              <li>When everything is paid, choose store pickup or free home delivery.</li>
            </ol>
            <p className="font-medium">For cancellations, please contact the dealership.</p>
          </section>
        </div>

        <aside aria-labelledby="deposit-heading" className="card space-y-4 p-5 lg:sticky lg:top-32">
          <h2 id="deposit-heading" className="text-lg font-semibold">
            {view.kind === 'pay' ? 'Your application is approved' : view.kind === 'pending' ? 'Your application is under review' : 'Your application'}
          </h2>
          {view.kind === 'apply' && view.previous && (
            <p role="status" className="rounded-control bg-bad-soft px-3 py-2.5 text-sm text-bad">
              {view.previous.status === 'Rejected'
                ? `Your last application for this motorcycle was not approved: ${view.previous.rejectionReason ?? 'no reason given'}`
                : 'Your last application for this motorcycle has expired. You can apply again.'}
            </p>
          )}
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">Motorcycle price</dt>
              <dd className="shrink-0 whitespace-nowrap font-semibold">{formatMoney(price)}</dd>
            </div>
            <div className="flex justify-between gap-3 border-t border-line pt-2 text-base">
              <dt className="font-semibold">
                Deposit {view.kind === 'pay' ? 'to pay now' : 'after approval'} ({BIKE_DEPOSIT_PERCENT}%)
              </dt>
              <dd className="shrink-0 whitespace-nowrap font-bold">{formatMoney(deposit)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">Balance after the deposit</dt>
              <dd className="shrink-0 whitespace-nowrap font-semibold">{formatMoney(balanceFor(price, deposit))}</dd>
            </div>
          </dl>
          {view.kind === 'apply' && <ApplicationForm bikeId={id.data} />}
          {view.kind === 'pending' && (
            <>
              <p className="flex gap-2 rounded-control bg-page px-3 py-2.5 text-sm">
                <Clock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent-strong" />
                <span>
                  The motorcycle is on hold for you. The dealership answers by{' '}
                  <strong>{formatDateTimeMauritius(view.application.decideBy)}</strong>. Come back to see the answer: it is
                  not sent by email.
                </span>
              </p>
              <Link href={APPLICATIONS.href} className="btn-dark h-11 w-full">{APPLICATIONS.label}</Link>
            </>
          )}
          {view.kind === 'pay' && (
            <>
              <p className="flex gap-2 rounded-control bg-page px-3 py-2.5 text-sm">
                <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent-strong" />
                <span>
                  Pay before <strong>{formatDateTimeMauritius(view.application.payBy)}</strong>. A payment that completes
                  later is refunded in full and the motorcycle is no longer held.
                </span>
              </p>
              <ReserveForm bikeId={id.data} depositText={formatMoney(deposit)} />
            </>
          )}
          <p className="flex gap-2 text-sm text-ink-muted">
            <Truck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent-strong" />
            <span>Store pickup or free home delivery once everything is paid.</span>
          </p>
          <Link href={`/bikes/${modelId}`} className="link block text-center text-sm">
            Back to the {name}
          </Link>
        </aside>
      </div>
    </>
  );
}
