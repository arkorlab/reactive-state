import { describe, expect, it, vi } from 'vitest';

import type { Evaluation } from '../src/server/context.ts';

/**
 * A test's fake clock installed before the watch of what is untracked — a suite that fakes the
 * timers before it loads the authority: the global `Date` is then the fake's, whose dates do not
 * name it, and the watch leaves it as it is rather than change what they name. The fake answers as
 * it did, and once the test's timers are real again the platform's `Date` is as it always was. A
 * date of no argument is then noted in no render of the isolate: a known limit of a test's order. In
 * a file of its own: the watch is installed once for the isolate, and no module of this file
 * installs it as it loads.
 */

/** 2026-01-01T00:00:00Z, in epoch milliseconds. */
const NEW_YEAR = 1_767_225_600_000;

describe('a fake clock installed before the watch', () => {
  it('is left as it is, and the platform’s `Date` after it', async () => {
    const native = Date;
    vi.useFakeTimers();
    vi.setSystemTime(NEW_YEAR);
    const fake = Date;
    const { evaluate } = await import('../src/server/context.ts');
    const { watchUntracked } = await import('../src/server/untracked.ts');
    watchUntracked();
    const noted: string[] = [];
    const session = {
      untracked: {
        readUntracked: (what: string) => {
          noted.push(what);
        },
      },
    } as unknown as Evaluation;

    const faked = new Date();

    expect(Date).toBe(fake);
    expect(faked.getTime()).toBe(NEW_YEAR);
    expect(faked).toBeInstanceOf(Date);

    vi.useRealTimers();

    expect(Date).toBe(native);
    expect(new Date(0).constructor).toBe(Date);
    expect(Date.prototype.constructor).toBe(Date);

    const made = await evaluate(session, async () => {
      await Promise.resolve();
      return new Date();
    });

    expect(made).toBeInstanceOf(Date);
    expect(noted).toStrictEqual([]);
  });
});
