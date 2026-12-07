import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('saved selected array field bounds', () => {
  it('fails closed on a growing member alias cycle', () => {
    const code =
      'export async function Widget(){let row;row=row.x;const C=await row.box;return C.$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  }, 30_000);
});
