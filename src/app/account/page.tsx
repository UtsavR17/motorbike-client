import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight, Bike, Building2, CalendarClock, Package, ShieldCheck, UserRound, UserRoundPlus } from 'lucide-react';
import { AppointmentStatusBadge } from '@/components/appointments/AppointmentStatusBadge';
import { OrderStatusBadge } from '@/components/orders/OrderStatusBadge';
import { listMyAppointments } from '@/lib/account/appointments';
import { listMyOrders } from '@/lib/account/orders';
import { listMyApplications } from '@/lib/account/reservations';
import { listMySupplierApplications } from '@/lib/account/supplierApplications';
import { appointmentStart, isUpcoming, slotLabel } from '@/lib/appointments/time';
import { formatDate, formatDateTimeMauritius, formatMoney, formatOrderId } from '@/lib/format';
import { orderTypeLabel } from '@/lib/orders/status';
import { Notice } from '@/components/forms/FormMessage';
import { noticeText } from '@/lib/account/notices';
import { displayName, getCustomerOrNull, requireUser } from '@/lib/auth/session';
import type { SearchParams } from '@/lib/params';
import { openApplication } from '@/lib/reservation/application';

export const metadata: Metadata = { title: 'My account' };

const SUPPLIER_STATUS_TEXT: Record<string, string> = {
  Pending: 'under review',
  Approved: 'approved, you can sign in to the Supplier Portal',
  Rejected: 'not approved',
};

/** The latest supplier application, or null; a lookup problem must not break the overview. */
async function latestSupplierApplication() {
  try {
    return (await listMySupplierApplications())[0] ?? null;
  } catch {
    return null;
  }
}

/** An approved application waiting for its deposit; a lookup problem must not break the overview. */
async function approvedApplication() {
  try {
    const open = openApplication(await listMyApplications());
    return open?.status === 'Approved' ? open : null;
  } catch {
    return null;
  }
}

const QUICK_LINKS = [
  { href: '/account/profile', label: 'Profile', text: 'Your name, phone and address.', Icon: UserRound },
  { href: '/account/garage', label: 'Garage', text: 'Your bikes, and parts that fit them.', Icon: Bike },
  { href: '/account/security', label: 'Security', text: 'Change your password.', Icon: ShieldCheck },
];

