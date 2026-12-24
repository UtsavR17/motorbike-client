// The bill of a completed appointment (Task 67). Pure rules, used by the page and by the payment
// action, and shared with the balance of a reservation (lib/reservation/bill.ts). The figures always
// come from the database (get_my_appointment_bill), which also decides whether the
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

export interface Bill {
  status: string;
  total: number;
  paid: number;
  balance: number;
  payable: boolean;
  minAmount: number;
  payments: BillPayment[];
}

export interface AppointmentBill extends Bill {
  appointmentId: number;
}

/** Reads the JSON of get_my_appointment_bill; null when a figure is missing or unusable. */
export function parseBill(data: unknown): AppointmentBill | null {
  const read = readBill(data, 'appointment_id');
  return read && { appointmentId: read.id, ...read.bill };
}

/** The number in `idKey` and the figures that both bill functions return. */
export function readBill(data: unknown, idKey: string): { id: number; bill: Bill } | null {
  if (!data || typeof data !== 'object') return null;
  const r = data as Record<string, unknown>;
  const [id, total, paid, balance, minAmount] = [idKey, 'total', 'paid', 'balance', 'min_amount'].map((k) => toNumber(r[k]));
  if (id === null || total === null || paid === null || balance === null || minAmount === null) return null;
  const payments = Array.isArray(r.payments) ? (r.payments as Record<string, unknown>[]) : [];
  return {
    id,
    bill: {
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
    },
  };
}

/** Can this bill be paid by card now? Very small balances are below what Stripe accepts. */
export function canPayOnline(bill: Bill): boolean {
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
export function checkBillAmount(bill: Bill, raw: string): { amount: number } | { error: string } {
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
  /** The signed-in customer's own bill; null for an unknown bill or another customer's. */
  getBill(id: number): Promise<Bill | null>;
  /** Opens the Stripe page and returns its address. Called only for an amount that passed. */
  openPayment(id: number, amount: number): Promise<string | null>;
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
  return startPayment(id.data, raw.amount, deps, 'appointment', (bill) => {
    if (bill.status !== 'Completed') return 'This appointment can be paid online once the work is completed.';
    return bill.payable ? null : 'This bill is already paid in full.';
  });
}

/** The steps every bill shares. `refusal` says why this bill cannot be paid, or null. */
export async function startPayment(
  id: number,
  rawAmount: string,
  deps: StartBillDeps,
  what: 'appointment' | 'reservation',
  refusal: (bill: Bill) => string | null,
): Promise<StartBillResult> {
  let bill: Bill | null;
  try {
    bill = await deps.getBill(id);
  } catch {
    return { kind: 'refused', message: TRY_AGAIN };
  }
  if (!bill) return { kind: 'not_found' };
  const refused = refusal(bill);
  if (refused) return { kind: 'refused', message: refused };
  if (!canPayOnline(bill)) {
    return { kind: 'refused', message: 'This balance is too small for a card payment. Please pay it at the dealership.' };
  }
  const checked = checkBillAmount(bill, rawAmount);
  if ('error' in checked) return { kind: 'amount', message: checked.error };
  try {
    const url = await deps.openPayment(id, checked.amount);
    if (url) return { kind: 'redirect', url };
  } catch (err) {
    deps.logError(`could not open payment for ${what} ${id}: ${err instanceof Error ? err.name : 'error'}`);
  }
  return { kind: 'refused', message: TRY_AGAIN };
}
