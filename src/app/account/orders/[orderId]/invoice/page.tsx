import type { Metadata } from 'next';
import { DocumentToolbar, InvoiceDocument } from '@/components/orders/OrderDocuments';
import { loadMyOrderDocument } from '@/lib/account/order-documents';

export const metadata: Metadata = {
  title: 'Invoice',
  robots: { index: false, follow: false },
};

/** Print-friendly invoice of a paid order (deposit invoice for a reservation). */
export default async function InvoicePage({ params }: { params: Promise<{ orderId: string }> }) {
  const doc = await loadMyOrderDocument((await params).orderId, 'invoice');
  return (
    <div className="space-y-4">
      <DocumentToolbar orderId={doc.orderId} />
      <InvoiceDocument doc={doc} />
    </div>
  );
}
