import type { Metadata } from 'next';
import { DocumentToolbar, ReceiptDocument } from '@/components/orders/OrderDocuments';
import { loadMyOrderDocument } from '@/lib/account/order-documents';

export const metadata: Metadata = {
  title: 'Payment receipt',
  robots: { index: false, follow: false },
};

/** Print-friendly payment receipt of a paid order (the deposit for a reservation). */
export default async function ReceiptPage({ params }: { params: Promise<{ orderId: string }> }) {
  const doc = await loadMyOrderDocument((await params).orderId, 'receipt');
  return (
    <div className="space-y-4">
      <DocumentToolbar orderId={doc.orderId} />
      <ReceiptDocument doc={doc} />
    </div>
  );
}
