// Unit tests for the toast notifications: the pausable auto-dismiss timer and the toast list.
// Run: npm test

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createPausableTimer } from '../src/lib/ui/pausable-timer.ts';
import {
  MAX_TOASTS,
  TOAST_DURATION_MS,
  TOAST_WITH_ACTION_DURATION_MS,
  pushToast,
  removeToast,
  toastDuration,
} from '../src/lib/ui/toast-queue.ts';

/** Deterministic clock and scheduler. */
function fakeHost() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(callback, ms) {
      const id = nextId++;
      timers.set(id, { at: now + ms, callback });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].callback();
      }
      now = until;
    },
    pending: () => timers.size,
  };
}

describe('pausable timer (toast auto dismiss)', () => {
  test('fires once after the duration', () => {
    const host = fakeHost();
    let fired = 0;
    const t = createPausableTimer(4000, () => fired++, host);
    host.advance(3999);
    assert.equal(fired, 0);
    host.advance(1);
    assert.equal(fired, 1);
    assert.equal(t.isDone(), true);
    host.advance(10_000);
    assert.equal(fired, 1);
  });

  test('pause on hover keeps the toast, resume continues with the time left', () => {
    const host = fakeHost();
    let fired = 0;
    const t = createPausableTimer(4000, () => fired++, host);
    host.advance(3000);
    t.pause('hover');
    assert.equal(t.isPaused(), true);
    assert.equal(t.remaining(), 1000);
    host.advance(60_000);
    assert.equal(fired, 0, 'paused toasts never close');
    t.resume('hover');
    host.advance(999);
    assert.equal(fired, 0);
    host.advance(1);
    assert.equal(fired, 1);
  });

  test('hover and focus are separate reasons: it resumes only when both end', () => {
    const host = fakeHost();
    let fired = 0;
    const t = createPausableTimer(4000, () => fired++, host);
    t.pause('hover');
    t.pause('focus');
    t.resume('hover');
    host.advance(10_000);
    assert.equal(fired, 0);
    t.resume('focus');
    host.advance(4000);
    assert.equal(fired, 1);
  });

  test('cancel (close button, unmount) stops it for good', () => {
    const host = fakeHost();
    let fired = 0;
    const t = createPausableTimer(4000, () => fired++, host);
    t.cancel();
    host.advance(10_000);
    t.resume('hover');
    host.advance(10_000);
    assert.equal(fired, 0);
    assert.equal(host.pending(), 0);
    assert.equal(t.remaining(), 0);
  });
});

describe('toast list', () => {
  const toast = (id, extra = {}) => ({ id, tone: 'success', message: `t${id}`, durationMs: 4000, ...extra });

  test('push keeps the newest MAX_TOASTS', () => {
    let list = [];
    for (let i = 1; i <= MAX_TOASTS + 2; i++) list = pushToast(list, toast(i));
    assert.deepEqual(
      list.map((t) => t.id),
      [3, 4, 5],
    );
  });

  test('close removes only that toast; unknown ids change nothing', () => {
    const list = [toast(1), toast(2)];
    assert.deepEqual(
      removeToast(list, 1).map((t) => t.id),
      [2],
    );
    assert.equal(removeToast(list, 99), list);
  });

  test('default durations: about 4 s, about 5 s with an action such as Undo', () => {
    assert.equal(toastDuration(undefined, false), TOAST_DURATION_MS);
    assert.equal(TOAST_DURATION_MS, 4000);
    assert.equal(toastDuration(undefined, true), TOAST_WITH_ACTION_DURATION_MS);
    assert.equal(TOAST_WITH_ACTION_DURATION_MS, 5000);
    assert.equal(toastDuration(2500, true), 2500);
    assert.equal(toastDuration(-1, false), TOAST_DURATION_MS);
  });
});
