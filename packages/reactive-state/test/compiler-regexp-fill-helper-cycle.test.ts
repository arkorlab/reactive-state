import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('fill argument helper cycles', () => {
  it('terminates when a fill argument helper recursively returns itself', () => {
    const source = `export function Widget(){function args(){return args()} return Array.prototype.fill.apply([{$1:'fixed'}],args())[0].$1}`;
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });
});
