'use server';

import { redirect } from 'next/navigation';
import { getMyReservationBill } from '@/lib/account/reservations';
import { requireCustomer } from '@/lib/auth/session';
import { readForm } from '@/lib/auth/validation';
import { orderIdSchema } from '@/lib/checkout/validation';
import { errorState, type FormState } from '@/lib/forms';
import { startReservationPayment } from '@/lib/reservation/bill';
import { createBillSession } from '@/lib/stripe/server';

/** Opens a Stripe page to pay all or part of the balance of the customer's own reservation. */
export async function payReservationBalanceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = readForm(formData, ['orderId', 'amount']);
  const known = orderIdSchema.safeParse(raw.orderId);
  const { user } = await requireCustomer(known.success ? `/account/orders/${known.data}` : '/account/orders');
  const values = { amount: raw.amount };

  const result = await startReservationPayment(raw, {
    getBill: getMyReservationBill,
    openPayment: async (reservationId, amount) => (await createBillSession({ reservationId, amount }, user.email)).url,
    logError: (message) => console.error(`[bill] ${message}`),
  });
  switch (result.kind) {
    case 'redirect':
      return redirect(result.url);
    case 'not_found':
      return errorState(values, {
        message: 'This reservation could not be found.',
        link: { href: '/account/orders', label: 'My orders' },
      });
    case 'amount':
      return errorState(values, { fieldErrors: { amount: result.message } });
    case 'refused':
      return errorState(values, { message: result.message });
  }
}
