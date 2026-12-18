// Prefill for the "Complete your profile" form from the sign-in provider's display name
// (Google "full_name" or "name"). Pure, unit tested. Prefill only: the customer edits and
// submits the values, and register_customer validates them. Never used for any decision.

/** Matches the form's maxLength for first and last name. */
const NAME_MAX = 50;

/** Splits "Ada Lovelace King" on the first space: { firstName: "Ada", lastName: "Lovelace King" }. */
export function splitFullName(fullName: string | null | undefined): { firstName: string; lastName: string } {
  const clean = (fullName ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return { firstName: '', lastName: '' };
  const space = clean.indexOf(' ');
  const first = space === -1 ? clean : clean.slice(0, space);
  const last = space === -1 ? '' : clean.slice(space + 1);
  return { firstName: first.slice(0, NAME_MAX), lastName: last.slice(0, NAME_MAX) };
}
