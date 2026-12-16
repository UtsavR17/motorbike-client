// A one-shot timer that can be paused and resumed, used by the toast notifications
// (auto dismiss that waits while the toast is hovered or focused). Pure: the clock and the
// scheduler are injected, so tests can drive it with fake timers.

export interface TimerHost {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface PausableTimer {
  /** Pauses for a reason ("hover", "focus"); the timer runs only while no reason is active. */
  pause(reason: string): void;
  resume(reason: string): void;
  /** Stops the timer for good; the callback will not run. */
  cancel(): void;
  /** Milliseconds left before the callback runs. */
  remaining(): number;
  isPaused(): boolean;
  isDone(): boolean;
}

const defaultHost: TimerHost = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

export function createPausableTimer(
  durationMs: number,
  onExpire: () => void,
  host: TimerHost = defaultHost,
): PausableTimer {
  let left = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
  let startedAt = 0;
  let handle: unknown = null;
  let done = false;
  const reasons = new Set<string>();

  function start() {
    if (done || handle !== null || reasons.size > 0) return;
    startedAt = host.now();
    handle = host.setTimeout(() => {
      handle = null;
      done = true;
      onExpire();
    }, left);
  }

  function stop() {
    if (handle === null) return;
    host.clearTimeout(handle);
    handle = null;
    left = Math.max(0, left - (host.now() - startedAt));
  }

  start();

  return {
    pause(reason) {
      if (done) return;
      reasons.add(reason);
      stop();
    },
    resume(reason) {
      if (done) return;
      reasons.delete(reason);
      start();
    },
    cancel() {
      stop();
      done = true;
    },
    remaining() {
      if (done) return 0;
      return handle === null ? left : Math.max(0, left - (host.now() - startedAt));
    },
    isPaused: () => !done && reasons.size > 0,
    isDone: () => done,
  };
}
