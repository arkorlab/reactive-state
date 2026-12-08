import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * `new Map(map)` is a shallow copy: the entries of the copy are the entries of `map`, so a value an
 * import supplied to `map` is still the value a `get` of the copy answers, and a write through it
 * writes the import. A lookup reads the Map it copies as it reads a Map written in place, and
 * answers no more than the entries it reads: a copy chain the compile reads to its end is not an
 * input it cannot read (`compiler-imported-collection-copies.test.ts`).
 */

/** The names of the imports that the last statement of `code`, after an import of `original`, may answer. */
function retained(code: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(api, 'copies.ts', `import { original } from './data'; ${code}`);
  const result = parsed.sourceFile.statements.at(-1);
  assert(result !== undefined && isExpressionStatement(result));
  return [
    ...new Set(
      heldByValue(result.expression, [])
        .filter((each) => each.unresolved !== true)
        .map(({ imported }) => imported.name),
    ),
  ];
}

const ENTRY = "const first = new Map([['item', original]]);";

describe('a lookup in a Map copied from another', () => {
  it.each([
    [
      "a copy written in place of the lookup's receiver",
      "new Map(new Map([['item', original]])).get('item');",
    ],
    ['a copy kept under a name', `${ENTRY} const copy = new Map(first); copy.get('item');`],
    ['a copy of a copy', `${ENTRY} const copy = new Map(new Map(first)); copy.get('item');`],
    [
      'a copy of a copy kept under names',
      `${ENTRY} const copy = new Map(first); const again = new Map(copy); again.get('item');`,
    ],
    [
      'a Map filled with set',
      "const first = new Map(); first.set('item', original); const copy = new Map(first); copy.get('item');",
    ],
    [
      'an entry another key was set beside',
      `${ENTRY} const copy = new Map(first); copy.set('other', 1); copy.get('item');`,
    ],
    [
      'an entry the source replaced after the copy',
      `${ENTRY} const copy = new Map(first); first.set('item', {}); copy.get('item');`,
    ],
    ['a member of the entry', `${ENTRY} const copy = new Map(first); copy.get('item')!.inner;`],
    [
      'a member of an object the entry holds',
      "const first = new Map([['item', { inner: original }]]); const copy = new Map(first); copy.get('item')!.inner;",
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['another key', `${ENTRY} const copy = new Map(first); copy.get('other');`],
    [
      'an entry the copy replaced',
      `${ENTRY} const copy = new Map(first); copy.set('item', {}); copy.get('item');`,
    ],
    [
      'an entry that holds a fresh object',
      "const first = new Map([['item', {}]]); const copy = new Map(first); copy.get('item');",
    ],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});