export default async function AccountPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser('/account');
  const customer = await getCustomerOrNull();
  const notice = noticeText((await searchParams).notice);
  const latestApplication = await latestSupplierApplication();
  const approved = customer ? await approvedApplication() : null;
  const recentOrders = customer ? await listMyOrders(3) : [];
  const now = new Date();
  const nextAppointment = customer
    ? (await listMyAppointments())
        .filter((a) => isUpcoming(a.date, a.time, a.status, now))
        .sort((a, b) => appointmentStart(a.date, a.time).getTime() - appointmentStart(b.date, b.time).getTime())[0]
    : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Hello, {displayName(user, customer)}</h1>
        <p className="mt-1 text-ink-muted">Manage your details, your bikes and your sign-in.</p>
      </div>

      {notice && <Notice>{notice}</Notice>}

      {approved && (
        <Notice>
          Your application for the {approved.bike} is approved. Pay the deposit before{' '}
          {formatDateTimeMauritius(approved.payBy)}.{' '}
          <Link href={`/reserve/${approved.bikeId}`} className="underline underline-offset-2">Pay the deposit</Link>
        </Notice>
      )}

      {!customer && (
        <section aria-labelledby="complete-heading" className="rounded-card border-2 border-accent bg-accent-soft p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-3">
              <UserRoundPlus aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-accent-strong" />
              <div>
                <h2 id="complete-heading" className="font-semibold">Complete your profile</h2>
                <p className="text-sm text-ink-muted">
                  Add your contact details to use your garage. If you have visited us before, we will link your
                  existing customer record.
                </p>
              </div>
            </div>
            <Link href="/account/profile/complete" className="btn-primary h-11 shrink-0">
              Complete profile
            </Link>
          </div>
        </section>
      )}

      {customer && (
        <section aria-labelledby="summary-heading" className="card p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 id="summary-heading" className="font-semibold">Your profile</h2>
            <Link href="/account/profile" className="link text-sm">Edit</Link>
          </div>
          <dl className="mt-3 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-ink-muted">Name</dt>
              <dd className="font-medium">{customer.firstName} {customer.lastName}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Email</dt>
              <dd className="font-medium break-all">{customer.email}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Phone</dt>
              <dd className="font-medium">{customer.phone}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Address</dt>
              <dd className="font-medium">
                {[customer.homeNumber, customer.street, customer.town, customer.postCode].filter(Boolean).join(', ')}
              </dd>
            </div>
          </dl>
        </section>
      )}

      <section aria-labelledby="links-heading">
        <h2 id="links-heading" className="sr-only">Quick links</h2>
        <ul className="grid gap-4 sm:grid-cols-3">
          {QUICK_LINKS.map(({ href, label, text, Icon }) => (
            <li key={href}>
              <Link href={href} className="card group flex h-full flex-col gap-2 p-5 transition-colors hover:border-ink">
                <Icon aria-hidden="true" className="h-6 w-6 text-accent-strong" />
                <span className="flex items-center gap-1 font-semibold">
                  {label}
                  <ArrowRight aria-hidden="true" className="h-4 w-4 opacity-60 group-hover:opacity-100" />
                </span>
                <span className="text-sm text-ink-muted">{text}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {customer && (
        <section aria-labelledby="orders-heading" className="card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="orders-heading" className="flex items-center gap-2 font-semibold">
              <Package aria-hidden="true" className="h-5 w-5 text-accent-strong" />
              Recent orders
            </h2>
            <Link href="/account/orders" className="link text-sm">View all orders</Link>
          </div>
          {recentOrders.length === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">
              No orders yet. <Link href="/parts" className="link">Browse parts</Link>
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {recentOrders.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <span>
                    <Link href={`/account/orders/${o.id}`} className="font-semibold hover:text-accent-strong hover:underline">
                      {formatOrderId(o.id)}
                    </Link>
                    <span className="block text-xs text-ink-muted">{orderTypeLabel(o.orderType)}</span>
                  </span>
                  <span className="text-ink-muted">{formatDate(o.date)}</span>
                  <span className="font-semibold">{formatMoney(o.total)}</span>
                  <OrderStatusBadge status={o.status} orderType={o.orderType} fulfilment={o.fulfilment} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {customer && (
        <section aria-labelledby="appointments-heading" className="card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="appointments-heading" className="flex items-center gap-2 font-semibold">
              <CalendarClock aria-hidden="true" className="h-5 w-5 text-accent-strong" />
              Next appointment
            </h2>
            <Link href="/account/appointments" className="link text-sm">View all appointments</Link>
          </div>
          {nextAppointment ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
              <div>
                <Link
                  href={`/account/appointments/${nextAppointment.id}`}
                  className="font-semibold hover:text-accent-strong hover:underline"
                >
                  {formatDate(nextAppointment.date)}, {slotLabel(nextAppointment.time)}
                </Link>
                <p className="text-ink-muted">
                  {nextAppointment.type} for {nextAppointment.bikeLabel ?? 'your motorcycle'}
                  {nextAppointment.registration ? ` (${nextAppointment.registration})` : ''}
                </p>
              </div>
              <AppointmentStatusBadge status={nextAppointment.status} />
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
              <p className="text-ink-muted">No upcoming appointments. Book a service for one of your bikes.</p>
              <Link href="/book" className="btn-primary h-10">Book a service</Link>
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="supplier-heading" className="card flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-3">
          <Building2 aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-accent-strong" />
          <div>
            <h2 id="supplier-heading" className="font-semibold">Become a supplier</h2>
            <p className="text-sm text-ink-muted">
              {latestApplication
                ? `Your supplier application: ${SUPPLIER_STATUS_TEXT[latestApplication.status] ?? latestApplication.status}.`
                : 'Supply motorcycles or spare parts to the dealership.'}
            </p>
          </div>
        </div>
        <Link href="/account/supplier-application" className="btn-outline h-10 shrink-0">
          {latestApplication ? 'View application' : 'Apply now'}
        </Link>
      </section>
    </div>
  );
}
