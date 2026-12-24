// Order emails (Task 55): HTML with inline CSS plus a plain-text alternative. Pure and unit
// tested. Built from the same document model as the invoice and receipt pages, so the figures
// always match. Every interpolated value is HTML-escaped (item descriptions are staff input,
// names and addresses are customer input), and anything used in a header has CR, LF and other
// control characters removed. No images: the email reads the same with images blocked.

import { RESERVATION_PAY_HOURS, SHOP_NAME } from '@/config/shop';
import { formatAmount } from '@/lib/format';
import type { OrderDocument } from '@/lib/orders/documents';
import type { RefundReason } from '@/lib/stripe/refund-reason';

export type OrderEmailType = 'order_confirmation' | 'reservation_confirmation' | 'refund_issued';

export interface EmailMessage {
  subject: string;
  html: string;
  text: string;
}

export interface EmailContext {
  /** Customer first name for the greeting. */
  firstName: string;
  /** NEXT_PUBLIC_SITE_URL: every absolute link is built from its origin. */
  siteUrl: string;
  /** Refund email of an order that was never paid: why. Without it the wording is "cancelled". */
  refundReason?: RefundReason;
}

const NAVY = '#1a2332';
const ORANGE = '#e67e22';
const MUTED = '#5b6472';
const LINE = '#e5e7eb';
const PAGE = '#f5f6f8';
const FONT = 'font-family:Arial,Helvetica,sans-serif;';

