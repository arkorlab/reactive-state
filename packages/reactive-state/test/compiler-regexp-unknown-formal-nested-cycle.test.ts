import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('unknown nested formal selection', () => {
  it('terminates when a selected holder points to itself', () => {
    const source =
      'export function Widget(){const h={};h.box=h;const key=String.fromCharCode(67);return h.box[key].$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });
});
