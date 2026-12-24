'use server';

import { redirect } from 'next/navigation';
import { requireCustomer } from '@/lib/auth/session';
import { fieldErrorsFrom, readForm } from '@/lib/auth/validation';
import { handoverSchema, orderIdSchema } from '@/lib/checkout/validation';
import { errorState, type FormState } from '@/lib/forms';
import { mapHandoverError } from '@/lib/reservation/handover';
import { createClient } from '@/lib/supabase/server';

/** Saves store pickup or home delivery for the customer's own, fully paid motorcycle. */
export async function chooseHandoverAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = readForm(formData, ['orderId', 'fulfilment', 'street', 'town', 'postCode', 'phone']);
  const known = orderIdSchema.safeParse(raw.orderId);
  await requireCustomer(known.success ? `/account/orders/${known.data}` : '/account/orders');

  const parsed = handoverSchema.safeParse(raw);
  if (!known.success) return errorState(raw, { message: 'This reservation could not be found.' });
  if (!parsed.success) return errorState(raw, { fieldErrors: fieldErrorsFrom(parsed.error) });
  const d = parsed.data;

  const supabase = await createClient();
  const { error } = await supabase.rpc('set_my_reservation_handover', {
    p_order_id: d.orderId,
    p_fulfilment: d.fulfilment,
    p_street: d.street,
    p_town: d.town,
    p_post_code: d.postCode,
    p_phone: d.phone,
  });
  if (error) {
    console.error(`[reservation] handover failed: ${error.code ?? 'unknown'}`);
    return errorState(raw, { message: mapHandoverError(error) });
  }
  redirect(`/account/orders/${d.orderId}?notice=handover-saved`);
}
