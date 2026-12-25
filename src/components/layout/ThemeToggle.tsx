'use client';

import { Moon, Sun } from 'lucide-react';
import { useLayoutEffect, useSyncExternalStore } from 'react';
import { applySavedTheme, currentTheme, setTheme, subscribeTheme, type Theme } from '@/lib/ui/theme';

const serverTheme = (): Theme => 'light';

/** Header button that switches dark mode. CSS picks the icon, so it is right before React loads. */
export function ThemeToggle() {
  useLayoutEffect(applySavedTheme, []);
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, serverTheme);
  return (
    <button
      type="button"
      aria-pressed={theme === 'dark'}
      onClick={() => setTheme(currentTheme() === 'dark' ? 'light' : 'dark')}
      className="inline-flex h-10 w-10 items-center justify-center rounded-control text-white/90 hover:bg-white/10 hover:text-white"
    >
      <Moon aria-hidden="true" className="h-5 w-5 dark:hidden" />
      <Sun aria-hidden="true" className="hidden h-5 w-5 dark:block" />
      <span className="sr-only">Dark mode</span>
    </button>
  );
}
