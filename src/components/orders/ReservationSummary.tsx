import { CalendarClock, Store, TriangleAlert, Truck } from 'lucide-react';
import { BillPaymentForm } from '@/components/appointments/BillPaymentForm';
import { HandoverForm } from '@/components/reservation/HandoverForm';
import { BIKE_DEPOSIT_PERCENT } from '@/config/shop';
import type { MyOrder } from '@/lib/account/orders';
import { payReservationBalanceAction } from '@/lib/actions/reservationBill';
import { canPayOnline } from '@/lib/appointments/bill';
import type { Customer } from '@/lib/auth/session';
import { balanceFor, isReservationExpired, mauritiusDateOf } from '@/lib/commerce/reservation';
import { formatDate, formatMoney } from '@/lib/format';
import type { ReservationBill } from '@/lib/reservation/bill';
import { canChooseHandover } from '@/lib/reservation/handover';

/** Visit-by date of a reservation, formatted ("14 Oct 2026"); null until the deposit is paid. */
export function reservedUntilText(order: MyOrder): string | null {
  return formatDate(mauritiusDateOf(order.reservedUntil));
}

/** Price minus deposit, whatever was paid since; null when the price is unknown. */
export function reservationBalance(order: MyOrder): number | null {
  if (order.bikePrice === null) return null;
  const balance = balanceFor(order.bikePrice, order.total);
  return Number.isFinite(balance) ? balance : null;
}

/** Motorcycle, price, deposit, balance and visit-by date. Never the VIN (not in my_orders). */
export function ReservationDetails({ order, paidInFull = false }: { order: MyOrder; paidInFull?: boolean }) {
  const balance = reservationBalance(order);
  const until = reservedUntilText(order);
  return (
    <section aria-labelledby="reservation-heading" className="card p-5">
      <h2 id="reservation-heading" className="font-semibold">Reserved motorcycle</h2>
      <p className="mt-1 text-lg font-bold">{order.bikeDescription ?? 'Motorcycle'}</p>
      <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-ink-muted">Motorcycle price</dt>
          <dd className="font-semibold">{formatMoney(order.bikePrice)}</dd>
        </div>
        <div>
          <dt className="text-ink-muted">Deposit ({BIKE_DEPOSIT_PERCENT}%)</dt>
          <dd className="font-semibold">{formatMoney(order.total)}</dd>
        </div>
        <div>
          <dt className="text-ink-muted">Balance after the deposit</dt>
          <dd className="font-semibold">{balance === null ? 'Confirmed at the dealership' : formatMoney(balance)}</dd>
        </div>
        {until && (order.status === 'Paid' || order.status === 'Completed') && (
          <div>
            <dt className="text-ink-muted">Reserved until</dt>
            <dd className="font-semibold">{until}</dd>
          </div>
        )}
      </dl>
      {order.status === 'Paid' && until && !paidInFull && !isReservationExpired(order) && (
        <p className="mt-4 flex gap-2 rounded-control bg-page px-3 py-2.5 text-sm">
          <CalendarClock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent-strong" />
          <span>
            Pay the balance online or at the dealership by <strong>{until}</strong>.
          </span>
        </p>
      )}
    </section>
  );
}

/** What was paid and what is left, from get_my_reservation_bill, with the payment form. */
export function ReservationBalance({ bill }: { bill: ReservationBill }) {
  return (
    <section aria-labelledby="balance-heading" className="card p-5">
      <h2 id="balance-heading" className="font-semibold">Balance</h2>
      <dl className="mt-3 space-y-2 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-ink-muted">Motorcycle price</dt>
          <dd className="font-semibold">{formatMoney(bill.total)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-ink-muted">Amount paid</dt>
          <dd className="font-semibold">{formatMoney(bill.paid)}</dd>
        </div>
        <div className="flex justify-between gap-3 border-t border-line pt-2 text-base">
          <dt className="font-semibold">Balance due</dt>
          <dd className="font-bold">{formatMoney(bill.balance)}</dd>
        </div>
      </dl>
      {bill.payments.length > 0 && (
        <div className="mt-4 border-t border-line pt-4 text-sm">
          <h3 className="font-semibold">Payments received</h3>
          <ul className="mt-2 space-y-1.5">
            {bill.payments.map((p, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span className="text-ink-muted">
                  {formatDate(p.date) ?? p.date}, {p.type.toLowerCase()} ({p.method.toLowerCase()})
                </span>
                <span className="font-semibold">{formatMoney(p.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {canPayOnline(bill) ? (
        <BillPaymentForm pay={payReservationBalanceAction} idField="orderId" id={bill.orderId} balance={bill.balance} minAmount={bill.minAmount} />
      ) : (
        <p className="mt-3 text-sm text-ink-muted">
          {bill.balance <= 0 ? 'Nothing left to pay.' : 'Please contact the dealership about this balance.'}
        </p>
      )}
    </section>
  );
}

/** Shown on a paid reservation whose visit-by date has passed. */
export function ReservationExpiredNotice() {
  return (
    <div role="status" className="flex gap-3 rounded-control bg-warn-soft px-4 py-3 text-sm font-medium text-warn">
      <TriangleAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
      <span>
        This reservation has passed its &quot;Reserved until&quot; date. Pay the balance now or contact the dealership.
      </span>
    </div>
  );
}

/** Store pickup or home delivery: a promise until the balance is paid, then a choice, then a fact. */
export function ReservationHandover({
  order,
  bill,
  customer,
}: {
  order: MyOrder;
  bill: ReservationBill | null;
  customer: Customer;
}) {
  const delivery = order.fulfilment === 'Delivery';
  if (canChooseHandover(order, bill)) {
    return (
      <section aria-labelledby="handover-heading" className="card p-5">
        <h2 id="handover-heading" className="font-semibold">Pickup or delivery</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Your motorcycle is paid in full. {delivery ? 'Home delivery' : 'Store pickup'} is selected now; you can change
          this until the handover.
        </p>
        <HandoverForm
          key={`${order.fulfilment}-${order.street}-${order.town}-${order.postCode}-${order.phone}`}
          orderId={order.id}
          defaults={
            delivery
              ? { fulfilment: 'Delivery', street: order.street ?? '', town: order.town ?? '', postCode: order.postCode ?? '', phone: order.phone ?? '' }
              : {
                  fulfilment: 'Pickup',
                  street: [customer.homeNumber, customer.street].filter(Boolean).join(' ').slice(0, 50),
                  town: customer.town,
                  postCode: customer.postCode ?? '',
                  phone: customer.phone,
                }
          }
        />
      </section>
    );
  }
  const Icon = delivery ? Truck : Store;
  const completed = order.status === 'Completed';
  return (
    <div className="card flex gap-3 p-4 text-sm">
      <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-accent-strong" />
      <div>
        <p className="font-semibold">
          {completed ? (delivery ? 'Delivered to your home' : 'Collected at the dealership') : 'Store pickup or free home delivery'}
        </p>
        <p className="text-ink-muted">
          {completed
            ? delivery
              ? `${[order.street, order.town, order.postCode].filter(Boolean).join(', ')}${order.phone ? ` (phone ${order.phone})` : ''}`
              : 'The paperwork, registration and handover check were completed with you.'
            : 'You choose here once the balance is paid. For cancellations, please contact the dealership.'}
        </p>
      </div>
    </div>
  );
}
