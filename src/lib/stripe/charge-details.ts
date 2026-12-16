// Card, receipt and refund details from Stripe objects (Task 55). Pure: no Stripe SDK, no
// database, no secrets, so every shape is unit tested. The webhook stores the results on
// Online_Order; customers read them through my_orders.

/** Online_Order columns StripeChargeID, CardBrand, CardLast4 and ReceiptUrl. */
export interface ChargeDetails {
  chargeId: string | null;
  cardBrand: string | null;
  cardLast4: string | null;
  receiptUrl: string | null;
}

/** Column sizes (keep in sync with the Task 54 phase 2 SQL). */
const BRAND_MAX = 20;
const CHARGE_ID_MAX = 255;
const RECEIPT_URL_MAX = 2000;

const EMPTY: ChargeDetails = { chargeId: null, cardBrand: null, cardLast4: null, receiptUrl: null };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** "visa", "mastercard", "amex", "cartes_bancaires": lower case letters, digits and "_" only. */
function brandOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const brand = value.trim().toLowerCase();
  if (!/^[a-z0-9_]+$/.test(brand) || brand === 'unknown') return null;
  return brand.slice(0, BRAND_MAX);
}

function last4Of(value: unknown): string | null {
  return typeof value === 'string' && /^[0-9]{4}$/.test(value) ? value : null;
}

function chargeIdOf(value: unknown): string | null {
  return typeof value === 'string' && /^(ch|py)_[A-Za-z0-9]+$/.test(value) && value.length <= CHARGE_ID_MAX ? value : null;
}

/** Only Stripe-hosted https receipt pages are kept (they are rendered as links). */
function receiptUrlOf(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > RECEIPT_URL_MAX) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:') return null;
    if (host !== 'stripe.com' && !host.endsWith('.stripe.com')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Details of a PaymentIntent retrieved with expand: ['latest_charge']. Safe on any shape: a
 * missing charge (not expanded, or no charge yet) gives nulls, a wallet payment (Apple Pay,
 * Google Pay) keeps the card brand and last 4, and a non-card method keeps only the charge id
 * and the receipt URL.
 */
export function chargeDetailsFrom(paymentIntent: unknown): ChargeDetails {
  const pi = record(paymentIntent);
  if (!pi) return EMPTY;
  const charge = record(pi.latest_charge);
  if (!charge) {
    // Not expanded: only the id is known.
    return { ...EMPTY, chargeId: chargeIdOf(pi.latest_charge) };
  }
  const card = record(record(charge.payment_method_details)?.card);
  return {
    chargeId: chargeIdOf(charge.id),
    cardBrand: brandOf(card?.brand),
    cardLast4: last4Of(card?.last4),
    receiptUrl: receiptUrlOf(charge.receipt_url),
  };
}

/** True when there is at least one value worth saving. */
export function hasChargeDetails(details: ChargeDetails): boolean {
  return Boolean(details.chargeId || details.cardBrand || details.cardLast4 || details.receiptUrl);
}

/** The columns to update: only values that are known, so a later partial read never erases one. */
export function chargeDetailsUpdate(details: ChargeDetails): Record<string, string> {
  const row: Record<string, string> = {};
  if (details.chargeId) row.StripeChargeID = details.chargeId;
  if (details.cardBrand) row.CardBrand = details.cardBrand;
  if (details.cardLast4) row.CardLast4 = details.cardLast4;
  if (details.receiptUrl) row.ReceiptUrl = details.receiptUrl;
  return row;
}

const BRAND_LABELS: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  discover: 'Discover',
  diners: 'Diners Club',
  jcb: 'JCB',
  unionpay: 'UnionPay',
  cartes_bancaires: 'Cartes Bancaires',
  eftpos_au: 'eftpos',
  interac: 'Interac',
};

/** "Visa", "American Express"; unknown brands are title-cased ("some_brand" to "Some brand"). */
export function cardBrandLabel(brand: string | null | undefined): string | null {
  if (!brand) return null;
  const known = BRAND_LABELS[brand.toLowerCase()];
  if (known) return known;
  const words = brand.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : null;
}

/* --------------------------------- Refunds --------------------------------- */

/** The parts of a Stripe Charge that a charge.refunded event needs. */
export interface RefundedChargeLike {
  payment_intent?: string | { id?: string } | null;
  amount?: number | null;
  amount_refunded?: number | null;
  currency?: string | null;
}

export function refundPaymentIntentId(charge: RefundedChargeLike): string | null {
  const pi = charge.payment_intent;
  const id = typeof pi === 'string' ? pi : pi?.id;
  return typeof id === 'string' && /^pi_[A-Za-z0-9]+$/.test(id) ? id : null;
}

const toCents = (rupees: number) => Math.round(rupees * 100);

/**
 * Total refunded so far, in MUR (the shop currency), as an absolute value from the charge.
 * A MUR charge converts directly (minor units / 100). Any other charge currency (usd) is
 * converted proportionally: round(orderTotal x amount_refunded / amount, 2). The result is
 * never negative and never above the order total. Null when the charge data is unusable.
 */
export function refundedAmountMur(charge: RefundedChargeLike, orderTotal: number): number | null {
  const refunded = charge.amount_refunded;
  const amount = charge.amount;
  if (typeof refunded !== 'number' || !Number.isInteger(refunded) || refunded < 0) return null;
  if (!Number.isFinite(orderTotal) || orderTotal <= 0) return null;
  let cents: number;
  if ((charge.currency ?? '').toLowerCase() === 'mur') {
    cents = refunded;
  } else {
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0) return null;
    cents = Math.round((toCents(orderTotal) * refunded) / amount);
  }
  return Math.min(cents, toCents(orderTotal)) / 100;
}

/**
 * The refund to store, or null when nothing changes. Amounts only ever go up: a duplicate or
 * an older (out of order) event never lowers the stored total. `first` is true when the order
 * had no refund before, which sets RefundedAt.
 */
export function nextRefund(
  current: { refundedAmount: number; refundedAt: string | null },
  refunded: number,
): { amount: number; first: boolean } | null {
  if (!(refunded > 0) || toCents(refunded) <= toCents(current.refundedAmount || 0)) return null;
  return { amount: refunded, first: !current.refundedAt && !(current.refundedAmount > 0) };
}
