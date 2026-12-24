import { after, NextResponse, type NextRequest } from 'next/server';
import { currencyConfig, expectedChargeMinor, toMinorUnits } from '@/lib/commerce/money';
import { toNumber } from '@/lib/format';
import { BILL_RECORDED, BILL_STATUS_KEY } from '@/lib/stripe/bill-session';
import type { BillDeps } from '@/lib/stripe/bill-webhook';
import { chargeDetailsFrom, chargeDetailsUpdate, hasChargeDetails } from '@/lib/stripe/charge-details';
import { REFUND_REASON_KEY, refundReasonFrom } from '@/lib/stripe/refund-reason';
import { getStripe } from '@/lib/stripe/server';
import {
  handleStripeWebhook,
  unverifiedEventIds,
  type FinalizeResult,
  type WebhookDeps,
} from '@/lib/stripe/webhook-router';
import { createAdminClient } from '@/lib/supabase/admin';
import { failureFields, sendOrderEmailOnce } from '@/lib/email/send-once';
import { errorDetail } from '@/lib/email/smtp';
import { sendBillEmail } from './bill-email';
import { confirmationTypeOf, orderEmailDeps } from './order-email';

// Stripe webhook: the only place that confirms payment. Node runtime for the Stripe SDK.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Seconds the function may run on Vercel. The order email is sent with after(), which shares
// this limit; its worst case (DNS and connect timeouts, a 2 second wait, one retry) is about
// 62 seconds. 120 is within every Vercel plan's Fluid compute maximum (300 on Hobby).
export const maxDuration = 120;

