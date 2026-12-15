// Pure list operations behind the toast provider (kept separate so they can be unit tested).

export type ToastTone = 'success' | 'neutral';

export interface ToastAction {
  label: string;
  onAction: () => void;
}

export interface Toast {
  id: number;
  tone: ToastTone;
  message: string;
  action?: ToastAction;
  /** Milliseconds before the toast closes by itself. */
  durationMs: number;
}

export const TOAST_DURATION_MS = 4000;
export const TOAST_WITH_ACTION_DURATION_MS = 5000;
/** Most toasts on screen at once; the oldest is dropped first. */
export const MAX_TOASTS = 3;

/** Adds a toast at the end, keeping at most MAX_TOASTS (the oldest go first). */
export function pushToast(list: Toast[], toast: Toast, max: number = MAX_TOASTS): Toast[] {
  const next = [...list.filter((t) => t.id !== toast.id), toast];
  return next.length > max ? next.slice(next.length - max) : next;
}

export function removeToast(list: Toast[], id: number): Toast[] {
  return list.some((t) => t.id === id) ? list.filter((t) => t.id !== id) : list;
}

/** Default duration: a little longer when the toast offers an action such as Undo. */
export function toastDuration(durationMs: number | undefined, hasAction: boolean): number {
  if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0) return durationMs;
  return hasAction ? TOAST_WITH_ACTION_DURATION_MS : TOAST_DURATION_MS;
}
