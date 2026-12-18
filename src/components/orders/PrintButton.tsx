'use client';

import { Printer } from 'lucide-react';

/** Opens the browser's print dialog, where the customer can also choose "Save as PDF". */
export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="btn-primary h-11">
      <Printer aria-hidden="true" className="h-4 w-4" />
      Print or save as PDF
    </button>
  );
}
