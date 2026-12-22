import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { SITE_URL } from '@/lib/auth/config';
import { deliverEmail } from '@/lib/email/mailer';
import type { SendOnceDeps } from '@/lib/email/send-once';
import { isEmailAddress } from '@/lib/email/smtp';
import { composeOrderEmail } from '@/lib/email/compose';
import { confirmationTypeFor, type OrderEmailType } from '@/lib/email/templates';
import { toNumber } from '@/lib/format';
import type { RefundReason } from '@/lib/stripe/refund-reason';
import { toOrder, type MyOrderItem, type OrderRow } from '@/lib/orders/my-order';

// Order email dependencies for the Stripe webhook (Task 55). Part of the webhook module: the
// service-role client is created by route.ts and passed in; nothing else in the app uses it.
// Reads the order, its items and the customer's name and email; writes only the email log.
// The recipient address is never stored in Online_Order_Email and never logged.

const ORDER_COLUMNS =
  'OrderID,OrderDate,Status,FulfilmentMethod,DeliveryStreet,DeliveryTown,DeliveryPostCode,DeliveryPhone,EstimatedDate,TotalAmount,PaidAt,OrderType,ReservedUntil,BikeDescription,BikePrice,CardBrand,CardLast4,ReceiptUrl,RefundedAmount,RefundedAt,Customer_CustomerID';

interface OnlineOrderRow {
  OrderID: number;
  OrderDate: string;
  Status: OrderRow['status'];
  FulfilmentMethod: OrderRow['fulfilment'];
  DeliveryStreet: string | null;
  DeliveryTown: string | null;
  DeliveryPostCode: string | null;
  DeliveryPhone: string | null;
  EstimatedDate: string | null;
  TotalAmount: number | string;
  PaidAt: string | null;
  OrderType: string | null;
  ReservedUntil: string | null;
  BikeDescription: string | null;
  BikePrice: number | string | null;
  CardBrand: string | null;
  CardLast4: string | null;
  ReceiptUrl: string | null;
  RefundedAmount: number | string | null;
  RefundedAt: string | null;
  Customer_CustomerID: number | null;
}

/** The base-table row in the shape of the customer's my_orders view. */
function asViewRow(r: OnlineOrderRow): OrderRow {
  return {
    order_id: r.OrderID,
    order_date: r.OrderDate,
    status: r.Status,
    fulfilment: r.FulfilmentMethod,
    delivery_street: r.DeliveryStreet,
    delivery_town: r.DeliveryTown,
    delivery_post_code: r.DeliveryPostCode,
    delivery_phone: r.DeliveryPhone,
    estimated_date: r.EstimatedDate,
    total: r.TotalAmount,
    paid_at: r.PaidAt,
    order_type: r.OrderType,
    reserved_until: r.ReservedUntil,
    bike_description: r.BikeDescription,
    bike_price: r.BikePrice,
    card_brand: r.CardBrand,
    card_last4: r.CardLast4,
    receipt_url: r.ReceiptUrl,
    refunded_amount: r.RefundedAmount,
    refunded_at: r.RefundedAt,
  };
}

/** The confirmation email type of an order (parts or reservation), read from the order. */
export async function confirmationTypeOf(admin: SupabaseClient, orderId: number): Promise<OrderEmailType> {
  const { data, error } = await admin.from('Online_Order').select('OrderType').eq('OrderID', orderId).maybeSingle();
  if (error || !data) throw new Error('order type unavailable');
  return confirmationTypeFor((data as { OrderType: string | null }).OrderType === 'Reservation' ? 'reservation' : 'parts');
}

/** `refundReason`: why an order that was never paid is refunded (refund email only). */
export function orderEmailDeps(admin: SupabaseClient, log: SendOnceDeps['log'], refundReason?: RefundReason): SendOnceDeps {
  return {
    log,

    async claim(orderId, type) {
      const { data, error } = await admin
        .from('Online_Order_Email')
        .upsert(
          { Online_Order_OrderID: orderId, EmailType: type },
          { onConflict: 'Online_Order_OrderID,EmailType', ignoreDuplicates: true },
        )
        .select('EmailID');
      if (error) throw new Error(`email claim failed: ${error.code ?? 'unknown'}`);
      const rows = (data ?? []) as { EmailID: number }[];
      return rows.length > 0 ? rows[0].EmailID : null;
    },

    async prepare(orderId, type) {
      const order = await admin.from('Online_Order').select(ORDER_COLUMNS).eq('OrderID', orderId).maybeSingle();
      if (order.error || !order.data) return { error: 'order_unavailable' };
      const row = order.data as unknown as OnlineOrderRow;
      const view = toOrder(asViewRow(row));
      // A confirmation only ever describes a paid order (paid_at is set by finalize_online_order);
      // a refund email only a refund the webhook has recorded.
      if (type === 'refund_issued' ? !(view.refundedAmount > 0) : !view.paidAt) return { error: 'order_unavailable' };
      if (!row.Customer_CustomerID) return { error: 'no_recipient' };

      const customer = await admin
        .from('Customer')
        .select('FirstName,LastName,Email')
        .eq('CustomerID', row.Customer_CustomerID)
        .maybeSingle();
      if (customer.error || !customer.data) return { error: 'no_recipient' };
      const c = customer.data as { FirstName: string | null; LastName: string | null; Email: string | null };
      if (!isEmailAddress(c.Email)) return { error: 'no_recipient' };

      let items: MyOrderItem[] = [];
      if (view.orderType !== 'Reservation') {
        const res = await admin
          .from('Online_Order_Item')
          .select('Stock_Stock_ID,ItemDescription,Quantity,UnitPrice')
          .eq('Online_Order_OrderID', orderId)
          .order('Stock_Stock_ID', { ascending: true });
        if (res.error) return { error: 'order_unavailable' };
        items = ((res.data ?? []) as { Stock_Stock_ID: number; ItemDescription: string; Quantity: number; UnitPrice: number | string }[]).map(
          (i) => ({ stockId: i.Stock_Stock_ID, description: i.ItemDescription, quantity: i.Quantity, unitPrice: toNumber(i.UnitPrice) ?? 0 }),
        );
      }

      const buyer = { firstName: c.FirstName ?? '', lastName: c.LastName ?? '', email: c.Email };
      const composed = composeOrderEmail(type, view, items, buyer, SITE_URL, refundReason);
      if ('error' in composed) return composed;
      return { to: c.Email, message: composed.message };
    },

    deliver: deliverEmail,

    async record(emailId, result, attempts) {
      const tries = Math.min(Math.max(Math.trunc(attempts), 1), 10);
      const row = result.ok
        ? { Status: 'sent', SentAt: new Date().toISOString(), LastError: null, Attempts: tries }
        : { Status: 'failed', LastError: result.code.slice(0, 60), Attempts: tries };
      const { error } = await admin.from('Online_Order_Email').update(row).eq('EmailID', emailId);
      if (error) throw new Error(`email record failed: ${error.code ?? 'unknown'}`);
    },
  };
}
