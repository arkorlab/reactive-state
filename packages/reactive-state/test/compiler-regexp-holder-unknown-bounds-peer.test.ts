import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('regexp unknown holder bounds', () => {
  it('terminates on self-referential holder fields', () => {
    const source =
      'export function Widget(){const h={};h.self=h;const key=String.fromCharCode(67);return h[key].self.$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });

  it('leaves a small fixed field inventory quiet', () => {
    const source = `export function Widget(){const h={C:{$1:'fixed'},D:{$1:'fixed'}};const key=String.fromCharCode(67);return h[key].$1;}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeUndefined();
  });

  it('fails closed on excessive possible fields', () => {
    const fields = Array.from({ length: 2050 }, (_, index) => `k${index}:{$1:'fixed'}`).join(',');
    const source = `export function Widget(){const h={${fields}};const key=String.fromCharCode(67);return h[key].$1;}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  }, 30_000);
});
