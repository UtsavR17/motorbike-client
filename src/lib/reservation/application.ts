// Applying to reserve a motorcycle (Task 68): the customer uploads two documents, the dealership
// decides, and an approval opens the deposit payment. Pure: storage and database calls are
// injected. The database enforces every rule and deadline; this file decides what is sent and shown.

import { findToken, RESERVATION_MESSAGES, type ErrorLike } from '@/lib/checkout/errors';
import { bikeIdSchema } from '@/lib/checkout/validation';
import type { FormState } from '@/lib/forms';
import { toNumber } from '@/lib/format';
import { checkReservationDocument } from './document';

/** Expired is worked out by the view as soon as a deadline passes. */
export type ApplicationStatus = 'Pending' | 'Approved' | 'Rejected' | 'Paid' | 'Expired';

export interface ReservationApplication {
  id: number;
  bikeId: number;
  modelId: number;
  bike: string;
  imageUrl: string | null;
  price: number | null;
  status: ApplicationStatus;
  rejectionReason: string | null;
  submittedAt: string;
  decideBy: string;
  /** Approved applications only: the deposit must be paid before this moment. */
  payBy: string | null;
  orderId: number | null;
}

// One literal, so supabase-js can type the columns.
export const APPLICATION_COLUMNS =
  'application_id,bike_id,model_id,bike_description,image_url,bike_price,status,rejection_reason,submitted_at,decide_by,pay_by,order_id';

export interface ApplicationRow {
  application_id: number;
  bike_id: number;
  model_id: number;
  bike_description: string;
  image_url: string | null;
  bike_price: number | string | null;
  status: ApplicationStatus;
  rejection_reason: string | null;
  submitted_at: string;
  decide_by: string;
  pay_by: string | null;
  order_id: number | null;
}

export function toApplication(r: ApplicationRow): ReservationApplication {
  return {
    id: r.application_id,
    bikeId: r.bike_id,
    modelId: r.model_id,
    bike: r.bike_description,
    imageUrl: r.image_url,
    price: toNumber(r.bike_price),
    status: r.status,
    rejectionReason: r.rejection_reason,
    submittedAt: r.submitted_at,
    decideBy: r.decide_by,
    payBy: r.pay_by,
    orderId: r.order_id,
  };
}

/** The customer's open application (there is at most one), which holds its motorcycle. */
export function openApplication(applications: ReservationApplication[]): ReservationApplication | null {
  return applications.find((a) => a.status === 'Pending' || a.status === 'Approved') ?? null;
}

export type ReserveView =
  | { kind: 'pending' | 'pay' | 'other_open' | 'reserved'; application: ReservationApplication }
  | { kind: 'apply'; previous: ReservationApplication | null }
  | { kind: 'unavailable' };

/**
 * What /reserve/<bikeId> shows. `applications` are the customer's own, newest first. `forSale` is
 * false for a sold motorcycle and for a held one, whoever holds it.
 */
export function reserveView(bikeId: number, applications: ReservationApplication[], forSale: boolean): ReserveView {
  const open = openApplication(applications);
  if (open?.bikeId === bikeId) return { kind: open.status === 'Approved' ? 'pay' : 'pending', application: open };
  const last = applications.find((a) => a.bikeId === bikeId) ?? null;
  if (!forSale) return last?.status === 'Paid' && last.orderId ? { kind: 'reserved', application: last } : { kind: 'unavailable' };
  if (open) return { kind: 'other_open', application: open };
  return { kind: 'apply', previous: last?.status === 'Rejected' || last?.status === 'Expired' ? last : null };
}

/* -------------------------------- Applying ------------------------------- */

type Refusal = { message: string; link?: FormState['link'] };

const BIKES_LINK = { href: '/bikes', label: 'Browse motorcycles' };

export const APPLICATION_REFUSALS = {
  held: {
    message: 'Another customer has applied for this motorcycle, so it is on hold. Please choose another one.',
    link: BIKES_LINK,
  },
  unavailable: { message: RESERVATION_MESSAGES.unavailable, link: BIKES_LINK },
  alreadyApplied: {
    message: 'You already have an open application. You can apply for one motorcycle at a time.',
    link: { href: '/account/bike-applications', label: 'My bike applications' },
  },
} satisfies Record<string, Refusal>;

