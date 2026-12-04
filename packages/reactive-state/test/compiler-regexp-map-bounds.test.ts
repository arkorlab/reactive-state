import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('native RegExp Map lookup bounds', () => {
  it('fails closed when a lookup has too many possible values', () => {
    const entries = Array.from({ length: 2050 }, (_, index) => `[${index},{$1:'fixed'}]`).join(',');
    const code = `export function Widget(key:number){return new Map([${entries}]).get(key).$1;}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  }, 30_000);

  it('terminates for a source Map containing itself', () => {
    const code =
      'export function Widget(){const map=new Map();map.set(0,map);return map.get(0).$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });
});
