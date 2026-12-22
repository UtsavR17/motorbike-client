import 'server-only';

import { toNumber } from '@/lib/format';
import { ORDER_COLUMNS, toOrder, type MyOrder, type MyOrderItem, type OrderRow } from '@/lib/orders/my-order';
import { createClient } from '@/lib/supabase/server';

export type { MyOrder, MyOrderItem, OrderStatus } from '@/lib/orders/my-order';

// Customers read orders only through the my_orders / my_order_items views (RLS-scoped to the
// signed-in customer). Explicit column lists; no audit columns exist in these views, and the
// reservation columns describe the motorcycle without its VIN.

function fail(what: string, code: string | undefined): never {
  console.error(`[orders] ${what} failed: ${code ?? 'unknown'}`);
  throw new Error('Could not load your orders.');
}

export async function listMyOrders(limit?: number): Promise<MyOrder[]> {
  const supabase = await createClient();
  let req = supabase
    .from('my_orders')
    .select(ORDER_COLUMNS)
    .order('order_date', { ascending: false })
    .order('order_id', { ascending: false });
  if (limit) req = req.limit(limit);
  const { data, error } = await req;
  if (error) fail('list', error.code);
  return ((data ?? []) as OrderRow[]).map(toOrder);
}

/** The customer's own order, or null (also null for another customer's id). */
export async function getMyOrder(orderId: number): Promise<MyOrder | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('my_orders').select(ORDER_COLUMNS).eq('order_id', orderId).maybeSingle();
  if (error) fail('read', error.code);
  return data ? toOrder(data as OrderRow) : null;
}

export async function getMyOrderItems(orderId: number): Promise<MyOrderItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('my_order_items')
    .select('order_id,stock_id,description,quantity,unit_price')
    .eq('order_id', orderId)
    .order('stock_id', { ascending: true });
  if (error) fail('items', error.code);
  return (
    (data ?? []) as { stock_id: number; description: string; quantity: number; unit_price: number | string }[]
  ).map((r) => ({
    stockId: r.stock_id,
    description: r.description,
    quantity: r.quantity,
    unitPrice: toNumber(r.unit_price) ?? 0,
  }));
}

/**
 * Ids of the customer's newest cancelled reservations, whose payment pages may still be open.
 * Never throws: an empty list only means those pages close by themselves.
 */
export async function listMyCancelledReservationIds(): Promise<number[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('my_orders')
    .select('order_id')
    .eq('order_type', 'Reservation')
    .eq('status', 'Cancelled')
    .order('order_id', { ascending: false })
    .limit(20);
  if (error) {
    console.error(`[orders] cancelled reservations not read: ${error.code ?? 'unknown'}`);
    return [];
  }
  return ((data ?? []) as { order_id: number }[]).map((r) => r.order_id);
}

/** Cancels the customer's own Pending Payment order. True when it was cancelled. */
export async function cancelMyPendingOrder(orderId: number): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('cancel_my_pending_order', { p_order_id: orderId });
  if (error) {
    console.error(`[orders] cancel failed: ${error.code ?? 'unknown'}`);
    return false;
  }
  return data === true;
}
