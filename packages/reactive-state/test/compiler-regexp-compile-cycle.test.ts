import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('regexp compile receiver cycles', () => {
  it('terminates for cyclic bound aliases', () => {
    const source =
      'export function Widget(){const a=b.bind(/x/);const b=a.bind(/x/);return a().constructor.$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });
});
