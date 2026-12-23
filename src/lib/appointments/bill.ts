// The bill of a completed appointment (Task 67). Pure rules, used by the page and by the payment
// action. The figures always come from get_my_appointment_bill, which also decides whether the
// bill is payable and the least that can be paid; the database checks the balance again when the
// payment is recorded.

import { ONLINE_BILL_FLOOR } from '@/config/shop';
import { formatMoney, toNumber } from '@/lib/format';
import { appointmentIdSchema } from './validation';

export interface BillPayment {
  date: string;
  amount: number;
  method: string;
  type: string;
}

export interface AppointmentBill {
  appointmentId: number;
  status: string;
  total: number;
  paid: number;
  balance: number;
  payable: boolean;
  minAmount: number;
  payments: BillPayment[];
}

/** Reads the JSON of get_my_appointment_bill; null when a figure is missing or unusable. */
export function parseBill(data: unknown): AppointmentBill | null {
  if (!data || typeof data !== 'object') return null;
  const r = data as Record<string, unknown>;
  const [id, total, paid, balance, minAmount] = ['appointment_id', 'total', 'paid', 'balance', 'min_amount'].map((k) => toNumber(r[k]));
  if (id === null || total === null || paid === null || balance === null || minAmount === null) return null;
  const payments = Array.isArray(r.payments) ? (r.payments as Record<string, unknown>[]) : [];
  return {
    appointmentId: id,
    status: String(r.status ?? ''),
    total,
    paid,
    balance,
    payable: r.payable === true,
    minAmount,
    payments: payments.map((p) => ({
      date: String(p.date ?? ''),
      amount: toNumber(p.amount) ?? 0,
      method: String(p.method ?? ''),
      type: String(p.type ?? ''),
    })),
  };
}

/** Can this bill be paid by card now? Very small balances are below what Stripe accepts. */
export function canPayOnline(bill: AppointmentBill): boolean {
  return bill.payable && bill.balance >= ONLINE_BILL_FLOOR;
}

/** "1250", "1,250.50" or " 1250.5 " in rupees; null for anything else (signs, words, 3 decimals). */
export function parseAmount(raw: string): number | null {
  const text = raw.trim();
  if (!/^(\d{1,8}|\d{1,3}(,\d{3}){1,2})(\.\d{1,2})?$/.test(text)) return null;
  return Number(text.replaceAll(',', ''));
}

const cents = (rupees: number) => Math.round(rupees * 100);

/** The amount the customer may pay, or the message to show. */
export function checkBillAmount(bill: AppointmentBill, raw: string): { amount: number } | { error: string } {
  const amount = parseAmount(raw);
  if (amount === null || amount <= 0) return { error: 'Enter an amount in rupees, for example 1250 or 1250.50' };
  if (cents(amount) > cents(bill.balance)) return { error: `The most you can pay is the balance of ${formatMoney(bill.balance)}` };
  if (cents(amount) < cents(bill.minAmount)) {
    return {
      error:
        cents(bill.minAmount) === cents(bill.balance)
          ? `Please pay the whole balance of ${formatMoney(bill.balance)}`
          : `The least you can pay online is ${formatMoney(bill.minAmount)}`,
    };
  }
  return { amount };
}

export interface StartBillDeps {
  /** The signed-in customer's own bill; null for an unknown or another customer's appointment. */
  getBill(appointmentId: number): Promise<AppointmentBill | null>;
  /** Opens the Stripe page and returns its address. Called only for an amount that passed. */
  openPayment(appointmentId: number, amount: number): Promise<string | null>;
  logError(message: string): void;
}

export type StartBillResult =
  | { kind: 'redirect'; url: string }
  | { kind: 'not_found' }
  | { kind: 'refused'; message: string }
  | { kind: 'amount'; message: string };

const TRY_AGAIN = 'We could not open the payment page right now. Nothing was charged; please try again in a moment.';

/** Everything the payment action decides. The browser sends only the appointment id and the amount. */
export async function startBillPayment(
  raw: { appointmentId: string; amount: string },
  deps: StartBillDeps,
): Promise<StartBillResult> {
  const id = appointmentIdSchema.safeParse(raw.appointmentId);
  if (!id.success) return { kind: 'not_found' };
  let bill: AppointmentBill | null;
  try {
    bill = await deps.getBill(id.data);
  } catch {
    return { kind: 'refused', message: TRY_AGAIN };
  }
  if (!bill) return { kind: 'not_found' };
  if (bill.status !== 'Completed') {
    return { kind: 'refused', message: 'This appointment can be paid online once the work is completed.' };
  }
  if (!bill.payable) return { kind: 'refused', message: 'This bill is already paid in full.' };
  if (!canPayOnline(bill)) {
    return { kind: 'refused', message: 'This balance is too small for a card payment. Please pay it at the dealership.' };
  }
  const checked = checkBillAmount(bill, raw.amount);
  if ('error' in checked) return { kind: 'amount', message: checked.error };
  try {
    const url = await deps.openPayment(id.data, checked.amount);
    if (url) return { kind: 'redirect', url };
  } catch (err) {
    deps.logError(`could not open payment for appointment ${id.data}: ${err instanceof Error ? err.name : 'error'}`);
  }
  return { kind: 'refused', message: TRY_AGAIN };
}
