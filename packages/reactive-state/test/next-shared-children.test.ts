import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { keepSharedTree, keptSharedTree } from '../src/next/shared-children.ts';

describe('the kept tree of a shared child', () => {
  it('expires after a minute, even when nothing else was kept', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    keepSharedTree('child', 'digest', 'shared contents');

    vi.advanceTimersByTime(60_000);

    expect(keptSharedTree('child', 'digest')).toBe('shared contents');

    vi.advanceTimersByTime(1);

    expect(() => keptSharedTree('child', 'digest')).toThrow('No tree of the shared child');
  });
});
