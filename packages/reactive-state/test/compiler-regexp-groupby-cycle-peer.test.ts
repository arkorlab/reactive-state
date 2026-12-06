import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('object.groupBy capture source cycles', () => {
  it.each([
    'const a=b;const b=a;return Object.groupBy([a],()=>"ctor").ctor[0].$1;',
    'const f=g;const g=f;return Object.groupBy([/x/.constructor],f).ctor[0].$1;',
  ])('terminates the cyclic source %#', (body) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', `export function Capture(){${body}}`);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });
});