function deps(): WebhookDeps {
  const stripe = getStripe();
  const admin = createAdminClient();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not set.');
  const config = currencyConfig();

  return {
    currency: config.currency,
    constructEvent: (raw, signature) => stripe.webhooks.constructEvent(raw, signature, secret),

    async expectedAmountMinor(orderId) {
      // Parts orders: sum of their items. Reservations: no items, the deposit is TotalAmount.
      const order = await admin
        .from('Online_Order')
        .select('OrderType,TotalAmount')
        .eq('OrderID', orderId)
        .maybeSingle();
      if (order.error) throw new Error(`order read failed: ${order.error.code ?? 'unknown'}`);
      const { data, error } = await admin
        .from('Online_Order_Item')
        .select('Quantity,UnitPrice')
        .eq('Online_Order_OrderID', orderId);
      if (error) throw new Error(`order items read failed: ${error.code ?? 'unknown'}`);
      const row = order.data as { OrderType: string | null; TotalAmount: number | string | null } | null;
      const items = ((data ?? []) as { Quantity: number; UnitPrice: number | string }[]).map((r) => ({
        unitPrice: toNumber(r.UnitPrice) ?? NaN,
        quantity: r.Quantity,
      }));
      return expectedChargeMinor(
        row ? { orderType: row.OrderType, totalAmount: toNumber(row.TotalAmount) } : null,
        items,
        config,
      );
    },

    async isPending(orderId) {
      const { data, error } = await admin.from('Online_Order').select('Status').eq('OrderID', orderId).maybeSingle();
      if (error) throw new Error(`order status read failed: ${error.code ?? 'unknown'}`);
      return (data as { Status: string } | null)?.Status === 'Pending Payment';
    },

    async refundReason(paymentIntentId, wasPending) {
      // Wording only: a short limit, so it never delays the refund for long.
      const quick = { timeout: 5000, maxNetworkRetries: 1 };
      if (!wasPending) return refundReasonFrom((await stripe.paymentIntents.retrieve(paymentIntentId, {}, quick)).metadata);
      await stripe.paymentIntents.update(paymentIntentId, { metadata: { [REFUND_REASON_KEY]: 'sold_out' } }, quick);
      return 'sold_out';
    },

    async finalize(orderId, sessionId, paymentIntentId) {
      const { data, error } = await admin.rpc('finalize_online_order', {
        p_order_id: orderId,
        p_session_id: sessionId,
        p_payment_intent: paymentIntentId,
      });
      if (error) throw new Error(`finalize_online_order: ${error.message ?? error.code ?? 'unknown'}`);
      return data as FinalizeResult;
    },

    async expire(orderId, sessionId) {
      const { error } = await admin.rpc('expire_online_order', { p_order_id: orderId, p_session_id: sessionId });
      if (error) throw new Error(`expire_online_order: ${error.code ?? 'unknown'}`);
    },

    async refund(paymentIntentId, orderId) {
      await stripe.refunds.create(
        { payment_intent: paymentIntentId, metadata: { order_id: String(orderId) } },
        { idempotencyKey: `refund-order-${orderId}` },
      );
    },

    async recordFullRefund(orderId, refundedAt) {
      const { data, error } = await admin.from('Online_Order').select('TotalAmount').eq('OrderID', orderId).maybeSingle();
      if (error) throw new Error(`order read failed: ${error.code ?? 'unknown'}`);
      const total = toNumber((data as { TotalAmount: number | string | null } | null)?.TotalAmount);
      if (total === null || total <= 0) throw new Error('order total unknown');
      // Only the first time: a duplicate event finds RefundedAmount already set.
      const update = await admin
        .from('Online_Order')
        .update({ RefundedAmount: total, RefundedAt: refundedAt })
        .eq('OrderID', orderId)
        .eq('RefundedAmount', 0);
      if (update.error) throw new Error(`refund record failed: ${update.error.code ?? 'unknown'}`);
    },

    async captureChargeDetails(orderId, paymentIntentId) {
      const intent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] });
      const details = chargeDetailsFrom(intent);
      if (!hasChargeDetails(details)) throw new Error('no charge on the payment intent');
      const { data, error } = await admin
        .from('Online_Order')
        .update(chargeDetailsUpdate(details))
        .eq('OrderID', orderId)
        .eq('StripePaymentIntentID', paymentIntentId)
        .select('OrderID');
      if (error) throw new Error(`charge details update failed: ${error.code ?? 'unknown'}`);
      if (!data || data.length === 0) throw new Error('order and payment intent do not match');
    },

    async findOrderByPaymentIntent(paymentIntentId) {
      const { data, error } = await admin
        .from('Online_Order')
        .select('OrderID,TotalAmount,RefundedAmount,RefundedAt')
        .eq('StripePaymentIntentID', paymentIntentId)
        .maybeSingle();
      if (error) throw new Error(`order lookup failed: ${error.code ?? 'unknown'}`);
      if (!data) return null;
      const row = data as {
        OrderID: number;
        TotalAmount: number | string | null;
        RefundedAmount: number | string | null;
        RefundedAt: string | null;
      };
      return {
        orderId: row.OrderID,
        totalAmount: toNumber(row.TotalAmount) ?? 0,
        refundedAmount: toNumber(row.RefundedAmount) ?? 0,
        refundedAt: row.RefundedAt,
      };
    },

    async saveRefund(orderId, paymentIntentId, amount, refundedAt) {
      // .lt keeps the stored total monotonic even when two events race.
      const row = refundedAt ? { RefundedAmount: amount, RefundedAt: refundedAt } : { RefundedAmount: amount };
      const { error } = await admin
        .from('Online_Order')
        .update(row)
        .eq('OrderID', orderId)
        .eq('StripePaymentIntentID', paymentIntentId)
        .lt('RefundedAmount', amount);
      if (error) throw new Error(`refund update failed: ${error.code ?? 'unknown'}`);
    },

    scheduleOrderEmail(orderId, kind, eventId, reason) {
      // Runs after the response is sent; the status code never depends on it.
      after(async () => {
        try {
          const type = kind === 'refund' ? 'refund_issued' : await confirmationTypeOf(admin, orderId);
          await sendOrderEmailOnce({ orderId, type, eventId }, orderEmailDeps(admin, emailLogLine, reason));
        } catch (err) {
          emailLogLine('error', 'Email task failed', {
            event: eventId,
            order: orderId,
            email: kind,
            ...failureFields('unknown', errorDetail(err)),
            reason: 'email_task_failed',
          });
        }
      });
    },

    bill: billDeps('Appointment'),
    reservationBill: billDeps('Reservation'),

    log: logLine,
  };

  function billDeps(type: 'Appointment' | 'Reservation'): BillDeps {
    return {
      toMinor: (amount) => toMinorUnits(amount, config),

      async isRefunded(paymentIntentId) {
        const intent = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge'] });
        const charge = intent.latest_charge;
        if (!charge || typeof charge === 'string') throw new Error('no charge on the payment intent');
        return charge.amount_refunded > 0;
      },

      async record(billId, amount, paymentIntentId) {
        const { data, error } = await admin.rpc('record_online_bill_payment', {
          p_bill_type: type,
          p_bill_id: billId,
          p_amount: amount,
          p_payment_intent: paymentIntentId,
        });
        if (error) throw new Error(`record_online_bill_payment: ${error.message ?? error.code ?? 'unknown'}`);
        if (data !== 'paid' && data !== 'already_paid' && data !== 'refund_required') {
          throw new Error('record_online_bill_payment: unexpected answer');
        }
        return data;
      },

      async refund(paymentIntentId, billId) {
        const idKey = type === 'Reservation' ? 'reservation_id' : 'appointment_id';
        const refund = await stripe.refunds.create(
          { payment_intent: paymentIntentId, metadata: { [idKey]: String(billId) } },
          { idempotencyKey: `refund-bill-${paymentIntentId}` },
        );
        return refund.lastResponse?.headers?.['idempotent-replayed'] !== 'true';
      },

      scheduleEmail(kind, appointmentId, amount, eventId) {
        // Task 68 adds no emails: the reservation page shows balance payments.
        if (type === 'Reservation') return;
        after(async () => {
          try {
            await sendBillEmail(admin, { appointmentId, amount, kind, eventId }, emailLogLine);
          } catch (err) {
            emailLogLine('error', 'Email task failed', {
              event: eventId,
              appointment: appointmentId,
              email: `bill_${kind}`,
              ...failureFields('unknown', errorDetail(err)),
              reason: 'email_task_failed',
            });
          }
        });
      },

      async markRecorded(paymentIntentId) {
        await stripe.paymentIntents.update(
          paymentIntentId,
          { metadata: { [BILL_STATUS_KEY]: BILL_RECORDED } },
          { timeout: 5000, maxNetworkRetries: 1 },
        );
      },
    };
  }
}

