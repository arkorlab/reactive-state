import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('native RegExp race input bounds', () => {
  it('conservatively marks an oversized native race iterable', () => {
    const items = Array.from({ length: 2050 }, () => '"fixed"').join(',');
    const code = `export async function Widget(){const C=await Promise.race([${items}]);return C.$1;}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);
    const input = firstIn([parsed.sourceFile], untrackedAt, () => false);

    expect(input).toBeDefined();
  });

  it('terminates for a self-referential source-written race', () => {
    const code = 'export async function Widget(){let C;C=Promise.race([C]);return (await C)?.$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);
    const input = firstIn([parsed.sourceFile], untrackedAt, () => false);

    expect(input).toBeUndefined();
  });
});
