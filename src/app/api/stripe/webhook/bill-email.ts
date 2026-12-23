import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { SITE_URL } from '@/lib/auth/config';
import { billEmail, billFigures, type BillEmailKind } from '@/lib/email/bill-templates';
import { deliverEmail } from '@/lib/email/mailer';
import { deliverWithRetry, failureFields, type PreparedEmail, type PrepareFailure, type SendOnceDeps } from '@/lib/email/send-once';
import { errorDetail, isEmailAddress } from '@/lib/email/smtp';

// Emails about appointment bill payments (Task 67). Part of the webhook module, like
// order-email.ts. Reads the appointment, its bill and the customer's first name and email; writes
// nothing. There is no email log for bills: the router asks for one email only when the database
// says the payment is new, or when Stripe made the refund just now. The address is never logged.

const COLUMNS =
  'Appointment_Date,AppointmentType,Customer_bike(RegistrationNumber,Customer(FirstName,Email)),appointment_service(Quantity,Service(Cost)),Appointment_Stock(Quantity,Stock(S_Price)),Payment(AmountPaid)';

interface AppointmentRow {
  Appointment_Date: string;
  AppointmentType: string;
  Customer_bike: { RegistrationNumber: string | null; Customer: { FirstName: string | null; Email: string | null } | null } | null;
  appointment_service: { Quantity: number | null; Service: { Cost: number | string } | null }[];
  Appointment_Stock: { Quantity: number | null; Stock: { S_Price: number | string } | null }[];
  Payment: { AmountPaid: number | string }[];
}

async function prepare(
  admin: SupabaseClient,
  appointmentId: number,
  amount: number,
  kind: BillEmailKind,
): Promise<PreparedEmail | PrepareFailure> {
  const { data, error } = await admin.from('Appointment').select(COLUMNS).eq('AppointmentID', appointmentId).maybeSingle();
  if (error || !data) return { error: 'order_unavailable' };
  const row = data as unknown as AppointmentRow;
  const customer = row.Customer_bike?.Customer;
  if (!isEmailAddress(customer?.Email)) return { error: 'no_recipient' };
  const figures = billFigures({
    services: row.appointment_service.map((s) => ({ quantity: s.Quantity, cost: s.Service?.Cost })),
    parts: row.Appointment_Stock.map((p) => ({ quantity: p.Quantity, price: p.Stock?.S_Price })),
    payments: row.Payment.map((p) => ({ amount: p.AmountPaid })),
  });
  try {
    const message = billEmail(
      kind,
      {
        appointmentId,
        date: row.Appointment_Date,
        type: row.AppointmentType,
        registration: row.Customer_bike?.RegistrationNumber ?? null,
        firstName: customer.FirstName ?? '',
        ...figures,
      },
      amount,
      SITE_URL,
    );
    return { to: customer.Email, message };
  } catch (err) {
    return { error: 'render_failed', detail: errorDetail(err) };
  }
}

/** Sends one bill email. Never throws; a failure is logged with its code. */
export async function sendBillEmail(
  admin: SupabaseClient,
  input: { appointmentId: number; amount: number; kind: BillEmailKind; eventId: string },
  log: SendOnceDeps['log'],
): Promise<void> {
  const base = { event: input.eventId, appointment: input.appointmentId, email: `bill_${input.kind}` };
  const { result, attempts } = await deliverWithRetry(
    () => prepare(admin, input.appointmentId, input.amount, input.kind),
    { deliver: deliverEmail, log },
    base,
  );
  if (result.ok) log('info', 'Email sent', { ...base, attempt: attempts });
  else log('error', 'Email not sent', { ...base, attempt: attempts, ...failureFields(result.code, result.detail) });
}