/** The confirmation email type for an order type. */
export function confirmationTypeFor(kind: OrderDocument['kind']): OrderEmailType {
  return kind === 'reservation' ? 'reservation_confirmation' : 'order_confirmation';
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Safe for a header such as Subject: no CR, LF or other control characters, at most 200 characters. */
export function headerText(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/** Text for the plain part: no control characters except the line breaks we add. */
export function plain(value: unknown): string {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
}

/** The site origin from NEXT_PUBLIC_SITE_URL (http or https only), default http://localhost:3000. */
export function siteOrigin(siteUrl: string): string {
  try {
    const url = new URL(siteUrl);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
  } catch {
    // fall through
  }
  return 'http://localhost:3000';
}

export interface OrderLinks {
  order: string;
  invoice: string;
  receipt: string;
  stripeReceipt: string | null;
}

export function orderLinks(doc: OrderDocument, siteUrl: string): OrderLinks {
  const base = `${siteOrigin(siteUrl)}/account/orders/${Math.trunc(doc.orderId)}`;
  return { order: base, invoice: `${base}/invoice`, receipt: `${base}/receipt`, stripeReceipt: doc.receiptUrl };
}

/* --------------------------------- HTML parts -------------------------------- */

export function button(href: string, label: string, primary = false): string {
  const colours = primary ? `background:${ORANGE};color:${NAVY};` : `background:${NAVY};color:#ffffff;`;
  return `<a href="${escapeHtml(href)}" style="display:inline-block;margin:4px 8px 4px 0;padding:10px 18px;border-radius:6px;${colours}${FONT}font-size:14px;font-weight:bold;text-decoration:none;">${escapeHtml(label)}</a>`;
}

function row(label: string, value: string, strong = false): string {
  const weight = strong ? 'font-weight:bold;font-size:16px;' : `color:${MUTED};`;
  return `<tr><td style="padding:4px 0;${FONT}font-size:14px;${weight}" align="right">${escapeHtml(label)}</td><td style="padding:4px 0 4px 16px;${FONT}font-size:14px;${strong ? 'font-weight:bold;font-size:16px;' : ''}" align="right" width="140">${escapeHtml(value)}</td></tr>`;
}

function itemsTable(doc: OrderDocument): string {
  const head = ['Item', 'Qty', 'Unit price', 'Amount']
    .map((h, i) => `<th align="${i === 0 ? 'left' : 'right'}" style="padding:8px 6px;border-bottom:2px solid ${NAVY};${FONT}font-size:13px;color:${NAVY};">${h}</th>`)
    .join('');
  const body = doc.lines
    .map(
      (l) =>
        `<tr><td style="padding:8px 6px;border-bottom:1px solid ${LINE};${FONT}font-size:14px;">${escapeHtml(l.description)}</td>` +
        `<td align="right" style="padding:8px 6px;border-bottom:1px solid ${LINE};${FONT}font-size:14px;">${escapeHtml(l.quantity)}</td>` +
        `<td align="right" style="padding:8px 6px;border-bottom:1px solid ${LINE};${FONT}font-size:14px;">${escapeHtml(formatAmount(l.unitPrice))}</td>` +
        `<td align="right" style="padding:8px 6px;border-bottom:1px solid ${LINE};${FONT}font-size:14px;">${escapeHtml(formatAmount(l.lineTotal))}</td></tr>`,
    )
    .join('');
  const totals = [
    row('Subtotal', formatAmount(doc.subtotal)),
    ...(doc.delivery ? [row(doc.delivery.label, doc.delivery.text)] : []),
    row(doc.kind === 'reservation' ? 'Deposit paid' : 'Total', formatAmount(doc.total), true),
  ].join('');
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:16px 0 8px;"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${totals}</table>`
  );
}

export function infoBox(title: string, lines: string[]): string {
  const body = lines.map((l) => `<p style="margin:2px 0;${FONT}font-size:14px;">${escapeHtml(l)}</p>`).join('');
  return `<div style="margin:16px 0;padding:12px 16px;background:${PAGE};border-radius:6px;"><p style="margin:0 0 4px;${FONT}font-size:12px;font-weight:bold;letter-spacing:0.5px;text-transform:uppercase;color:${MUTED};">${escapeHtml(title)}</p>${body}</div>`;
}

type Seller = Pick<OrderDocument, 'seller'>;

/** `about`: what in the customer's account the email is about. */
export function layout(heading: string, intro: string, content: string, doc: Seller, about = 'an order'): string {
  const seller = [doc.seller.name, ...doc.seller.lines, `BRN ${doc.seller.brn}`].map(escapeHtml).join('<br>');
  return [
    '<!DOCTYPE html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(heading)}</title></head>`,
    `<body style="margin:0;padding:0;background:${PAGE};">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAGE};"><tr><td align="center" style="padding:24px 12px;">`,
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:8px;">`,
    `<tr><td style="background:${NAVY};padding:18px 24px;border-radius:8px 8px 0 0;${FONT}font-size:20px;font-weight:bold;color:#ffffff;">${escapeHtml(SHOP_NAME)}</td></tr>`,
    `<tr><td style="height:4px;line-height:4px;font-size:4px;background:${ORANGE};">&nbsp;</td></tr>`,
    `<tr><td style="padding:24px;${FONT}color:${NAVY};">`,
    `<h1 style="margin:0 0 8px;${FONT}font-size:22px;color:${NAVY};">${escapeHtml(heading)}</h1>`,
    `<p style="margin:0 0 12px;${FONT}font-size:15px;line-height:1.5;">${intro}</p>`,
    content,
    `</td></tr>`,
    `<tr><td style="padding:16px 24px;border-top:1px solid ${LINE};${FONT}font-size:12px;line-height:1.5;color:${MUTED};">${seller}<br>${escapeHtml(doc.seller.vatNote)}<br>You receive this email because of ${about} in your ${escapeHtml(SHOP_NAME)} account.</td></tr>`,
    '</table></td></tr></table></body></html>',
  ].join('');
}

function linkButtons(links: OrderLinks, doc: OrderDocument): string {
  const invoiceLabel = doc.kind === 'reservation' ? 'View deposit invoice' : 'View invoice';
  return (
    `<p style="margin:16px 0 4px;">${button(links.invoice, invoiceLabel, true)}${button(links.receipt, 'View receipt')}</p>` +
    (links.stripeReceipt
      ? `<p style="margin:8px 0 0;${FONT}font-size:13px;color:${MUTED};">Stripe also keeps a copy of your card receipt: <a href="${escapeHtml(links.stripeReceipt)}" style="color:${NAVY};">open the Stripe receipt</a> (this link expires after 30 days; the receipt in your account does not).</p>`
      : '')
  );
}

function linkLines(links: OrderLinks, doc: OrderDocument): string[] {
  return [
    `${doc.kind === 'reservation' ? 'Deposit invoice' : 'Invoice'}: ${links.invoice}`,
    `Receipt: ${links.receipt}`,
    ...(links.stripeReceipt ? [`Stripe receipt (link expires after 30 days): ${links.stripeReceipt}`] : []),
  ];
}

export function sellerLines(doc: Seller): string[] {
  return [doc.seller.name, ...doc.seller.lines, `BRN ${doc.seller.brn}`, doc.seller.vatNote].map(plain);
}

/* ------------------------------- Confirmation ------------------------------- */

/** "Order confirmed" (parts) or "Motorcycle reserved" (reservation), sent once when paid. */
export function confirmationEmail(doc: OrderDocument, ctx: EmailContext): EmailMessage {
  const links = orderLinks(doc, ctx.siteUrl);
  const name = plain(ctx.firstName) || 'there';
  const r = doc.reservation;

  if (r) {
    const subject = headerText(`Reservation ${doc.orderRef} confirmed: deposit invoice and receipt`);
    const terms = [
      `Motorcycle: ${r.bikeDescription}`,
      `Full price: ${r.bikePrice === null ? 'confirmed at the dealership' : formatAmount(r.bikePrice)}`,
      `Deposit paid (${r.depositPercent}%): ${formatAmount(r.deposit)}`,
      `Balance due: ${r.balance === null ? 'confirmed at the dealership' : formatAmount(r.balance)}`,
      ...(r.visitBy ? [`Reserved until: ${r.visitBy}`] : []),
    ];
    const next = [
      'Pay the balance online or at the dealership. The reservation page shows what is left to pay.',
      'When the balance is paid, choose store pickup or free home delivery on the same page. For store pickup, bring your Order ID and ID card.',
    ];
    const intro = `Hello ${escapeHtml(name)}, we have received your deposit and the motorcycle is held for you. Reference <strong>${escapeHtml(doc.orderRef)}</strong>. Payment status: <strong>${escapeHtml(doc.paymentStatus)}</strong>.`;
    const html = layout(
      'Motorcycle reserved',
      intro,
      itemsTable(doc) +
        infoBox('Your reservation', terms) +
        infoBox('What happens next', next) +
        linkButtons(links, doc),
      doc,
    );
    const text = [
      `Hello ${name},`,
      '',
      `We have received your deposit and the motorcycle is held for you.`,
      `Reference: ${doc.orderRef}`,
      `Payment status: ${doc.paymentStatus}`,
      '',
      ...terms.map(plain),
      '',
      ...next,
      '',
      ...linkLines(links, doc),
      '',
      ...sellerLines(doc),
    ].join('\n');
    return { subject, html, text };
  }

  const subject = headerText(`Order ${doc.orderRef} confirmed: invoice and receipt`);
  const fulfilment = [doc.fulfilment, ...(doc.estimate ? [doc.estimate] : [])];
  const intro = `Hello ${escapeHtml(name)}, thank you for your order. We have received your payment. Order reference <strong>${escapeHtml(doc.orderRef)}</strong>. Payment status: <strong>${escapeHtml(doc.paymentStatus)}</strong>.`;
  const html = layout(
    'Your order is confirmed',
    intro,
    itemsTable(doc) + infoBox(doc.delivery?.label === 'Store pickup' ? 'Store pickup' : 'Delivery', fulfilment) + linkButtons(links, doc),
    doc,
  );
  const text = [
    `Hello ${name},`,
    '',
    'Thank you for your order. We have received your payment.',
    `Order reference: ${doc.orderRef}`,
    `Payment status: ${doc.paymentStatus}`,
    '',
    ...doc.lines.map((l) => `${plain(l.description)}  x${l.quantity}  ${formatAmount(l.unitPrice)}  ${formatAmount(l.lineTotal)}`),
    `Subtotal: ${formatAmount(doc.subtotal)}`,
    ...(doc.delivery ? [`${doc.delivery.label}: ${doc.delivery.text}`] : []),
    `Total: ${formatAmount(doc.total)}`,
    '',
    ...fulfilment.map(plain),
    '',
    ...linkLines(links, doc),
    '',
    ...sellerLines(doc),
  ].join('\n');
  return { subject, html, text };
}

/* ---------------------------------- Refund --------------------------------- */

/**
 * "Refund issued", sent once per order when a refund is first recorded: a refund from the
 * Stripe Dashboard (charge.refunded) or the automatic full refund of an order that could not
 * be paid (an item sold out, the motorcycle was reserved by someone else, or the order was
 * cancelled before the payment completed).
 */
export function refundEmail(doc: OrderDocument, ctx: EmailContext): EmailMessage {
  const links = orderLinks(doc, ctx.siteUrl);
  const name = plain(ctx.firstName) || 'there';
  const reservation = doc.kind === 'reservation';
  const payment = reservation ? 'deposit' : 'payment';
  const amount = formatAmount(doc.refundedAmount);
  const full = Math.round(doc.refundedAmount * 100) >= Math.round(doc.total * 100);
  const subject = headerText(reservation ? `Refund of your deposit for ${doc.orderRef}` : `Refund for order ${doc.orderRef}`);

  const reasonText = doc.paid
    ? `We have refunded ${amount}${full ? `, your full ${payment},` : ` of your ${payment}`} for ${doc.orderRef}${doc.refundedOn ? ` on ${doc.refundedOn}` : ''}.`
    : ctx.refundReason !== 'sold_out'
      ? `${reservation ? 'Reservation' : 'Order'} ${doc.orderRef} was cancelled before your payment completed, so we refunded your ${payment} in full: ${amount}.`
      : reservation
      ? `This motorcycle was no longer available when your payment completed, or your ${RESERVATION_PAY_HOURS} hours to pay the deposit had ended, so we cancelled reservation ${doc.orderRef} and refunded your deposit in full: ${amount}.`
      : `One of the items sold out before your payment completed, so we cancelled order ${doc.orderRef} and refunded your payment in full: ${amount}.`;
  const timing = 'A refund appears on your card within a few working days, depending on your bank.';

  const buttons =
    `<p style="margin:16px 0 4px;">${button(links.order, reservation ? 'View reservation' : 'View order', true)}` +
    (doc.paid ? button(links.receipt, 'View receipt') : '') +
    '</p>' +
    (links.stripeReceipt
      ? `<p style="margin:8px 0 0;${FONT}font-size:13px;color:${MUTED};">The <a href="${escapeHtml(links.stripeReceipt)}" style="color:${NAVY};">Stripe receipt</a> also shows the refund (this link expires after 30 days).</p>`
      : '');
  const intro = `Hello ${escapeHtml(name)}, ${escapeHtml(reasonText)}`;
  const html = layout(
    full ? 'Your refund has been issued' : 'A partial refund has been issued',
    intro,
    infoBox('Refund', [`${doc.refundLine ?? `Refunded ${amount}`}`, `Order reference: ${doc.orderRef}`, `Original ${payment}: ${formatAmount(doc.total)}`]) +
      `<p style="margin:12px 0;${FONT}font-size:14px;line-height:1.5;">${escapeHtml(timing)}</p>` +
      buttons,
    doc,
  );
  const text = [
    `Hello ${name},`,
    '',
    plain(reasonText),
    timing,
    '',
    plain(doc.refundLine ?? `Refunded ${amount}`),
    `Order reference: ${doc.orderRef}`,
    `Original ${payment}: ${formatAmount(doc.total)}`,
    '',
    `${reservation ? 'Reservation' : 'Order'}: ${links.order}`,
    ...(doc.paid ? [`Receipt: ${links.receipt}`] : []),
    ...(links.stripeReceipt ? [`Stripe receipt (link expires after 30 days): ${links.stripeReceipt}`] : []),
    '',
    ...sellerLines(doc),
  ].join('\n');
  return { subject, html, text };
}
