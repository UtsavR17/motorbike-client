// Emails about appointment bill payments made online (Task 67): payment received, with the balance
// still due, and payment refunded because it could not be used. Pure and unit tested. Same layout
// and escaping as the order emails.

import { formatAmount, formatDate } from '@/lib/format';
import { sellerDetails } from '@/lib/orders/documents';
import { button, escapeHtml, headerText, infoBox, layout, plain, sellerLines, siteOrigin, type EmailMessage } from './templates';

export type BillEmailKind = 'payment' | 'refund';

export interface BillEmailData {
  appointmentId: number;
  /** ISO date of the appointment. */
  date: string;
  type: string;
  registration: string | null;
  firstName: string;
  total: number;
  paid: number;
}

type Money = number | string | null | undefined;
const rupees = (value: Money) => Number(value ?? 0) || 0;

/**
 * Total and paid from the rows, with the same rules as appointment_bill_total in the database
 * (which only customers' own functions may call): a service without a quantity, or with 0, counts
 * once; a part without a quantity counts 0 times.
 */
export function billFigures(rows: {
  services: { quantity: number | null; cost: Money }[];
  parts: { quantity: number | null; price: Money }[];
  payments: { amount: Money }[];
}): { total: number; paid: number } {
  const total =
    rows.services.reduce((sum, s) => sum + rupees(s.cost) * (s.quantity || 1), 0) +
    rows.parts.reduce((sum, p) => sum + rupees(p.price) * (p.quantity || 0), 0);
  const paid = rows.payments.reduce((sum, p) => sum + rupees(p.amount), 0);
  return { total: Math.round(total * 100) / 100, paid: Math.round(paid * 100) / 100 };
}

export function billEmail(kind: BillEmailKind, bill: BillEmailData, amount: number, siteUrl: string): EmailMessage {
  const seller = { seller: sellerDetails() };
  const name = plain(bill.firstName) || 'there';
  const day = formatDate(bill.date) ?? plain(bill.date);
  const balance = Math.max(Math.round((bill.total - bill.paid) * 100) / 100, 0);
  const link = `${siteOrigin(siteUrl)}/account/appointments/${Math.trunc(bill.appointmentId)}`;
  const about = `${plain(bill.type).toLowerCase()} appointment of ${day}${bill.registration ? ` (${plain(bill.registration)})` : ''}`;
  const refund = kind === 'refund';

  const sentence = refund
    ? `We could not use your payment of ${formatAmount(amount)} for the ${about}, because the bill changed before the payment completed, for example because a payment was made at the dealership. We refunded it in full.`
    : `We have received your payment of ${formatAmount(amount)} for the ${about}.`;
  const next = balance > 0
    ? `You still have ${formatAmount(balance)} to pay, online or at the dealership.`
    : 'Your bill is paid in full. Thank you.';
  const timing = refund ? 'A refund appears on your card within a few working days, depending on your bank.' : null;
  const figures = [
    `${refund ? 'Refunded' : 'Amount received'}: ${formatAmount(amount)}`,
    `Bill total: ${formatAmount(bill.total)}`,
    `Paid so far: ${formatAmount(bill.paid)}`,
    `Balance due: ${formatAmount(balance)}`,
  ];
  const paragraphs = [next, ...(timing ? [timing] : [])];

  return {
    subject: headerText(
      refund ? `Refund of your payment for the appointment of ${day}` : `Payment received for your appointment of ${day}`,
    ),
    html: layout(
      refund ? 'Your payment has been refunded' : 'We have received your payment',
      `Hello ${escapeHtml(name)}, ${escapeHtml(sentence.charAt(0).toLowerCase() + sentence.slice(1))}`,
      infoBox('Your bill', figures) +
        paragraphs.map((p) => `<p style="margin:12px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;">${escapeHtml(p)}</p>`).join('') +
        `<p style="margin:16px 0 4px;">${button(link, 'View appointment', true)}</p>`,
      seller,
      'an appointment',
    ),
    text: [`Hello ${name},`, '', sentence, '', ...figures, '', ...paragraphs, '', `Appointment: ${link}`, '', ...sellerLines(seller)].join('\n'),
  };
}
