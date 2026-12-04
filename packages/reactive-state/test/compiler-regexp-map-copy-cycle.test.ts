import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('native RegExp copied Map bounds', () => {
  it('fails closed on a cyclic copied Map source', () => {
    const code = 'export function Widget(){const m=new Map(m);return new Map(m).get(0).$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  });

  it('traverses a deep saved copy chain without recursion', () => {
    const copies = Array.from(
      { length: 40 },
      (_, index) => `const m${index + 1}=new Map(m${index});`,
    ).join('');
    const code = `export function Widget(){const m0=new Map([[0,/x/.constructor]]);${copies}return new Map(m40).get(0).$1;}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  }, 30_000);
});
