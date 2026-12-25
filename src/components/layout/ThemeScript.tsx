'use client';

import { THEME_SCRIPT } from '@/lib/ui/theme';

/**
 * Applies a saved dark mode before the page is drawn. Only the server's copy runs. React warns
 * about a script that it creates in the browser, so there it is plain text (the way the Next.js
 * guide "Preventing flash before hydration" does it) and ThemeToggle applies the theme.
 */
export function ThemeScript() {
  return (
    <script
      type={typeof window === 'undefined' ? 'text/javascript' : 'text/plain'}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
    />
  );
}
