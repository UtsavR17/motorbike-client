'use client';

import { Store, Truck } from 'lucide-react';
import { useActionState, useState } from 'react';
import { Field } from '@/components/forms/Field';
import { FormMessage } from '@/components/forms/FormMessage';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useFormFeedback } from '@/components/forms/useFormFeedback';
import { chooseHandoverAction } from '@/lib/actions/handover';
import { initialFormState } from '@/lib/forms';

export interface HandoverDefaults {
  fulfilment: 'Delivery' | 'Pickup';
  street: string;
  town: string;
  postCode: string;
  phone: string;
}

const CHOICES = [
  { value: 'Pickup', title: 'Store pickup', text: 'Collect it at the dealership with your Order ID and ID card.', Icon: Store },
  { value: 'Delivery', title: 'Home delivery', text: 'Free. The dealership contacts you to agree the day.', Icon: Truck },
] as const;

/** Store pickup or home delivery of a fully paid motorcycle; can be changed until the handover. */
export function HandoverForm({ orderId, defaults }: { orderId: number; defaults: HandoverDefaults }) {
  const [state, action] = useActionState(chooseHandoverAction, initialFormState);
  const { formRef, messageRef } = useFormFeedback(state);
  const [choice, setChoice] = useState(defaults.fulfilment);
  const e = state.fieldErrors ?? {};
  const v = (k: 'street' | 'town' | 'postCode' | 'phone') => state.values?.[k] ?? defaults[k];

  return (
    <form ref={formRef} action={action} noValidate className="mt-4 space-y-4">
      <input type="hidden" name="orderId" value={orderId} />
      <FormMessage state={state} ref={messageRef} />
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="sr-only">How would you like to receive your motorcycle?</legend>
        {CHOICES.map(({ value, title, text, Icon }) => (
          <label
            key={value}
            className={`flex cursor-pointer gap-3 rounded-control border-2 p-4 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-accent ${
              choice === value ? 'border-accent bg-accent-soft' : 'border-line hover:border-ink'
            }`}
          >
            <input type="radio" name="fulfilment" value={value} checked={choice === value} onChange={() => setChoice(value)} className="mt-1 h-4 w-4 accent-accent" />
            <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-accent-strong" />
            <span>
              <span className="block font-semibold">{title}</span>
              <span className="block text-sm text-ink-muted">{text}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {choice === 'Delivery' && (
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="sr-only">Delivery address</legend>
          <Field name="street" label="Street" autoComplete="shipping address-line1" maxLength={50} required
            defaultValue={v('street')} error={e.street} className="sm:col-span-2" />
          <Field name="town" label="Town" autoComplete="shipping address-level2" maxLength={60} required
            defaultValue={v('town')} error={e.town} />
          <Field name="postCode" label="Post code" autoComplete="shipping postal-code" maxLength={10} optional
            defaultValue={v('postCode')} error={e.postCode} />
          <Field name="phone" label="Phone for the delivery" type="tel" autoComplete="tel" maxLength={20} required
            defaultValue={v('phone')} error={e.phone} hint="Digits, spaces, + or -." className="sm:col-span-2" />
        </fieldset>
      )}
      <SubmitButton pendingLabel="Saving...">Save my choice</SubmitButton>
    </form>
  );
}
