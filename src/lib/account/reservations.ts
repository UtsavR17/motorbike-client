import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { APPLICATION_COLUMNS, toApplication, type ApplicationRow, type ReservationApplication } from '@/lib/reservation/application';
import { parseReservationBill, type ReservationBill } from '@/lib/reservation/bill';

// The customer's own applications and reservation bills. The view and the function return only the
// signed-in customer's rows, and never a document path.

function fail(what: string, code: string | undefined): never {
  console.error(`[reservations] ${what} failed: ${code ?? 'unknown'}`);
  throw new Error('Could not load your reservations.');
}

/** Newest first. */
export async function listMyApplications(): Promise<ReservationApplication[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('my_reservation_applications')
    .select(APPLICATION_COLUMNS)
    .order('application_id', { ascending: false });
  if (error) fail('applications', error.code);
  return ((data ?? []) as ApplicationRow[]).map(toApplication);
}

/**
 * Price, paid, balance and payments of the customer's own reservation, computed by the database.
 * Null when it is not theirs, before the deposit is paid and after a cancellation. Throws when it
 * cannot be read.
 */
export async function getMyReservationBill(orderId: number): Promise<ReservationBill | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_my_reservation_bill', { p_order_id: orderId });
  if (error) fail('bill', error.code);
  if (data === null) return null;
  return parseReservationBill(data) ?? fail('bill', 'unreadable');
}
