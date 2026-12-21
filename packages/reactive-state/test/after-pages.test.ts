import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { AfterPages } from '../src/authority/after-pages.ts';

/**
 * The work navigations leave behind them, held until their pages are rendered (`AfterPages`): none
 * of it done once the authority closes.
 */

/** How long work waits for its page, here, and a while past it. */
const WAIT_MS = 20;
const PAST_WAIT_MS = 60;

describe('the work navigations leave behind them', () => {
  it('does nothing held once the authority closes, nor what is held after', async () => {
    const pages = new AfterPages(WAIT_MS);
    const done: string[] = [];
    pages.later('a', () => {
      done.push('a');
    });
    pages.stop();
    pages.later('b', () => {
      done.push('b');
    });
    pages.rendered('b');

    await new Promise((resolve) => {
      setTimeout(resolve, PAST_WAIT_MS);
    });

    expect(done).toStrictEqual([]);
  });

  it('does what is held for a page after the page’s answer, each though another throws', async () => {
    const pages = new AfterPages(PAST_WAIT_MS);
    const done: string[] = [];
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {
      // The failure is logged where the authority logs; the test reads what it said.
    });
    onTestFinished(() => {
      logged.mockRestore();
      pages.stop();
    });
    pages.later('a', () => {
      throw new Error('a work that fails');
    });
    pages.later('a', () => {
      done.push('a');
    });

    pages.rendered('a');

    expect(done).toStrictEqual([]);

    await new Promise((resolve) => {
      setTimeout(resolve, WAIT_MS);
    });

    expect(done).toStrictEqual(['a']);
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('a work that fails') as unknown,
    );
  });
});
