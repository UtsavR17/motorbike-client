// The customer's view of an order (my_orders) and its mapper. Pure, so the mapper is unit
// tested; lib/account/orders.ts does the reading. Explicit column list: the first 15 columns
// are unchanged since Task 41, the last 5 (card, receipt and refund details) come from the
// Task 54 phase 2 SQL and are written only by the Stripe webhook.

import { toNumber } from '@/lib/format';
import { orderTypeOf, type OrderType } from '@/lib/orders/status';

export type OrderStatus =
  | 'Pending Payment'
  | 'Paid'
  | 'Processing'
  | 'Ready for Pickup'
  | 'Out for Delivery'
  | 'Completed'
  | 'Cancelled';

export interface MyOrder {
  id: number;
  date: string;
  status: OrderStatus;
  fulfilment: 'Delivery' | 'Pickup';
  street: string | null;
  town: string | null;
  postCode: string | null;
  phone: string | null;
  estimatedDate: string | null;
  /** For a reservation: the deposit. */
  total: number;
  paidAt: string | null;
  orderType: OrderType;
  /** Reservations only: visit-by date set when the deposit is paid. */
  reservedUntil: string | null;
  bikeDescription: string | null;
  bikePrice: number | null;
  /** Card brand as Stripe names it ("visa"), or null when not recorded. */
  cardBrand: string | null;
  cardLast4: string | null;
  /** Stripe-hosted receipt page (the link expires after 30 days). */
  receiptUrl: string | null;
  /** Total refunded so far in MUR (0 when none). */
  refundedAmount: number;
  refundedAt: string | null;
}

export interface MyOrderItem {
  stockId: number;
  description: string;
  quantity: number;
  unitPrice: number;
}

// One literal (not a concatenation), so supabase-js can type the selected columns.
export const ORDER_COLUMNS =
  'order_id,order_date,status,fulfilment,delivery_street,delivery_town,delivery_post_code,delivery_phone,estimated_date,total,paid_at,order_type,reserved_until,bike_description,bike_price,card_brand,card_last4,receipt_url,refunded_amount,refunded_at';

export interface OrderRow {
  order_id: number;
  order_date: string;
  status: OrderStatus;
  fulfilment: 'Delivery' | 'Pickup';
  delivery_street: string | null;
  delivery_town: string | null;
  delivery_post_code: string | null;
  delivery_phone: string | null;
  estimated_date: string | null;
  total: number | string;
  paid_at: string | null;
  order_type: string | null;
  reserved_until: string | null;
  bike_description: string | null;
  bike_price: number | string | null;
  card_brand: string | null;
  card_last4: string | null;
  receipt_url: string | null;
  refunded_amount: number | string | null;
  refunded_at: string | null;
}

export function toOrder(r: OrderRow): MyOrder {
  return {
    id: r.order_id,
    date: r.order_date,
    status: r.status,
    fulfilment: r.fulfilment,
    street: r.delivery_street,
    town: r.delivery_town,
    postCode: r.delivery_post_code,
    phone: r.delivery_phone,
    estimatedDate: r.estimated_date,
    total: toNumber(r.total) ?? 0,
    paidAt: r.paid_at,
    orderType: orderTypeOf(r.order_type),
    reservedUntil: r.reserved_until,
    bikeDescription: r.bike_description,
    bikePrice: toNumber(r.bike_price),
    cardBrand: r.card_brand ?? null,
    cardLast4: r.card_last4 ?? null,
    receiptUrl: r.receipt_url ?? null,
    refundedAmount: toNumber(r.refunded_amount) ?? 0,
    refundedAt: r.refunded_at ?? null,
  };
}
