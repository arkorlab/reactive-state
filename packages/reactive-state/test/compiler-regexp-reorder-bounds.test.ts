import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('regexp array reorder source bounds', () => {
  it('terminates for cyclic receiver aliases', () => {
    const code = 'export function Widget(){let values;values=values;return values.sort()[0].$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });

  it('terminates when conditional sources form a repeated DAG', () => {
    const layers = Array.from({ length: 18 }, (_, n) => `const v${n + 1}=flag()?v${n}:v${n};`).join(
      '',
    );
    const code = `export function Widget(){function flag(){return true};const v0=[{$1:'fixed'}];${layers}return v18.sort()[0].$1;}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  }, 30_000);
});
