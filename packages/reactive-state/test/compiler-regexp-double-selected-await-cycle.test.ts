import { describe, expect, it } from 'vitest';

import { globalPathOf } from '../src/compiler/code-globals.ts';
import { regexpConstructorCapture } from '../src/compiler/render-regexp-capture.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { firstIn, untrackedAt } from '../src/compiler/untracked-reads.ts';

describe('selected double await source bounds', () => {
  it('terminates on a self-referential fulfilled source', () => {
    const code =
      'export async function Widget(){let row;row=await Promise.resolve({box:row});const C=await row.box;return C.$1;}';
    using api = openTypeScript();
    using parsed = parseModule(api, 'capture.tsx', code);

    expect(() => firstIn([parsed.sourceFile], untrackedAt, () => false)).not.toThrow();
  });
});

describe('awaited regular expression holders in continuations', () => {
  it.each([
    [
      'const boxed = await Promise.try(() => ({ inner: Promise.resolve(/sample/.constructor) })); const C = await boxed.inner;',
      true,
    ],
    [
      'const boxed = await Promise.try(() => ({ inner: Promise.resolve(/sample/.constructor) })); const C = boxed.inner;',
      false,
    ],
    [
      'const boxed = await Promise.resolve(1).then(() => ({ inner: Promise.resolve(/sample/.constructor) })); const C = await boxed.inner;',
      true,
    ],
    [
      'const boxed = await Promise.resolve(1).then(() => ({ inner: Promise.resolve(/sample/.constructor) })); const C = boxed.inner;',
      false,
    ],
  ] as const)('tracks the regular expression in %s', (source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'capture.tsx',
      `export async function Widget(){${source}return <p>{C['$1']}</p>;}`,
    );

    expect(
      firstIn(
        [parsed.sourceFile],
        (node) => regexpConstructorCapture(node, globalPathOf),
        () => false,
      ) !== undefined,
    ).toBe(expected);
  });
});
