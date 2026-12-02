import { describe, expect, it, vi } from 'vitest';

import { Call } from '../src/authority/evaluation.ts';

const TIMER_MAXIMUM_MS = 2_147_483_647;
const MARGIN_MS = 20;

describe('authority call deadlines', () => {
  it('keeps the configured timeout for ordinary calls', () => {
    vi.useFakeTimers({ toFake: ['clearTimeout', 'performance', 'setTimeout'] });
    const call = new Call('The fixture call', MARGIN_MS);
    try {
      vi.advanceTimersByTime(MARGIN_MS - 1);

      expect(call.fault).toBeUndefined();

      vi.advanceTimersByTime(1);

      expect(call.fault?.error).toBeInstanceOf(Error);
    } finally {
      call.close();
      vi.useRealTimers();
    }
  });

  it('waits across the timer limit for a later absolute deadline', () => {
    vi.useFakeTimers({ toFake: ['clearTimeout', 'performance', 'setTimeout'] });
    const duration = TIMER_MAXIMUM_MS + MARGIN_MS;
    const call = new Call('The fixture call', duration, true, performance.now() + duration);
    try {
      vi.advanceTimersByTime(TIMER_MAXIMUM_MS);

      expect(call.fault).toBeUndefined();

      vi.advanceTimersByTime(MARGIN_MS);

      expect(call.fault?.error).toBeInstanceOf(Error);
    } finally {
      call.close();
      vi.useRealTimers();
    }
  });

  it.each([
    { when: 'closes', timeout: false },
    { when: 'times out', timeout: true },
  ])('ends pending descendants when the enclosing call $when', async ({ timeout }) => {
    vi.useFakeTimers({ toFake: ['clearTimeout', 'performance', 'setTimeout'] });
    const parent = new Call('The parent call', MARGIN_MS);
    const child = new Call('The child call', MARGIN_MS, parent);
    const grandchild = new Call('The grandchild call', MARGIN_MS, child);
    const body = Promise.withResolvers<undefined>();
    const rejected = vi.fn<(error: unknown) => void>();
    const run = async (): Promise<void> => {
      try {
        await grandchild.within(() => body.promise);
      } catch (error) {
        rejected(error);
      }
    };
    const pending = run();
    try {
      if (!timeout) parent.close();
      await vi.advanceTimersByTimeAsync(MARGIN_MS);

      const observed = rejected.mock.calls[0]?.[0];
      const fault = parent.fault?.error;

      expect(child.settled).toBe(true);
      expect(grandchild.settled).toBe(true);
      expect(rejected).toHaveBeenCalledTimes(1);
      expect(observed).toBeInstanceOf(Error);
      expect(fault).toBe(timeout ? observed : undefined);
      expect(child.fault?.error).toBe(fault);
      expect(grandchild.fault?.error).toBe(fault);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      body.resolve(undefined);
      await pending;
      grandchild.close();
      child.close();
      parent.close();
      vi.useRealTimers();
    }
  });

  it('keeps a child closed when made after its enclosing call closes', async () => {
    const parent = new Call('The parent call', MARGIN_MS);
    parent.close();
    const child = new Call('The child call', MARGIN_MS, parent);
    const body = vi.fn(() => Promise.resolve('answered'));
    try {
      await expect(child.within(body)).rejects.toThrow('after it had settled');

      expect(child.settled).toBe(true);
      expect(body).not.toHaveBeenCalled();
    } finally {
      child.close();
    }
  });

  it('observes cancellation when a body closes its call and then throws', async () => {
    const call = new Call('The fixture call', MARGIN_MS);
    const problem = new Error('The fixture body failed.');
    try {
      const pending = call.within(() => {
        call.close();
        throw problem;
      });

      await expect(pending).rejects.toBe(problem);
    } finally {
      call.close();
    }
  });
});
