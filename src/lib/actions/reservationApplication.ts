'use server';

import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { listMyApplications } from '@/lib/account/reservations';
import { requireCustomer } from '@/lib/auth/session';
import { readForm } from '@/lib/auth/validation';
import { getBikeForSale } from '@/lib/catalog/bikes';
import { errorState, type FormState } from '@/lib/forms';
import { APPLICATION_REFUSALS, openApplication, storeDocument, submitApplication, type StoreResult } from '@/lib/reservation/application';
import { createClient } from '@/lib/supabase/server';

const BUCKET = 'reservation-documents';
const PAGE = '/account/bike-applications';

/** Stores one document in the customer's own private folder. The form calls it once per file. */
export async function uploadReservationDocumentAction(formData: FormData): Promise<StoreResult> {
  const { user } = await requireCustomer(PAGE);
  const supabase = await createClient();
  return storeDocument(
    { bikeId: readForm(formData, ['bikeId']).bikeId, file: formData.get('file') },
    {
      userId: user.id,
      blocked: async (bikeId) => {
        const [applications, bike] = await Promise.all([listMyApplications(), getBikeForSale(bikeId)]);
        if (openApplication(applications)) return APPLICATION_REFUSALS.alreadyApplied;
        return bike ? null : APPLICATION_REFUSALS.unavailable;
      },
      upload: async (path, file) => {
        const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: 'application/pdf', upsert: false });
        if (error) console.error('[bike-application] upload failed');
        return !error;
      },
      newId: randomUUID,
    },
  );
}

/** Creates the application from two stored documents and shows it in the account. */
export async function submitReservationApplicationAction(formData: FormData): Promise<FormState> {
  const { user } = await requireCustomer(PAGE);
  const raw = readForm(formData, ['bikeId', 'address', 'statement', 'dummy']);
  const supabase = await createClient();
  const result = await submitApplication(raw, user.id, async (bikeId, addressPath, statementPath) => {
    const { error } = await supabase.rpc('submit_reservation_application', {
      p_bike_id: bikeId,
      p_address_path: addressPath,
      p_statement_path: statementPath,
    });
    if (error) console.error(`[bike-application] submit failed: ${error.code ?? 'unknown'}`);
    return error;
  });
  switch (result.kind) {
    case 'submitted':
      return redirect(`${PAGE}?notice=application-submitted`);
    case 'no_profile':
      return redirect('/account/profile/complete');
    case 'terms':
      return errorState(undefined, { fieldErrors: { dummy: result.message } });
    case 'documents':
      return errorState(undefined, { fieldErrors: { address: result.message, statement: result.message } });
    case 'refused':
      return errorState(undefined, result);
  }
}
