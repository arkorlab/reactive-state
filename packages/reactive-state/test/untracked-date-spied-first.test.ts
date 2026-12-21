import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Evaluation } from '../src/server/context.ts';

/**
 * A test's spy of `Date.now` made before the watch of what is untracked is installed — a suite that
 * spies on the clock before it loads the authority: the watch wraps the spy, which answers through
 * it, and a session's render notes it as the platform's clock. Restored, the spy leaves the
 * platform's own `Date.now` in its place, as it would have without the watch — the watch of
 * `Date.now`, which wrapped the spy, goes with it, as it always did — and no mock of it is left
 * answering; a date of no argument is noted still. In a file of its own: the watch is installed once
 * for the isolate, and no module of this file installs it as it loads.
 */

/** 2026-01-01T00:00:00Z, in epoch milliseconds. */
const NEW_YEAR = 1_767_225_600_000;

describe('a spy of the clock made before the watch', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers through the watch, and leaves the platform’s clock once restored', async () => {
    const native = Date.now;
    vi.spyOn(Date, 'now').mockReturnValue(NEW_YEAR);
    const { evaluate } = await import('../src/server/context.ts');
    const { ownNow, watchUntracked } = await import('../src/server/untracked.ts');
    watchUntracked();
    const noted: string[] = [];
    const session = {
      untracked: {
        readUntracked: (what: string) => {
          noted.push(what);
        },
      },
    } as unknown as Evaluation;
    const render = async () => {
      return evaluate(session, async () => {
        await Promise.resolve();
        return [Date.now(), new Date()] as const;
      });
    };

    expect(Date.now()).toBe(NEW_YEAR);
    expect(ownNow()).toBe(NEW_YEAR);
    expect(new Date(0).constructor).toBe(Date);

    await render();

    expect(noted).toStrictEqual(['Date.now()', 'new Date()']);

    vi.restoreAllMocks();

    const made = new Date();

    expect(Date.now).toBe(native);
    expect(Math.abs(Date.now() - made.getTime())).toBeLessThan(1000);
    expect(Date.now()).not.toBe(NEW_YEAR);

    await render();

    expect(noted).toStrictEqual(['Date.now()', 'new Date()', 'new Date()']);
  });
});
