import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('regexp indexed input bounds', () => {
  it('terminates on cyclic array alias', () => {
    const code = 'export function Widget(){let a;a=[...a];return a[0].box.$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });

  it('fails closed on too many selected elements', () => {
    const rows = Array.from({ length: 2050 }, () => '{box:{$1:"fixed"}}').join(',');
    const code = `export function Widget(i:number){return [${rows}][i].box.$1;}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  }, 30_000);
});
