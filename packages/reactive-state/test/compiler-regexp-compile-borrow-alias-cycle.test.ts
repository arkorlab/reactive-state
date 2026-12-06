import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('borrowed compile tuple alias cycles', () => {
  it('terminates on cyclic tuple aliases', () => {
    const source =
      'export function Widget(){const a=b;const b=a;return Reflect.apply(...a).constructor.$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });
});
