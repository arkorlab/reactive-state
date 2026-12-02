import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('awaited regexp source traversal', () => {
  it('stops on recursive source-known async calls', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'await-cycle.tsx',
      'async function cycle():Promise<any>{return await cycle()}async function Widget(){const C=await cycle();return <p>{C.$1}</p>}',
    );

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeUndefined();
  });
});
