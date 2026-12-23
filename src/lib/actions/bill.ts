'use server';

import { redirect } from 'next/navigation';
import { getMyAppointmentBill } from '@/lib/account/appointments';
import { startBillPayment } from '@/lib/appointments/bill';
import { appointmentIdSchema } from '@/lib/appointments/validation';
import { requireCustomer } from '@/lib/auth/session';
import { readForm } from '@/lib/auth/validation';
import { errorState, type FormState } from '@/lib/forms';
import { createBillSession } from '@/lib/stripe/server';

/** Opens a Stripe page to pay all or part of the customer's own completed appointment. */
export async function payBillAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = readForm(formData, ['appointmentId', 'amount']);
  const known = appointmentIdSchema.safeParse(raw.appointmentId);
  const { user } = await requireCustomer(known.success ? `/account/appointments/${known.data}` : '/account/appointments');
  const values = { amount: raw.amount };

  const result = await startBillPayment(raw, {
    getBill: getMyAppointmentBill,
    openPayment: async (appointmentId, amount) =>
      (await createBillSession({ appointmentId, amount, email: user.email })).url,
    logError: (message) => console.error(`[bill] ${message}`),
  });
  switch (result.kind) {
    case 'redirect':
      return redirect(result.url);
    case 'not_found':
      return errorState(values, {
        message: 'This appointment could not be found.',
        link: { href: '/account/appointments', label: 'My appointments' },
      });
    case 'amount':
      return errorState(values, { fieldErrors: { amount: result.message } });
    case 'refused':
      return errorState(values, { message: result.message });
  }
}
