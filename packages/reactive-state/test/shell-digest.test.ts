import { describe, expect, it, vi } from 'vitest';

import { SHELL_BACK_ENDS } from './support/back-ends.ts';
import { openShells, quiet, shellOf } from './support/shell-fixture.ts';

/**
 * What a shell's digest is taken of (`shell-render.ts`): the tree the host renders, assembled —
 * never the render's own skeleton — so that a shared child in it is written by its own digest
 * (`rendering-digest.ts`), not walked whole on each evaluation of the shell.
 */

/** Each rendering `renderingDigest` was handed, in turn. */
const handed = vi.hoisted((): unknown[] => []);

vi.mock(import('../src/authority/rendering-digest.ts'), async (original) => {
  const actual = await original();
  return {
    renderingDigest: (rendering: unknown): string => {
      handed.push(rendering);
      return actual.renderingDigest(rendering);
    },
  };
});

/** The kinds of the nodes `value` holds, anywhere within it. */
function kindsIn(value: unknown): ReadonlySet<string> {
  const kinds = new Set<string>();
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const at = pending.pop();
    if (Array.isArray(at)) {
      pending.push(...(at as readonly unknown[]));
    } else if (typeof at === 'object' && at !== null) {
      const record = at as Readonly<Record<string, unknown>>;
      if (typeof record['kind'] === 'string') {
        kinds.add(record['kind']);
      }
      pending.push(...Object.values(record));
    }
  }
  return kinds;
}

describe.each(SHELL_BACK_ENDS)('a shell’s digest, of $name', (backEnd) => {
  it('is taken of the tree the host renders, its board a shared child', async () => {
    handed.length = 0;
    const { ask } = await openShells(backEnd);
    await ask('/hubs/p1');
    await quiet();
    shellOf(await ask('/hubs/p1'));

    const seen = handed.map((rendering) => {
      const kinds = kindsIn(rendering);
      return { shared: kinds.has('shared'), skeleton: kinds.has('instance') };
    });

    expect(seen.length).toBeGreaterThan(0);
    expect(seen).toStrictEqual(seen.map(() => ({ shared: true, skeleton: false })));
  });
});
