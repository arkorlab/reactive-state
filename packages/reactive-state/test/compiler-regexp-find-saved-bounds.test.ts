import { describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('saved array field source bounds', () => {
  it('terminates a recursive whole alias', () => {
    const source =
      'export async function Widget(){let row;row=row;const C=await row.box;return <p>{C.$1}</p>}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });

  it('conservatively bounds growing selected alias paths', () => {
    const source =
      'export async function Widget(){let row;({x:row}=row);const C=await row.box;return <p>{C.$1}</p>}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', source);

    expect(firstIn([parsed.sourceFile], untrackedAt, () => false)).toBeDefined();
  });
});
