// The balance of a motorcycle reservation (Task 68), paid with the rules of appointment bills
// (Task 67). The figures always come from get_my_reservation_bill; the database checks the balance
// again when the payment is recorded.

import { readBill, startPayment, type Bill, type StartBillDeps, type StartBillResult } from '@/lib/appointments/bill';
import { orderIdSchema } from '@/lib/checkout/validation';

export interface ReservationBill extends Bill {
  orderId: number;
}

/** Reads the JSON of get_my_reservation_bill; null when a figure is missing or unusable. */
export function parseReservationBill(data: unknown): ReservationBill | null {
  const read = readBill(data, 'order_id');
  return read && { orderId: read.id, ...read.bill };
}

/** Everything the payment action decides. The browser sends only the order number and the amount. */
export async function startReservationPayment(
  raw: { orderId: string; amount: string },
  deps: StartBillDeps,
): Promise<StartBillResult> {
  const id = orderIdSchema.safeParse(raw.orderId);
  if (!id.success) return { kind: 'not_found' };
  return startPayment(id.data, raw.amount, deps, 'reservation', (bill) => {
    if (bill.balance <= 0) return 'This motorcycle is already paid in full.';
    // Cancelled, handed over, or the deposit was refunded.
    return bill.payable ? null : 'This reservation can no longer be paid online. Please contact the dealership.';
  });
}
