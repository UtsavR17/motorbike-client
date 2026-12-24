// Store pickup or free home delivery of a reserved motorcycle (Task 68), chosen by the customer once
// nothing is left to pay. set_my_reservation_handover enforces this; here it only decides what the
// page shows.

import { findToken, type ErrorLike } from '@/lib/checkout/errors';
import type { MyOrder } from '@/lib/orders/my-order';
import type { ReservationBill } from './bill';

export function canChooseHandover(
  order: Pick<MyOrder, 'status' | 'total' | 'refundedAmount'>,
  bill: ReservationBill | null,
): boolean {
  return order.status === 'Paid' && bill !== null && bill.balance <= 0 && order.refundedAmount < order.total;
}

const MESSAGES = {
  RESERVATION_NOT_FOUND: 'This reservation could not be found.',
  NOT_CHANGEABLE: 'This choice can no longer be changed. Please contact the dealership.',
  BALANCE_DUE: 'Pay the balance first, then choose store pickup or home delivery.',
  INVALID_FULFILMENT: 'Choose home delivery or store pickup.',
  MISSING_DELIVERY_DETAILS: 'Enter a delivery street, town and phone number, or choose store pickup.',
} as const;

/** What the customer sees when set_my_reservation_handover refuses. */
export function mapHandoverError(e: ErrorLike): string {
  const token = findToken(Object.keys(MESSAGES) as (keyof typeof MESSAGES)[], e.message);
  if (token) return MESSAGES[token];
  if (e.code === '22001') return 'One of the delivery details is too long.';
  return 'We could not save your choice right now. Please try again.';
}
