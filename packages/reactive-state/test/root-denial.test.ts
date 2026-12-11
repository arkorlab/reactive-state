import { describe, expect, it } from 'vitest';

import type { Frame, RenderStatus } from '../src/program.ts';
import { type Denial, shows } from '../src/react/root-denial.ts';
import { frameAt } from './support/page.ts';

describe('a root denied by its stream', () => {
  it.each([
    { showing: true, status: 'rendered' },
    { showing: true, status: 'forbidden' },
    { showing: true, status: 'unauthenticated' },
  ] as const)(
    'shows the answer of a $status request at the denial revision',
    ({ showing, status }) => {
      const frame = frameAt(3, {});
      const checked = new WeakMap<Frame, RenderStatus>([[frame, status]]);
      const denial: Denial = { checked, revision: frame.revision, rootKey: frame.rootKey };

      expect(shows(frame, new Map([[frame.rootKey, denial]]))).toBe(showing);
    },
  );

  it('hides a frame no request answered at the denial revision', () => {
    const frame = frameAt(3, {});
    const checked = new WeakMap<Frame, RenderStatus>();
    const denial: Denial = { checked, revision: frame.revision, rootKey: frame.rootKey };

    expect(shows(frame, new Map([[frame.rootKey, denial]]))).toBe(false);
  });
});