/** Email lines: event and order ids, email type and reason codes only (never addresses or bodies). */
const emailLogLine: Parameters<typeof orderEmailDeps>[1] = (level, message, fields) => {
  const line = `[order-email] ${message} ${JSON.stringify(fields)}`;
  if (level === 'error') console.error(line);
  else console.info(line);
};

/** One line per event: message plus ids, type and reason code. Never bodies or secrets. */
const logLine: WebhookDeps['log'] = (level, message, fields) => {
  const line = `[stripe-webhook] ${message} ${JSON.stringify(fields)}`;
  if (level === 'error') console.error(line);
  else console.info(line);
};

export async function POST(request: NextRequest) {
  // Raw body: the signature is computed over the exact bytes Stripe sent.
  const raw = await request.text();
  let webhookDeps: WebhookDeps;
  try {
    webhookDeps = deps();
  } catch {
    // Missing keys or settings: 500 so Stripe retries once the server is fixed.
    logLine(
      'error',
      'Configuration error: check STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (event id and type unverified)',
      { ...unverifiedEventIds(raw), order: null, reason: 'config_error' },
    );
    return NextResponse.json({ received: false, outcome: 'error' }, { status: 500 });
  }
  const result = await handleStripeWebhook(raw, request.headers.get('stripe-signature'), webhookDeps);
  return NextResponse.json({ received: result.status === 200, outcome: result.outcome }, { status: result.status });
}
