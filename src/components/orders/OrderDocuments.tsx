import Link from 'next/link';
import type { ReactNode } from 'react';
import { ExternalLink, Receipt } from 'lucide-react';
import { SHOP_NAME } from '@/config/shop';
import { formatAmount } from '@/lib/format';
import type { OrderDocument } from '@/lib/orders/documents';
import { PrintButton } from './PrintButton';

// Invoice and receipt layouts (Task 55). Server components fed by the pure document model
// (lib/orders/documents.ts). The article carries data-print-document: globals.css prints it
// alone on an A4 page, without the site header, footer or account menu.

/** Back link and the print button, hidden when printing. */
export function DocumentToolbar({ orderId, children }: { orderId: number; children?: ReactNode }) {
  return (
    <div className="print-hide flex flex-wrap items-center justify-between gap-3">
      <Link href={`/account/orders/${orderId}`} className="link text-sm">Back to the order</Link>
      <div className="flex flex-wrap gap-3">
        {children}
        <PrintButton />
      </div>
    </div>
  );
}

function SellerHeader({ doc, title, children }: { doc: OrderDocument; title: string; children: ReactNode }) {
  return (
    <header className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <p className="text-2xl font-bold tracking-tight text-ink">{SHOP_NAME}</p>
        <p className="mt-1 text-sm font-medium">{doc.seller.name}</p>
        <address className="text-sm not-italic text-ink-muted">
          {doc.seller.lines.map((line) => (
            <span key={line} className="block">{line}</span>
          ))}
          <span className="block">BRN {doc.seller.brn}</span>
        </address>
      </div>
      <div className="sm:text-right">
        <h1 className="text-xl font-bold uppercase tracking-wide text-ink">{title}</h1>
        <dl className="mt-2 space-y-0.5 text-sm">{children}</dl>
      </div>
    </header>
  );
}

function Meta({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div className="flex gap-2 sm:justify-end">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}

function Banners({ doc }: { doc: OrderDocument }) {
  if (doc.banners.length === 0) return null;
  return (
    <div role="status" className="rounded-control border border-bad/30 bg-bad-soft px-4 py-3 text-sm font-semibold text-bad">
      {doc.banners.join('. ')}.
    </div>
  );
}

function Frame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <article data-print-document aria-label={label} className="card overflow-hidden bg-card">
      <div aria-hidden="true" className="h-1.5 bg-accent" />
      <div className="space-y-6 p-5 sm:p-8">{children}</div>
    </article>
  );
}

