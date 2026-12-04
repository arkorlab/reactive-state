import { describe, expect, it } from 'vitest';

import type { Frame, RenderStatus } from '../src/program.ts';
import { type Denial, shows } from '../src/react/root-denial.ts';
import { frameAt } from './support/page.ts';

describe('a root denied by its stream', () => {
  it.each([
    { showing: true, status: 'rendered' },
    { showing: false, status: 'forbidden' },
    { showing: false, status: 'unauthenticated' },
  ] as const)('checks a $status answer at the denial revision', ({ showing, status }) => {
    const frame = frameAt(3, {});
    const checked = new WeakMap<Frame, RenderStatus>([[frame, status]]);
    const denial: Denial = { checked, revision: frame.revision, rootKey: frame.rootKey };

    expect(shows(frame, new Map([[frame.rootKey, denial]]))).toBe(showing);
  });
});
