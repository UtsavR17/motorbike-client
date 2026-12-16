import Link from 'next/link';
import { FileText, Receipt } from 'lucide-react';
import type { MyOrder } from '@/lib/account/orders';
import { formatDateTimeMauritius } from '@/lib/format';
import { paidByText, paymentStatusOf, refundLineOf } from '@/lib/orders/documents';

/**
 * Payment status and method of an order, its refund (as recorded by the Stripe webhook), and
 * the invoice and receipt links, which exist only once the order is paid (paid_at).
 */
export function PaymentSummary({ order }: { order: MyOrder }) {
  const method = paidByText(order);
  const refund = refundLineOf(order);
  const paidOn = formatDateTimeMauritius(order.paidAt);
  return (
    <section aria-labelledby="payment-heading" className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="payment-heading" className="font-semibold">Payment</h2>
          <dl className="mt-3 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-ink-muted">Payment status</dt>
              <dd className="font-semibold">{paymentStatusOf(order)}</dd>
            </div>
            {method && (
              <div>
                <dt className="text-ink-muted">Payment method</dt>
                <dd className="font-semibold">{method}</dd>
              </div>
            )}
            {paidOn && (
              <div>
                <dt className="text-ink-muted">Paid on (Mauritius time)</dt>
                <dd className="font-semibold">{paidOn}</dd>
              </div>
            )}
            {refund && (
              <div>
                <dt className="text-ink-muted">Refund</dt>
                <dd className="font-semibold text-bad">{refund}</dd>
              </div>
            )}
          </dl>
        </div>
        {order.paidAt && (
          <div className="flex flex-wrap gap-2">
            <Link href={`/account/orders/${order.id}/invoice`} className="btn-outline h-10">
              <FileText aria-hidden="true" className="h-4 w-4" />
              View invoice
            </Link>
            <Link href={`/account/orders/${order.id}/receipt`} className="btn-outline h-10">
              <Receipt aria-hidden="true" className="h-4 w-4" />
              View receipt
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
