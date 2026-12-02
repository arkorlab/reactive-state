import { describe, expect, it } from 'vitest';

import { nativeBindInSight, prepareNativeBind } from '../src/compiler/native-bind-sight.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('native bind in the modules in sight', () => {
  it('retains an exclusion when a later program shares an excluded module', () => {
    using api = openTypeScript();
    using open = parseModule(api, 'open.ts', 'export const host = globalThis;');
    using shared = parseModule(api, 'shared.ts', 'export const label = "shared";');
    using added = parseModule(api, 'added.ts', 'export const label = "added";');
    const sources = new Map([
      ['added.ts', added.sourceFile],
      ['open.ts', open.sourceFile],
      ['shared.ts', shared.sourceFile],
    ]);
    const parse = (file: string) => sources.get(file)!;

    prepareNativeBind(['shared.ts'], parse);

    expect(nativeBindInSight(shared.sourceFile)).toBe(true);

    prepareNativeBind(['open.ts', 'shared.ts'], parse);

    expect(nativeBindInSight(shared.sourceFile)).toBe(false);

    prepareNativeBind(['shared.ts', 'added.ts'], parse);

    expect(nativeBindInSight(added.sourceFile)).toBe(false);
  });

  it.each([
    { source: 'export const held = globalThis;', closed: false },
    { source: 'const held = globalThis; export { held };', closed: false },
    { source: 'const held = globalThis; export { held as host };', closed: false },
    { source: 'const held = globalThis; export type { held };', closed: true },
    { source: 'const held = globalThis; export { type held };', closed: true },
    { source: 'const held = globalThis; export { held } from "./other";', closed: true },
    {
      source:
        'const held = "sample"; export { held }; function local() { const held = globalThis; }',
      closed: true,
    },
    {
      source:
        'const held = "sample"; export { held }; for (const held = globalThis; false;) { void typeof held.Math; }',
      closed: true,
    },
  ])('accounts for runtime exports in $source', ({ closed, source }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'module.ts', source);
    prepareNativeBind(['module.ts'], () => parsed.sourceFile);

    expect(nativeBindInSight(parsed.sourceFile)).toBe(closed);
  });
});
