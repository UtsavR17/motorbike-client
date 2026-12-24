import 'server-only';

import Stripe from 'stripe';
import { CHECKOUT_SESSION_MINUTES } from '@/config/shop';
import { SITE_URL } from '@/lib/auth/config';
import { currencyConfig, toMinorUnits } from '@/lib/commerce/money';
import { formatOrderId } from '@/lib/format';
import { billClientReference, billMetadata, type BillReference } from '@/lib/stripe/bill-session';
import type { ExpireDeps } from '@/lib/stripe/expire-sessions';

// Test mode only. The SDK's default API version is used (not pinned here).

let client: Stripe | null = null;

/** Throws for live keys, so this project can never charge real cards. */
export function assertTestKey(key: string | undefined): string {
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set.');
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) {
    throw new Error('Live Stripe keys are not allowed: this project runs in Stripe test mode only.');
  }
  return key;
}

export function getStripe(): Stripe {
  if (!client) client = new Stripe(assertTestKey(process.env.STRIPE_SECRET_KEY));
  return client;
}

export interface OrderLine {
  name: string;
  unitPrice: number;
  qty: number;
}

/**
 * Hosted Checkout Session for an order created by create_online_order (parts) or
 * create_bike_reservation (one deposit line; orderType 'reservation' is added to the metadata).
 */
export async function createCheckoutSession(input: {
  orderId: number;
  lines: OrderLine[];
  email: string | null;
  orderType?: 'reservation';
}): Promise<Stripe.Checkout.Session> {
  const config = currencyConfig();
  const orderId = String(input.orderId);
  const metadata: Record<string, string> = input.orderType
    ? { order_id: orderId, order_type: input.orderType }
    : { order_id: orderId };
  return getStripe().checkout.sessions.create({
    mode: 'payment',
    line_items: input.lines.map((l) => ({
      quantity: l.qty,
      price_data: {
        currency: config.currency,
        unit_amount: toMinorUnits(l.unitPrice, config),
        product_data: { name: l.name.slice(0, 250) || (input.orderType ? 'Motorcycle deposit' : 'Spare part') },
      },
    })),
    client_reference_id: orderId,
    metadata,
    payment_intent_data: { metadata },
    ...(input.email ? { customer_email: input.email } : {}),
    success_url: `${SITE_URL}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${SITE_URL}/checkout/cancelled?order=${orderId}`,
    expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_SESSION_MINUTES * 60,
  });
}

/**
 * Hosted Checkout Session for all or part of an appointment bill or of a reservation's balance (one
 * line, amount in MUR).
 */
export async function createBillSession(bill: BillReference, email: string | null): Promise<Stripe.Checkout.Session> {
  const config = currencyConfig();
  const metadata = billMetadata(bill);
  const page =
    'reservationId' in bill
      ? {
          name: `Motorcycle balance, reservation ${formatOrderId(bill.reservationId)}`,
          reference: billClientReference(bill.reservationId, 'reservation'),
          back: `reservation=${bill.reservationId}`,
        }
      : {
          name: `Workshop bill, appointment ${bill.appointmentId}`,
          reference: billClientReference(bill.appointmentId),
          back: `appointment=${bill.appointmentId}`,
        };
  return getStripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: config.currency,
          unit_amount: toMinorUnits(bill.amount, config),
          product_data: { name: page.name },
        },
      },
    ],
    client_reference_id: page.reference,
    metadata,
    payment_intent_data: { metadata },
    ...(email ? { customer_email: email } : {}),
    success_url: `${SITE_URL}/checkout/bill/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${SITE_URL}/checkout/bill/cancelled?${page.back}`,
    expires_at: Math.floor(Date.now() / 1000) + CHECKOUT_SESSION_MINUTES * 60,
  });
}

/** Ids and error names only. */
export const logCheckout: ExpireDeps['log'] = (level, message, fields) => {
  const line = `[checkout] ${message} ${JSON.stringify(fields)}`;
  if (level === 'error') console.error(line);
  else console.info(line);
};

/** Short limits: closing a payment page is best effort and must not hang when Stripe is down. */
const EXPIRE_OPTIONS = { timeout: 5000, maxNetworkRetries: 0 } as const;

/** Stripe calls for expireOrderSessions: sessions of this app that can still be open. */
export function expireSessionDeps(): ExpireDeps {
  const stripe = getStripe();
  // 5 minutes of margin for clock differences.
  const since = Math.floor(Date.now() / 1000) - (CHECKOUT_SESSION_MINUTES + 5) * 60;
  return {
    listOpen: () => stripe.checkout.sessions.list({ status: 'open', created: { gte: since }, limit: 100 }, EXPIRE_OPTIONS),
    expire: (sessionId) => stripe.checkout.sessions.expire(sessionId, {}, EXPIRE_OPTIONS),
    log: logCheckout,
  };
}

/**
 * Reads a Checkout Session with its PaymentIntent (success page). Returns null for unknown or
 * invalid ids.
 */
export async function retrieveCheckoutSession(sessionId: string): Promise<Stripe.Checkout.Session | null> {
  try {
    return await getStripe().checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] });
  } catch {
    return null;
  }
}

/** A Checkout Session with its PaymentIntent and charge (bill success page); null when unknown. */
export async function retrieveBillSession(sessionId: string): Promise<Stripe.Checkout.Session | null> {
  try {
    return await getStripe().checkout.sessions.retrieve(sessionId, { expand: ['payment_intent.latest_charge'] });
  } catch {
    return null;
  }
}
