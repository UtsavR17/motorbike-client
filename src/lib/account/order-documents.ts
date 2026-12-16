import 'server-only';

import { notFound } from 'next/navigation';
import { getMyOrder, getMyOrderItems } from '@/lib/account/orders';
import { requireCustomer } from '@/lib/auth/session';
import { orderIdSchema } from '@/lib/checkout/validation';
import { buildOrderDocument, type OrderDocument } from '@/lib/orders/documents';

/**
 * The signed-in customer's invoice or receipt model. Reads only the customer's own my_orders
 * and my_order_items rows with the per-request client (RLS). Another customer's order, an
 * unknown id and an order that is not paid (no paid_at) are all a 404.
 */
export async function loadMyOrderDocument(rawId: string, page: 'invoice' | 'receipt'): Promise<OrderDocument> {
  const parsed = orderIdSchema.safeParse(rawId);
  const { customer } = await requireCustomer(parsed.success ? `/account/orders/${parsed.data}/${page}` : '/account/orders');
  if (!parsed.success) notFound();
  const order = await getMyOrder(parsed.data);
  if (!order || !order.paidAt) notFound();
  const items = order.orderType === 'Reservation' ? [] : await getMyOrderItems(order.id);
  return buildOrderDocument(order, items, customer);
}
