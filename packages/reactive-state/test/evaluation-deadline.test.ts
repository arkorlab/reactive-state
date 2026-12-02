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
});
