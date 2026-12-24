// The two documents of a reservation application: PDF only. The same check runs in the browser
// (quick feedback) and on the server (the rule); the storage bucket has the same limits.

import { RESERVATION_MAX_FILE_MB } from '@/config/shop';
import { checkUpload, type DocumentCheck } from '@/lib/upload';

export async function checkReservationDocument(file: File | null): Promise<DocumentCheck> {
  const head = file ? new Uint8Array(await file.slice(0, 8).arrayBuffer()) : new Uint8Array();
  return checkUpload(file, head, {
    kinds: ['pdf'],
    maxMb: RESERVATION_MAX_FILE_MB,
    missingMessage: 'Choose a PDF file',
    typeMessage: 'Please upload a PDF file',
  });
}