export type StoreResult = { ok: true; path: string } | ({ ok: false } & Refusal);

export interface StoreDeps {
  userId: string;
  /** Why this customer cannot apply for this motorcycle now, or null. */
  blocked(bikeId: number): Promise<Refusal | null>;
  /** False when storage refused the file. */
  upload(path: string, file: File): Promise<boolean>;
  newId(): string;
}

/**
 * Checks and stores one document. Each file comes in its own request, because two files of 4 MB
 * are more than Vercel accepts in one. A document is not stored when the application would be
 * refused anyway: customers cannot delete stored documents.
 */
export async function storeDocument(raw: { bikeId: string; file: unknown }, deps: StoreDeps): Promise<StoreResult> {
  const bikeId = bikeIdSchema.safeParse(raw.bikeId);
  if (!bikeId.success) return { ok: false, ...APPLICATION_REFUSALS.unavailable };
  const file = raw.file instanceof File ? raw.file : null;
  const check = await checkReservationDocument(file);
  if (!check.ok || !file) return { ok: false, message: check.ok ? 'Choose a PDF file' : check.message };
  const refusal = await deps.blocked(bikeId.data);
  if (refusal) return { ok: false, ...refusal };
  // Never the original file name: a random name inside the customer's own folder.
  const path = `${deps.userId}/${deps.newId()}.${check.extension}`;
  if (await deps.upload(path, file)) return { ok: true, path };
  return { ok: false, message: 'We could not upload this document. Please try again.' };
}

export type SubmitResult =
  | { kind: 'submitted' }
  | { kind: 'no_profile' }
  | { kind: 'terms'; message: string }
  /** The files must be chosen and uploaded again. */
  | { kind: 'documents'; message: string }
  | ({ kind: 'refused' } & Refusal);

const DOCUMENTS_AGAIN = { kind: 'documents', message: 'Your documents could not be read. Please choose both files again.' } as const;

const APPLICATION_TOKENS = [
  'NO_PROFILE',
  'BIKE_NOT_FOUND',
  'BIKE_UNAVAILABLE',
  'BIKE_ON_HOLD',
  'ALREADY_APPLIED',
  'INVALID_DOCUMENT',
] as const;

/** Maps submit_reservation_application errors to what the customer should see. */
export function mapApplicationError(e: ErrorLike): Exclude<SubmitResult, { kind: 'submitted' | 'terms' }> {
  switch (findToken(APPLICATION_TOKENS, e.message)) {
    case 'NO_PROFILE':
      return { kind: 'no_profile' };
    case 'BIKE_NOT_FOUND':
    case 'BIKE_UNAVAILABLE':
      return { kind: 'refused', ...APPLICATION_REFUSALS.unavailable };
    case 'BIKE_ON_HOLD':
      return { kind: 'refused', ...APPLICATION_REFUSALS.held };
    case 'ALREADY_APPLIED':
      return { kind: 'refused', ...APPLICATION_REFUSALS.alreadyApplied };
    case 'INVALID_DOCUMENT':
      return DOCUMENTS_AGAIN;
    default:
      return { kind: 'refused', message: 'We could not submit your application right now. Please try again.' };
  }
}

const UUID_PDF = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$/;

/** Sends the application. The paths come back from the browser, so only this customer's own are accepted. */
export async function submitApplication(
  raw: { bikeId: string; address: string; statement: string; dummy: string },
  userId: string,
  submit: (bikeId: number, addressPath: string, statementPath: string) => Promise<ErrorLike | null>,
): Promise<SubmitResult> {
  const bikeId = bikeIdSchema.safeParse(raw.bikeId);
  if (!bikeId.success) return { kind: 'refused', ...APPLICATION_REFUSALS.unavailable };
  if (raw.dummy !== 'yes') return { kind: 'terms', message: 'Tick the box to confirm that these are dummy documents' };
  const own = (path: string) => path.startsWith(`${userId}/`) && UUID_PDF.test(path.slice(userId.length + 1));
  if (!own(raw.address) || !own(raw.statement) || raw.address === raw.statement) return DOCUMENTS_AGAIN;
  const error = await submit(bikeId.data, raw.address, raw.statement);
  return error ? mapApplicationError(error) : { kind: 'submitted' };
}
