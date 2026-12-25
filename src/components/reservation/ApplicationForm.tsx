'use client';

import { FileUp, Send, TriangleAlert } from 'lucide-react';
import { useActionState, useRef, startTransition, type FormEvent } from 'react';
import { FormMessage } from '@/components/forms/FormMessage';
import { useFormFeedback } from '@/components/forms/useFormFeedback';
import { RESERVATION_MAX_FILE_MB } from '@/config/shop';
import { submitReservationApplicationAction, uploadReservationDocumentAction } from '@/lib/actions/reservationApplication';
import type { FieldErrors } from '@/lib/auth/validation';
import { errorState, initialFormState, type FormState } from '@/lib/forms';
import { checkReservationDocument } from '@/lib/reservation/document';

const DOCUMENTS = [
  { name: 'address', label: 'Proof of address' },
  { name: 'statement', label: 'Bank statement' },
] as const;
type DocumentName = (typeof DOCUMENTS)[number]['name'];

/**
 * Sends each document in its own request (two files of 4 MB are more than the server accepts in
 * one), then the application. A file that was already stored is not sent again after an error.
 */
export function ApplicationForm({ bikeId }: { bikeId: number }) {
  const stored = useRef<Partial<Record<DocumentName, { file: File; path: string }>>>({});
  const [state, send, pending] = useActionState(run, initialFormState);
  const { formRef, messageRef } = useFormFeedback(state);
  const e = state.fieldErrors ?? {};

  async function run(_prev: FormState, form: { files: Record<DocumentName, File | null>; dummy: boolean }): Promise<FormState> {
    const fieldErrors: FieldErrors = {};
    for (const { name } of DOCUMENTS) {
      const check = await checkReservationDocument(form.files[name]);
      if (!check.ok) fieldErrors[name] = check.message;
    }
    if (!form.dummy) fieldErrors.dummy = 'Tick the box to confirm that these are dummy documents';
    if (Object.keys(fieldErrors).length > 0) return errorState(undefined, { fieldErrors });

    const body = new FormData();
    body.set('bikeId', String(bikeId));
    body.set('dummy', 'yes');
    try {
      for (const { name } of DOCUMENTS) {
        const file = form.files[name] as File;
        if (stored.current[name]?.file !== file) {
          const upload = new FormData();
          upload.set('bikeId', String(bikeId));
          upload.set('file', file);
          const result = await uploadReservationDocumentAction(upload);
          if (!result.ok) return errorState(undefined, result);
          stored.current[name] = { file, path: result.path };
        }
        body.set(name, stored.current[name].path);
      }
    } catch {
      return errorState(undefined, { message: 'We could not upload your documents. Check your connection and try again.' });
    }
    // Not inside the try: a successful application answers with a redirect.
    const result = await submitReservationApplicationAction(body);
    if (result?.fieldErrors?.address) stored.current = {};
    return result;
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Not a form action: React would clear the chosen files after every attempt.
    event.preventDefault();
    const { elements } = event.currentTarget;
    const input = (name: string) => elements.namedItem(name) as HTMLInputElement;
    const files = { address: input('address').files?.[0] ?? null, statement: input('statement').files?.[0] ?? null };
    const dummy = input('dummy').checked;
    startTransition(() => send({ files, dummy }));
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-4">
      <FormMessage state={state} ref={messageRef} />

      <p className="flex gap-2 rounded-control bg-warn-soft px-3 py-2.5 text-sm text-warn">
        <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          <strong>Upload dummy documents only.</strong> This is a student project: never upload a real bank statement or a
          real proof of address.
        </span>
      </p>

      {DOCUMENTS.map(({ name, label }) => (
        <div key={name}>
          <label htmlFor={`field-${name}`} className="field-label">{label}</label>
          <div className="flex items-start gap-3 rounded-control border-2 border-dashed border-line p-3 has-[:focus-visible]:border-accent">
            <FileUp aria-hidden="true" className="mt-1 h-5 w-5 shrink-0 text-accent-strong" />
            <input
              id={`field-${name}`}
              name={name}
              type="file"
              required
              accept=".pdf,application/pdf"
              aria-invalid={e[name] ? true : undefined}
              aria-describedby={`field-${name}-hint${e[name] ? ` field-${name}-error` : ''}`}
              className="block w-full min-w-0 text-sm file:mr-3 file:rounded-control file:border-0 file:bg-strong file:px-3 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-strong-hover"
            />
          </div>
          {e[name] && <p id={`field-${name}-error`} className="mt-1 text-sm font-medium text-bad">{e[name]}</p>}
          <p id={`field-${name}-hint`} className="mt-1 text-xs text-ink-muted">PDF, up to {RESERVATION_MAX_FILE_MB} MB.</p>
        </div>
      ))}

      <div>
        <label className="flex cursor-pointer gap-3 rounded-control border-2 border-line p-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-accent">
          <input
            type="checkbox"
            name="dummy"
            required
            aria-invalid={e.dummy ? true : undefined}
            aria-describedby={e.dummy ? 'dummy-error' : undefined}
            className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
          />
          <span>Both files are dummy documents without real personal details.</span>
        </label>
        {e.dummy && <p id="dummy-error" className="mt-1.5 text-sm font-medium text-bad">{e.dummy}</p>}
      </div>

      <button type="submit" disabled={pending} aria-disabled={pending} className="btn-primary h-11 w-full">
        {pending ? (
          'Sending your documents...'
        ) : (
          <>
            <Send aria-hidden="true" className="h-4 w-4" />
            Apply to reserve
          </>
        )}
      </button>
      <p className="text-xs text-ink-muted">Stored privately: only you and the dealership can open them. Nothing is charged now.</p>
    </form>
  );
}