export function InvoiceDocument({ doc }: { doc: OrderDocument }) {
  const r = doc.reservation;
  return (
    <Frame label={`${doc.invoiceTitle} ${doc.invoiceNumber}`}>
      <SellerHeader doc={doc} title={doc.invoiceTitle}>
        <Meta label="Invoice number" value={doc.invoiceNumber} />
        <Meta label="Invoice date" value={doc.issueDate} />
        <Meta label="Order reference" value={doc.orderRef} />
        <Meta label="Order placed" value={doc.placedOn} />
      </SellerHeader>

      <Banners doc={doc} />

      <div className="grid gap-4 border-y border-line py-4 text-sm sm:grid-cols-2">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Billed to</h2>
          <p className="mt-1 font-semibold">{doc.buyer.name}</p>
          {doc.buyer.lines.map((line) => (
            <p key={line} className="text-ink-muted">{line}</p>
          ))}
        </div>
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Fulfilment</h2>
          <p className="mt-1">{doc.fulfilment}</p>
        </div>
      </div>

      <table className="w-full text-left text-sm">
        <caption className="sr-only">Invoice lines</caption>
        <thead className="border-b-2 border-ink text-ink">
          <tr>
            <th scope="col" className="py-2 pr-3 font-semibold">Description</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">Qty</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">Unit price</th>
            <th scope="col" className="py-2 pl-3 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {doc.lines.map((line, i) => (
            <tr key={`${line.description}-${i}`}>
              <td className="py-2 pr-3">{line.description}</td>
              <td className="px-3 py-2 text-right">{line.quantity}</td>
              <td className="px-3 py-2 text-right">{formatAmount(line.unitPrice)}</td>
              <td className="py-2 pl-3 text-right">{formatAmount(line.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-line">
          <tr>
            <th scope="row" colSpan={3} className="pt-3 pr-3 text-right font-medium text-ink-muted">Subtotal</th>
            <td className="pt-3 pl-3 text-right">{formatAmount(doc.subtotal)}</td>
          </tr>
          {doc.delivery && (
            <tr>
              <th scope="row" colSpan={3} className="pt-1 pr-3 text-right font-medium text-ink-muted">{doc.delivery.label}</th>
              <td className="pt-1 pl-3 text-right">{doc.delivery.text}</td>
            </tr>
          )}
          <tr>
            <th scope="row" colSpan={3} className="pt-2 pr-3 text-right text-base font-bold">
              {r ? 'Deposit total' : 'Total'}
            </th>
            <td className="pt-2 pl-3 text-right text-base font-bold">{formatAmount(doc.total)}</td>
          </tr>
        </tfoot>
      </table>

      {r && (
        <dl className="grid gap-x-6 gap-y-2 rounded-control bg-page p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-ink-muted">Motorcycle</dt>
            <dd className="font-semibold">{r.bikeDescription}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">Full price</dt>
            <dd className="font-semibold">{r.bikePrice === null ? 'Confirmed at the dealership' : formatAmount(r.bikePrice)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">Deposit paid ({r.depositPercent}%)</dt>
            <dd className="font-semibold">{formatAmount(r.deposit)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">Balance due at the dealership</dt>
            <dd className="font-semibold">{r.balance === null ? 'Confirmed at the dealership' : formatAmount(r.balance)}</dd>
          </div>
          {r.visitBy && (
            <div>
              <dt className="text-ink-muted">Visit the dealership by</dt>
              <dd className="font-semibold">{r.visitBy}</dd>
            </div>
          )}
        </dl>
      )}

      <div className="space-y-1 text-sm">
        {doc.paid && (
          <p>
            <span className="font-semibold">Paid</span> on {doc.paidAtText ?? doc.issueDate}. {doc.paidBy}.
          </p>
        )}
        {doc.refundLine && <p className="font-semibold text-bad">{doc.refundLine}.</p>}
      </div>

      <footer className="space-y-1 border-t border-line pt-4 text-xs text-ink-muted">
        {doc.notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
        <p>Thank you for shopping with {SHOP_NAME}.</p>
      </footer>
    </Frame>
  );
}

export function ReceiptDocument({ doc }: { doc: OrderDocument }) {
  const r = doc.reservation;
  return (
    <Frame label={`Payment receipt for ${doc.orderRef}`}>
      <SellerHeader doc={doc} title="Payment receipt">
        <Meta label="Order reference" value={doc.orderRef} />
        <Meta label="Invoice number" value={doc.invoiceNumber} />
        <Meta label="Paid on" value={doc.paidAtText} />
      </SellerHeader>

      <Banners doc={doc} />

      <div className="flex flex-col items-start gap-1 rounded-control bg-page p-5">
        <p className="text-sm text-ink-muted">{r ? 'Deposit received' : 'Amount paid'}</p>
        <p className="text-3xl font-bold tracking-tight">{formatAmount(doc.total)}</p>
        <p className="text-sm text-ink-muted">Received from {doc.buyer.name}</p>
      </div>

      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-ink-muted">Payment date and time (Mauritius)</dt>
          <dd className="font-semibold">{doc.paidAtText ?? 'Not recorded'}</dd>
        </div>
        <div>
          <dt className="text-ink-muted">Payment method</dt>
          <dd className="font-semibold">{doc.paidBy}</dd>
        </div>
        <div>
          <dt className="text-ink-muted">For</dt>
          <dd className="font-semibold">
            {r ? `Deposit (${r.depositPercent}%) for ${r.bikeDescription}` : `${doc.invoiceTitle} ${doc.invoiceNumber}`}
          </dd>
        </div>
        <div>
          <dt className="text-ink-muted">Payment status</dt>
          <dd className="font-semibold">{doc.paymentStatus}</dd>
        </div>
        {doc.refundLine && (
          <div className="sm:col-span-2">
            <dt className="text-ink-muted">Refund</dt>
            <dd className="font-semibold text-bad">{doc.refundLine}</dd>
          </div>
        )}
        {r && (
          <div className="sm:col-span-2">
            <dt className="text-ink-muted">Balance</dt>
            <dd className="font-semibold">
              {r.balance === null
                ? 'The balance is confirmed at the dealership.'
                : `Balance of ${formatAmount(r.balance)} payable at the dealership${r.visitBy ? ` by ${r.visitBy}` : ''}.`}
            </dd>
          </div>
        )}
      </dl>

      {doc.receiptUrl && (
        <div className="print-hide rounded-control border border-line p-4 text-sm">
          <a href={doc.receiptUrl} target="_blank" rel="noopener noreferrer" className="link inline-flex items-center gap-1.5">
            <Receipt aria-hidden="true" className="h-4 w-4" />
            View the Stripe receipt
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
          <p className="mt-1 text-ink-muted">
            Stripe&apos;s receipt link expires after 30 days. This receipt page stays available in your account.
          </p>
        </div>
      )}

      <footer className="space-y-1 border-t border-line pt-4 text-xs text-ink-muted">
        <p>This receipt confirms a payment made online by card through Stripe. {doc.seller.vatNote}</p>
        <p>Thank you for shopping with {SHOP_NAME}.</p>
      </footer>
    </Frame>
  );
}
