// Server-side validation for supplier applications. Pure (zod only), unit tested.
// The email, status and storage path never come from the browser.

import { z } from 'zod';
import { SUPPLIER_APPLICATION_MAX_FILE_MB } from '@/config/shop';
import { checkUpload, type DocumentCheck, type DocumentInfo } from '@/lib/upload';

const text = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `Enter the ${label}`)
    .max(max, `The ${label} must be ${max} characters or fewer`);

/** BRN as stored: trimmed and uppercase. */
export function normaliseBrn(value: string): string {
  return value.trim().toUpperCase();
}

export const supplierApplicationSchema = z.object({
  company: text('company name', 100),
  contact: text('contact person', 100),
  phone: z
    .string()
    .trim()
    .min(1, 'Enter a phone number')
    .regex(/^[0-9+\- ]{7,20}$/, 'Use 7 to 20 digits, spaces, + or -'),
  address: text('address', 255),
  country: text('country', 60),
  brn: z
    .string()
    .transform(normaliseBrn)
    .pipe(
      z
        .string()
        .min(1, 'Enter the BRN number')
        .regex(/^[A-Z0-9\-/]{5,30}$/, 'Use 5 to 30 letters, digits, hyphens or slashes'),
    ),
  products: z
    .string()
    .trim()
    .min(20, 'Describe what you would supply in at least 20 characters')
    .max(500, 'Keep the description to 500 characters or fewer'),
});

export type SupplierApplicationInput = z.output<typeof supplierApplicationSchema>;

/* ------------------------------- BRN document ------------------------------- */

export const MAX_DOCUMENT_BYTES = SUPPLIER_APPLICATION_MAX_FILE_MB * 1024 * 1024;
export const DOCUMENT_TYPE_MESSAGE = 'Please upload a PDF, JPG or PNG file';

/** Size, extension, MIME type and content must all agree on PDF, JPEG or PNG. */
export function checkDocument(file: DocumentInfo | null, head: Uint8Array): DocumentCheck {
  return checkUpload(file, head, {
    kinds: ['pdf', 'jpg', 'png'],
    maxMb: SUPPLIER_APPLICATION_MAX_FILE_MB,
    missingMessage: 'Attach your BRN document',
    typeMessage: DOCUMENT_TYPE_MESSAGE,
  });
}
