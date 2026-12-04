import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('super argument source cycles', () => {
  it('terminates a source-only heritage cycle', () => {
    const source =
      'function A(){};class X extends Y{constructor(v){super(v)}};class Y extends X{constructor(v){super(v)}};export function Capture(){return new X(/x/).constructor.$1}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  });

  it('tracks a deep finite sequence of original frames', () => {
    const classes = Array.from({ length: 60 }, (_, index) => {
      const parent = index === 0 ? 'Base' : `C${index - 1}`;
      return `class C${index} extends ${parent}{constructor(v){super(v)}}`;
    }).join(';');
    const source = `function Base(v){return v};${classes};export function Capture(){return new C59(/x/).constructor.$1}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  });
});
