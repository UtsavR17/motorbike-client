// Checkout Sessions that pay an appointment bill (Task 67) or the balance of a motorcycle
// reservation (Task 68). Pure. What marks such a session is its metadata, written by our server;
// its client_reference_id is never a plain number, so nothing that handles orders (webhook,
// success page, closing payment pages) can take it for an order.

export const BILL_PAYMENT = 'appointment_bill';
export const RESERVATION_PAYMENT = 'reservation_balance';

/** Set on the PaymentIntent once the webhook has recorded the payment; read by the success page. */
export const BILL_STATUS_KEY = 'bill_status';
export const BILL_RECORDED = 'recorded';

/** What is paid, and the amount in MUR as stored in the database (the charge may be in another currency). */
export type BillReference =
  | { appointmentId: number; amount: number }
  /** The order number of the reservation. */
  | { reservationId: number; amount: number };

type Metadata = Record<string, string> | null | undefined;

/** Metadata for both the session and its PaymentIntent (Stripe copies the latter to the charge). */
export function billMetadata(bill: BillReference): Record<string, string> {
  const amount_mur = bill.amount.toFixed(2);
  return 'reservationId' in bill
    ? { payment_for: RESERVATION_PAYMENT, reservation_id: String(bill.reservationId), amount_mur }
    : { payment_for: BILL_PAYMENT, appointment_id: String(bill.appointmentId), amount_mur };
}

export function billClientReference(id: number, kind: 'appointment' | 'reservation' = 'appointment'): string {
  return `${kind}-${id}`;
}

/** True for a session, payment intent or charge that pays a bill, and so never an order or a deposit. */
export function isBillPayment(object: { metadata?: Metadata } | null | undefined): boolean {
  const paymentFor = object?.metadata?.payment_for;
  return paymentFor === BILL_PAYMENT || paymentFor === RESERVATION_PAYMENT;
}

/** The appointment or reservation and the amount of a bill session, or null when its metadata is unusable. */
export function billReferenceFrom(object: { metadata?: Metadata } | null | undefined): BillReference | null {
  if (!isBillPayment(object)) return null;
  const { payment_for, appointment_id, reservation_id, amount_mur: amount = '' } = object?.metadata ?? {};
  const reservation = payment_for === RESERVATION_PAYMENT;
  const id = (reservation ? reservation_id : appointment_id) ?? '';
  if (!/^[1-9]\d{0,8}$/.test(id) || !/^\d{1,8}\.\d{2}$/.test(amount) || Number(amount) <= 0) return null;
  return reservation
    ? { reservationId: Number(id), amount: Number(amount) }
    : { appointmentId: Number(id), amount: Number(amount) };
}

/** confirming: the webhook has not recorded it yet. not_recorded: refunded instead of recorded. */
export type BillPaymentState = 'unpaid' | 'confirming' | 'recorded' | 'not_recorded' | 'refunded_later';

/** What happened to a bill session, from the session with payment_intent.latest_charge expanded. */
export function billPaymentState(session: { payment_status?: string | null; payment_intent?: unknown }): BillPaymentState {
  if (session.payment_status !== 'paid') return 'unpaid';
  const intent = (typeof session.payment_intent === 'object' ? session.payment_intent : null) as {
    metadata?: Metadata;
    latest_charge?: { amount_refunded?: number | null } | string | null;
  } | null;
  const charge = typeof intent?.latest_charge === 'object' ? intent.latest_charge : null;
  const recorded = intent?.metadata?.[BILL_STATUS_KEY] === BILL_RECORDED;
  if ((charge?.amount_refunded ?? 0) > 0) return recorded ? 'refunded_later' : 'not_recorded';
  return recorded ? 'recorded' : 'confirming';
}
