import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('native iterator capture bounds', () => {
  it('marks an oversized source conservatively', () => {
    const values = Array.from({ length: 2050 }, () => '"fixed"').join(',');
    const source = `export function Widget(){return [${values}].values().next().value.$1;}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  });

  it('stops on an iterator alias cycle', () => {
    const source = 'export function Widget(){let a,b;a=b;b=a;return a.next().value.$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeUndefined();
  });
});
