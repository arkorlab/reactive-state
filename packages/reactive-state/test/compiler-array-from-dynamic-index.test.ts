import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * `Array.from` of a list copies its elements, not the objects in them: a write through an element of
 * the copy writes the list's own. The element a numeric index names retains the list's import, and
 * so does any element where the index is one the compile cannot tell (`index`, a loop's `k`,
 * `index + 1`): each may be the one the write reaches. A member of the copy that is no element, its
 * `length` among them, and a list of fresh values, hold nothing of the import.
 */

/** The names of the imports that the last statement of `code`, after an import of `original`, may answer. */
function retained(code: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'copies.ts',
    `import { original } from './data'; declare const index: number; ${code}`,
  );
  const result = parsed.sourceFile.statements.at(-1);
  assert(result !== undefined && isExpressionStatement(result));
  return [
    ...new Set(
      heldByValue(result.expression, [])
        .filter((each) => each.unresolved !== true && each.local !== true)
        .map(({ imported }) => imported.name),
    ),
  ];
}

describe('an element of an Array.from copy of an imported list', () => {
  it.each([
    ['a known index', 'Array.from(original)[0].nested.box;'],
    ['a copy kept under a name, at a known index', 'const copy = Array.from(original); copy[0];'],
    ['an unknown index', 'Array.from(original)[index].nested.box;'],
    ['an unknown index and a member of the element', 'Array.from(original)[index].count;'],
    ['an unknown index and no member', 'Array.from(original)[index];'],
    ['a computed index', 'Array.from(original)[index + 1].nested.box;'],
    [
      'a loop index',
      'let out: unknown; for (let k = 0; k < 3; k += 1) { out = Array.from(original)[k].nested.box; } out;',
    ],
    [
      'a copy kept under a name, at an unknown index',
      'const copy = Array.from(original); copy[index].nested.box;',
    ],
    [
      'a copy kept under a name, at a loop index',
      'const copy = Array.from(original); let out: unknown; for (let k = 0; k < copy.length; k += 1) { out = copy[k].count; } out;',
    ],
    ['a copy of a copy', 'Array.from(Array.from(original))[index].nested.box;'],
    ['a spread of the copy', '[...Array.from(original)][index].nested.box;'],
    ['a list written beside a fresh one', 'Array.from([{}, original])[index].nested.box;'],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['its length', 'Array.from(original).length;'],
    ['a member that is no element', 'Array.from(original)["label"].nested.box;'],
    ['a list of fresh objects, at an unknown index', 'Array.from([{ nested: {} }])[index].nested;'],
    ['a copy of fresh objects kept under a name', 'const copy = Array.from([{}]); copy[index];'],
    ['a string', 'Array.from("abc")[index];'],
    ['an array-like of a length', 'Array.from({ length: 3 })[index];'],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});
