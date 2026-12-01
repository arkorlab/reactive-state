import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';
const LIMITS = { depth: 18, milliseconds: 3000 } as const;

describe('native RegExp conditional DAG analysis', () => {
  it('classifies shared source nodes within a finite worklist', () => {
    const declarations = ['const v0 = {$1:"fixed"};'];
    for (let i = 1; i <= LIMITS.depth; i++)
      declarations.push(`const v${i}=flag?v${i - 1}:v${i - 1};`);
    const code = `function helper(flag:boolean){${declarations.join('')} return v${LIMITS.depth}.$1;}export function Widget(){return <p>{helper(true)}</p>}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);
    const start = performance.now();
    const input = firstIn([parsed.sourceFile], untrackedAt, () => false);

    expect(input).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(LIMITS.milliseconds);
  });
});
