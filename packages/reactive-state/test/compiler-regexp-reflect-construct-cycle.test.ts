import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('regexp reflected construction', () => {
  it('terminates when constructor aliases form a cycle', () => {
    const source =
      'export function Widget(){let a,b;a=b;b=a;return Reflect.construct(a,[]).constructor.$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });
});
