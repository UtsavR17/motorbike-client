'use client';

import { CheckCircle2, Info, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPausableTimer, type PausableTimer } from '@/lib/ui/pausable-timer';
import { pushToast, removeToast, toastDuration, type Toast, type ToastAction, type ToastTone } from '@/lib/ui/toast-queue';

export const TOAST_REGION_ID = 'toast-region';

export interface ShowToastOptions {
  message: string;
  tone?: ToastTone;
  action?: ToastAction;
  durationMs?: number;
}

interface ToastApi {
  /** Shows a toast and returns its id. */
  show(options: ShowToastOptions): number;
  dismiss(id: number): void;
}

const ToastContext = createContext<ToastApi | null>(null);

/**
 * Small, non-blocking notifications (no overlay, no focus change). Lives in the root layout,
 * above the pages, so a toast survives client-side navigation.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((list) => removeToast(list, id)), []);
  const show = useCallback((options: ShowToastOptions) => {
    const id = nextId.current++;
    const toast: Toast = {
      id,
      tone: options.tone ?? 'success',
      message: options.message,
      action: options.action,
      durationMs: toastDuration(options.durationMs, Boolean(options.action)),
    };
    setToasts((list) => pushToast(list, toast));
    return id;
  }, []);

  const api = useMemo<ToastApi>(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* Always rendered, so screen readers know the live region before a toast appears.
          Phones: full width above the bottom edge (safe-area aware). From sm: bottom right; while
          the cart drawer is open the stack moves to just left of it (globals.css, .toast-region). */}
      <div
        id={TOAST_REGION_ID}
        role="status"
        aria-live="polite"
        className="toast-region print-hide pointer-events-none fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-[max(0.75rem,env(safe-area-inset-left))] right-[max(0.75rem,env(safe-area-inset-right))] z-[60] flex flex-col gap-2 sm:bottom-[max(1rem,env(safe-area-inset-bottom))] sm:left-auto sm:right-[max(1rem,env(safe-area-inset-right))] sm:w-80"
      >
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const timer = useRef<PausableTimer | null>(null);

  useEffect(() => {
    const t = createPausableTimer(toast.durationMs, () => onDismiss(toast.id));
    timer.current = t;
    return () => t.cancel();
  }, [toast.id, toast.durationMs, onDismiss]);

  const success = toast.tone === 'success';
  const Icon = success ? CheckCircle2 : Info;

  return (
    <div
      onMouseEnter={() => timer.current?.pause('hover')}
      onMouseLeave={() => timer.current?.resume('hover')}
      onFocus={() => timer.current?.pause('focus')}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) timer.current?.resume('focus');
      }}
      className={`toast-enter pointer-events-auto flex items-start gap-3 rounded-card border bg-card p-3 text-sm shadow-lg ${
        success ? 'border-ok/30' : 'border-line'
      }`}
    >
      <Icon aria-hidden="true" className={`mt-0.5 h-5 w-5 shrink-0 ${success ? 'text-ok' : 'text-ink-muted'}`} />
      <p className="min-w-0 flex-1 py-0.5 font-medium text-ink">{toast.message}</p>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action?.onAction();
            onDismiss(toast.id);
          }}
          className="-my-2 h-10 shrink-0 rounded-control px-2 sm:-my-1 sm:h-8 font-semibold text-accent-strong hover:bg-accent-soft"
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(toast.id)}
        className="-m-2 flex h-10 w-10 shrink-0 sm:-m-1 sm:h-8 sm:w-8 items-center justify-center rounded-control text-ink-muted hover:bg-page hover:text-ink"
      >
        <X aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
