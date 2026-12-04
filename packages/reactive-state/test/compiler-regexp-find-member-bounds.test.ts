import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('regexp selected array member bounds', () => {
  it('conservatively marks an oversized selected array', () => {
    const items = Array.from({ length: 2050 }, () => '{box:{$1:"fixed"}}').join(',');
    const source = `export function Widget(){return <p>{[${items}].find(()=>true).box.$1}</p>}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  });

  it('terminates a source-written recursive selection', () => {
    const source =
      'export function Widget(){let a=[];a=[a];return <p>{a.find(()=>true).box.$1}</p>}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });
});
