// Invoice, receipt and order summary model (Task 55). Pure: built from the customer's own
// my_orders row, its my_order_items rows and the customer's name and email, so every state
// is unit tested. The pages, the order detail page and the confirmation email all use it.
//
// Only paid_at (set by the Stripe webhook through finalize_online_order) makes an order
// "Paid": nothing here reads the checkout success URL. Refund figures come from
// refunded_amount and refunded_at, written only by the webhook.

import { BIKE_DEPOSIT_PERCENT, BUSINESS, SHOP_NAME, VAT_NOTE } from '@/config/shop';
import { balanceFor, mauritiusDateOf } from '@/lib/commerce/reservation';
import {
  formatAmount,
  formatDate,
  formatDateTimeMauritius,
  formatInvoiceNumber,
  formatOrderId,
} from '@/lib/format';
import type { MyOrder, MyOrderItem } from '@/lib/orders/my-order';
import { cardBrandLabel } from '@/lib/stripe/charge-details';

export type PaymentStatusLabel = 'Awaiting payment' | 'Paid' | 'Refunded' | 'Partially refunded' | 'Not charged';

export interface DocumentLine {
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface DocumentParty {
  name: string;
  lines: string[];
}

export interface ReservationTerms {
  bikeDescription: string;
  bikePrice: number | null;
  depositPercent: number;
  deposit: number;
  /** Balance left after the deposit, payable online or at the dealership; null when the price is unknown. */
  balance: number | null;
  /** Visit-by date ("23 Dec 2026"), or null. */
  visitBy: string | null;
}

export interface OrderDocument {
  kind: 'parts' | 'reservation';
  orderId: number;
  orderRef: string;
  invoiceNumber: string;
  /** "Invoice" or "Deposit invoice". */
  invoiceTitle: string;
  /** Invoice date: the Mauritius date of payment, or null before payment. */
  issueDate: string | null;
  /** Payment date and time in Mauritius ("16 Dec 2026, 14:05"), or null. */
  paidAtText: string | null;
  placedOn: string | null;
  seller: DocumentParty & { brn: string; vatNote: string };
  buyer: DocumentParty;
  lines: DocumentLine[];
  subtotal: number;
  /** Parts orders only: the delivery or pickup row, always free. */
  delivery: { label: string; amount: number; text: string } | null;
  total: number;
  /** Fulfilment sentence ("Home delivery to ...", "Store pickup at the dealership", ...). */
  fulfilment: string;
  /** "Estimated delivery by 21 Dec 2026", "Ready for pickup from 17 Dec 2026" or the collection sentence of estimateOf; parts only. */
  estimate: string | null;
  reservation: ReservationTerms | null;
  paid: boolean;
  cancelled: boolean;
  paymentStatus: PaymentStatusLabel;
  /** "Card (Visa ending 4242) via Stripe", or "Card details not recorded". */
  paidBy: string | null;
  refundedAmount: number;
  refundedOn: string | null;
  /** "Refunded Rs. 602.50 on 17 Dec 2026", or null. */
  refundLine: string | null;
  /** Banners shown at the top of the documents ("Cancelled", the refund line). */
  banners: string[];
  receiptUrl: string | null;
  /** Extra wording printed on the invoice. */
  notes: string[];
}

export interface DocumentBuyer {
  firstName: string;
  lastName: string;
  email: string;
}

export const RESERVATION_INVOICE_NOTE =
  'This is not the final sales invoice. The dealership issues the sales invoice when the balance is paid.';

const cents = (value: number) => Math.round(value * 100);

/** Sum of quantity x unit price, in whole cents (no float drift). */
export function subtotalOf(items: MyOrderItem[]): number {
  return items.reduce((sum, i) => sum + cents(i.unitPrice) * i.quantity, 0) / 100;
}

function dateOf(value: string | null): string | null {
  return formatDate(mauritiusDateOf(value));
}

export function paymentStatusOf(order: MyOrder): PaymentStatusLabel {
  const refunded = order.refundedAmount > 0;
  const full = refunded && cents(order.refundedAmount) >= cents(order.total);
  if (order.paidAt) return full ? 'Refunded' : refunded ? 'Partially refunded' : 'Paid';
  // Never marked paid: an automatic refund (sold out) is still a refund.
  if (refunded) return full ? 'Refunded' : 'Partially refunded';
  return order.status === 'Pending Payment' ? 'Awaiting payment' : 'Not charged';
}

/** How the order was paid, from the card details the webhook saved. Null before payment. */
export function paidByText(order: MyOrder): string | null {
  if (!order.paidAt) return null;
  const brand = cardBrandLabel(order.cardBrand);
  const last4 = order.cardLast4 && /^[0-9]{4}$/.test(order.cardLast4) ? order.cardLast4 : null;
  if (brand && last4) return `Card (${brand} ending ${last4}) via Stripe`;
  if (brand) return `Card (${brand}) via Stripe`;
  if (last4) return `Card ending ${last4} via Stripe`;
  return 'Card details not recorded';
}

export function refundLineOf(order: MyOrder): string | null {
  if (!(order.refundedAmount > 0)) return null;
  const full = cents(order.refundedAmount) >= cents(order.total);
  const on = dateOf(order.refundedAt);
  return `${full ? 'Refunded' : 'Partially refunded'} ${formatAmount(order.refundedAmount)}${on ? ` on ${on}` : ''}`;
}

/**
 * Date sentence of a parts order, for the order pages and the confirmation email. The database
 * sets the estimated date at checkout (pickup: the next working day). A pickup order becomes
 * Ready for Pickup as soon as it is paid (Task 66), but the promise stays "the next working day",
 * so it always says from when it can be collected. Completed and Cancelled show no date.
 */
export function estimateOf(order: MyOrder): string | null {
  if (order.orderType === 'Reservation') return null;
  if (order.status === 'Completed' || order.status === 'Cancelled') return null;
  const date = formatDate(order.estimatedDate);
  if (order.status === 'Ready for Pickup') {
    return `You can collect your order from ${date ? `${date}, ` : ''}the next working day after you ordered`;
  }
  if (!date) return null;
  return order.fulfilment === 'Pickup' ? `Ready for pickup from ${date}` : `Estimated delivery by ${date}`;
}

function fulfilmentText(order: MyOrder): string {
  if (order.fulfilment === 'Pickup') {
    return order.orderType === 'Reservation' ? 'Collect from the dealership' : 'Store pickup at the dealership';
  }
  const address = [order.street, order.town, order.postCode].filter(Boolean).join(', ');
  return address ? `Home delivery to ${address}` : 'Home delivery';
}

/**
 * Sentence for a cancelled order on the order page, from the recorded refund (never guessed
 * from paid_at alone): staff refunds are made in the Stripe Dashboard and recorded when Stripe
 * reports them.
 */
export function cancellationText(order: MyOrder): string {
  const reservation = order.orderType === 'Reservation';
  const what = reservation
    ? 'This reservation was cancelled and the motorcycle is no longer held for you'
    : 'This order was cancelled';
  const payment = reservation ? 'deposit' : 'payment';
  // Only the deposit's refund is recorded on the order.
  const balanceNote =
    reservation && order.paidAt ? ' If you also paid part of the balance online, the dealership refunds it separately.' : '';
  if (order.refundedAmount > 0) {
    const on = dateOf(order.refundedAt);
    const when = on ? ` on ${on}` : '';
    if (cents(order.refundedAmount) >= cents(order.total)) {
      return `${what}. Your ${payment} of ${formatAmount(order.refundedAmount)} was refunded${when}. It appears on your card within a few working days.${balanceNote}`;
    }
    return `${what}. ${formatAmount(order.refundedAmount)} of your ${payment} was refunded${when}. For questions about the rest, please contact the dealership.${balanceNote}`;
  }
  if (order.paidAt) {
    return `${what}. Your ${payment} will be refunded by the dealership; a refund appears on your card within a few working days of being issued.${balanceNote}`;
  }
  return `${what}. Nothing was charged. If a ${payment} was taken, the refund appears on your card within a few working days.`;
}

export function sellerDetails(): OrderDocument['seller'] {
  return {
    name: `${BUSINESS.legalName} (${SHOP_NAME})`,
    lines: [...BUSINESS.addressLines, `Phone ${BUSINESS.phone}`, BUSINESS.email],
    brn: BUSINESS.brn,
    vatNote: VAT_NOTE,
  };
}

export function buildOrderDocument(order: MyOrder, items: MyOrderItem[], buyer: DocumentBuyer): OrderDocument {
  const reservation = order.orderType === 'Reservation';
  const lines: DocumentLine[] = reservation
    ? [
        {
          description: `Deposit (${BIKE_DEPOSIT_PERCENT}%): ${order.bikeDescription ?? 'Motorcycle'}`,
          quantity: 1,
          unitPrice: order.total,
          lineTotal: order.total,
        },
      ]
    : items.map((i) => ({
        description: i.description,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        lineTotal: (cents(i.unitPrice) * i.quantity) / 100,
      }));
  const subtotal = reservation ? order.total : subtotalOf(items);
  const balance = reservation && order.bikePrice !== null ? balanceFor(order.bikePrice, order.total) : null;
  const refundLine = refundLineOf(order);
  const cancelled = order.status === 'Cancelled';

  const buyerLines = [buyer.email];
  if (!reservation && order.fulfilment === 'Delivery') {
    buyerLines.push(...[order.street, order.town, order.postCode].filter((v): v is string => Boolean(v)));
    if (order.phone) buyerLines.push(`Phone ${order.phone}`);
  }

  return {
    kind: reservation ? 'reservation' : 'parts',
    orderId: order.id,
    orderRef: formatOrderId(order.id),
    invoiceNumber: formatInvoiceNumber(order.id),
    invoiceTitle: reservation ? 'Deposit invoice' : 'Invoice',
    issueDate: dateOf(order.paidAt),
    paidAtText: formatDateTimeMauritius(order.paidAt),
    placedOn: formatDate(order.date),
    seller: sellerDetails(),
    buyer: { name: `${buyer.firstName} ${buyer.lastName}`.trim(), lines: buyerLines },
    lines,
    subtotal,
    delivery: reservation
      ? null
      : {
          label: order.fulfilment === 'Pickup' ? 'Store pickup' : 'Delivery',
          amount: 0,
          text: `Free (${formatAmount(0)})`,
        },
    total: order.total,
    fulfilment: fulfilmentText(order),
    estimate: estimateOf(order),
    reservation: reservation
      ? {
          bikeDescription: order.bikeDescription ?? 'Motorcycle',
          bikePrice: order.bikePrice,
          depositPercent: BIKE_DEPOSIT_PERCENT,
          deposit: order.total,
          balance: balance !== null && Number.isFinite(balance) ? balance : null,
          visitBy: dateOf(order.reservedUntil),
        }
      : null,
    paid: Boolean(order.paidAt),
    cancelled,
    paymentStatus: paymentStatusOf(order),
    paidBy: paidByText(order),
    refundedAmount: order.refundedAmount,
    refundedOn: dateOf(order.refundedAt),
    refundLine,
    banners: [...(cancelled ? ['Cancelled'] : []), ...(refundLine ? [refundLine] : [])],
    receiptUrl: order.receiptUrl,
    notes: [...(reservation ? [RESERVATION_INVOICE_NOTE] : []), VAT_NOTE],
  };
}
