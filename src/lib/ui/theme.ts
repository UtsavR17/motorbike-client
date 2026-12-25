// Dark mode (Task 72). The theme is the data-theme attribute on <html>: "dark", or absent for
// light, the default. globals.css holds the colours of both. The choice is saved in this browser.

export type Theme = 'light' | 'dark';

export const THEME_KEY = 'bikeworld-theme';
const THEME_EVENT = 'bikeworld-theme-change';

/** Runs in <head> before the page is drawn, so a dark page never flashes white. */
export const THEME_SCRIPT = `try{if(localStorage.getItem('${THEME_KEY}')==='dark')document.documentElement.dataset.theme='dark'}catch(e){}`;

function apply(theme: Theme) {
  if (theme === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
}

export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/**
 * Same as THEME_SCRIPT, for a page that the browser builds itself: Next.js does that after a
 * notFound() on the server, and a script added that way does not run.
 */
export function applySavedTheme() {
  try {
    if (window.localStorage.getItem(THEME_KEY) === 'dark') apply('dark');
  } catch {
    // Storage is blocked: keep the theme of the page.
  }
}

/** Switches the page and saves the choice; without browser storage it lasts until a reload. */
export function setTheme(theme: Theme) {
  apply(theme);
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage is blocked or full: the page is switched all the same.
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}

/**
 * Calls `onChange` after a switch here, in another tab, or on another page before the Back button
 * brought this one back from the browser's cache. Returns the function that stops it.
 */
export function subscribeTheme(onChange: () => void): () => void {
  function onStorage(event: StorageEvent) {
    if (event.key !== THEME_KEY && event.key !== null) return; // null: the storage was cleared
    apply(event.newValue === 'dark' ? 'dark' : 'light');
    onChange();
  }
  function onPageShow(event: PageTransitionEvent) {
    if (!event.persisted) return;
    try {
      apply(window.localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light');
    } catch {
      return; // Storage is blocked: keep the theme of the page.
    }
    onChange();
  }
  window.addEventListener(THEME_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  window.addEventListener('pageshow', onPageShow);
  return () => {
    window.removeEventListener(THEME_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pageshow', onPageShow);
  };
}
