'use client';

import { CreditCard, Info } from 'lucide-react';
import { useActionState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormMessage } from '@/components/forms/FormMessage';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useFormFeedback } from '@/components/forms/useFormFeedback';
import { formatMoney } from '@/lib/format';
import { initialFormState, type FormState } from '@/lib/forms';

/**
 * Amount and payment button, for an appointment bill and for the balance of a reservation. Only
 * the id (in the field `idField`) and the amount are sent.
 */
export function BillPaymentForm({
  pay,
  idField,
  id,
  balance,
  minAmount,
}: {
  pay: (prev: FormState, formData: FormData) => Promise<FormState>;
  idField: 'appointmentId' | 'orderId';
  id: number;
  balance: number;
  minAmount: number;
}) {
  const [state, action] = useActionState(pay, initialFormState);
  const { formRef, messageRef } = useFormFeedback(state);
  const wholeOnly = minAmount >= balance;
  const whole = Number.isInteger(balance) ? String(balance) : balance.toFixed(2);

  return (
    <form ref={formRef} action={action} noValidate className="mt-4 space-y-4 border-t border-line pt-4">
      <h3 className="font-semibold">Pay online</h3>
      <input type="hidden" name={idField} value={id} />
      <FormMessage state={state} ref={messageRef} />
      <Field
        name="amount"
        label="Amount to pay (Rs.)"
        inputMode="decimal"
        autoComplete="off"
        required
        readOnly={wholeOnly}
        defaultValue={wholeOnly ? whole : (state.values?.amount ?? whole)}
        key={state.submittedAt ?? 0}
        error={state.fieldErrors?.amount}
        hint={
          wholeOnly
            ? 'The remaining balance is paid in one payment.'
            : `Pay the whole balance, or any amount from ${formatMoney(minAmount)} to ${formatMoney(balance)}.`
        }
        className="max-w-xs"
      />
      <p className="flex gap-2 rounded-control bg-accent-soft px-3 py-2.5 text-xs text-ink">
        <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-accent-strong" />
        <span>
          <strong>Stripe test mode:</strong> use card 4242 4242 4242 4242, any future date, any CVC. No real money is
          taken.
        </span>
      </p>
      <SubmitButton pendingLabel="Opening secure payment...">
        <CreditCard aria-hidden="true" className="h-4 w-4" />
        Pay with card
      </SubmitButton>
      <p className="text-xs text-ink-muted">You will pay on Stripe&apos;s secure page. You can also pay at the dealership.</p>
    </form>
  );
}
