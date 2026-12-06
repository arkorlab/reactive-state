import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('selected double await source bounds', () => {
  it('terminates on a self-referential fulfilled source', () => {
    const code =
      'export async function Widget(){let row;row=await Promise.resolve({box:row});const C=await row.box;return C.$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });
});
