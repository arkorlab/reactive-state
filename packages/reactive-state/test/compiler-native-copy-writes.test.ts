import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * A native Array method called on an imported list answers the list's own elements: a write through
 * an element of `list.slice()`, `list.filter(…)`, `list.concat()` writes the list's own element, as
 * one through an element of `Array.from(list)` does. The compile cannot tell, of an imported value,
 * that it is an array, so the call of `slice` read like a call of a member of an instance, which
 * answers nothing the instance's module holds of its own; the write through the copy was then not
 * seen as a write of the list. The element a numeric index names, and each element where the index is
 * one the compile cannot tell, retains the list's import itself, not a call of a member of it. The
 * copy's own members — `length`, the array itself, a key that names no element — hold nothing of it.
 */

/**
 * The names of the imports that the last statement of `code`, after an import of `original`, may
 * answer as a value: not as the answer of a call of a member of the import, nor of a helper it is
 * (`memberCall`, `returned`), which the module that holds the list has no function of the name for.
 */
function retained(code: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'copies.ts',
    `import { original } from './data'; declare const index: number; declare const row: { nested: { box: number }; count: number }; ${code}`,
  );
  const result = parsed.sourceFile.statements.at(-1);
  assert(result !== undefined && isExpressionStatement(result));
  return [
    ...new Set(
      heldByValue(result.expression, [])
        .filter((each) => {
          return (
            each.unresolved !== true &&
            each.local !== true &&
            each.memberCall !== true &&
            each.returned === undefined
          );
        })
        .map(({ imported }) => imported.name),
    ),
  ];
}

describe('an element of a native copy of an imported list', () => {
  it.each([
    ['slice, at a known index', 'original.slice()[0].nested.box;'],
    ['slice from a start, at a known index', 'original.slice(1)[0].nested.box;'],
    ['slice, at an unknown index', 'original.slice()[index].nested.box;'],
    ['slice, an unknown index and a member of the element', 'original.slice()[index].count;'],
    ['slice, an unknown index and no member', 'original.slice()[index];'],
    ['slice, at a computed index', 'original.slice()[index + 1].nested.box;'],
    ['concat, at a known index', 'original.concat()[0].nested.box;'],
    ['concat, at an unknown index', 'original.concat()[index].nested.box;'],
    [
      'filter by a function, at a known index',
      'original.filter((each) => each.count > 0)[0].nested.box;',
    ],
    [
      'filter by a function, at an unknown index',
      'original.filter((each) => each.count > 0)[index].count;',
    ],
    ['filter by Boolean, at a known index', 'original.filter(Boolean)[0].nested.box;'],
    ['map to a member of each, at a known index', 'original.map((each) => each.nested)[0].box;'],
    ['flat, at a known index', 'original.flat()[0].nested.box;'],
    ['flatMap, at an unknown index', 'original.flatMap((each) => [each])[index].nested.box;'],
    ['toSorted, at a known index', 'original.toSorted()[0].nested.box;'],
    ['toReversed, at an unknown index', 'original.toReversed()[index].nested.box;'],
    ['toSpliced, at a known index', 'original.toSpliced(0, 1)[0].nested.box;'],
    ['a copy of a copy, at a known index', 'original.slice().filter(Boolean)[0].nested.box;'],
    ['a copy of a copy, at an unknown index', 'original.slice().slice()[index].nested.box;'],
    ['a bracketed method name', 'original["slice"]()[index].nested.box;'],
    [
      'Array.from with a mapper, at a known index',
      'Array.from(original, (each) => each)[0].nested.box;',
    ],
    [
      'Array.from with a mapper, at an unknown index',
      'Array.from(original, (each) => each)[index].count;',
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    [
      'a copy kept under a name, at a known index',
      'const copy = original.slice(); copy[0].nested.box;',
    ],
    [
      'a copy kept under a name, at an unknown index',
      'const copy = original.slice(); copy[index].count;',
    ],
    [
      'a filtered copy kept under a name, at a loop index',
      'const copy = original.filter(Boolean); let out: unknown; for (let k = 0; k < copy.length; k += 1) { out = copy[k].count; } out;',
    ],
    ['a copy taken apart by a pattern', 'const [first] = original.slice(); first.nested.box;'],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['find, a member of the element', 'original.find((each) => each.count > 0).nested.box;'],
    ['find, the element', 'original.find((each) => each.count > 0);'],
    ['findLast, a member of the element', 'original.findLast((each) => each.count > 0).count;'],
    ['at, a member of the element', 'original.at(0).nested.box;'],
    ['at, the last element', 'original.at(-1);'],
  ])('keeps the import of the element %s selects', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['concat to a fresh list, an element of the imported', '[].concat(original)[0].nested.box;'],
    [
      'concat of a list to an imported one, at an unknown index',
      '[row].concat(original)[index].count;',
    ],
  ])('keeps the import of an argument of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['a slice that leaves the import out', '[original, { count: 0 }].slice(1)[0].count;'],
    [
      'a slice that leaves the import out, at an unknown index',
      '[original, { count: 0 }].slice(1)[index].count;',
    ],
    [
      'a list kept under a name, sliced past the import',
      'const mixed = [original, { count: 0 }]; mixed.slice(1)[0].count;',
    ],
    ['the fresh element at selects', '[original, { count: 0 }].at(1).count;'],
    ['the fresh element at selects, last', '[original, { count: 0 }].at(-1).count;'],
  ])('holds nothing of %s: the receiver is a list the compile reads', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });

  it.each([
    ['a slice from the import', '[original, { count: 0 }].slice(0)[0].count;'],
    ['the import at selects', '[original, { count: 0 }].at(0).count;'],
    [
      'a list kept under a name, sliced from the import',
      'const mixed = [original, { count: 0 }]; mixed.slice(0)[0].count;',
    ],
  ])('keeps the import of %s: the receiver is a list the compile reads', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    [
      'a list that is the import or a literal',
      'const either = index > 0 ? original : [{ count: 0 }]; either.slice()[0].count;',
    ],
    [
      'a literal that spreads the import, sliced past it',
      '[...original, { count: 0 }].slice(1)[0].count;',
    ],
    [
      'a literal that spreads the import, selected by at',
      '[...original, { count: 0 }].at(0).count;',
    ],
    [
      'a list that spreads the import, kept under a name',
      'const spread = [...original, { count: 0 }]; spread.slice()[index].count;',
    ],
    [
      'a list the import is put in after it is made',
      'const later = [{ count: 0 }]; later[1] = original[0]; later.slice(1)[0].count;',
    ],
  ])('keeps the import of %s: the receiver is a list the compile reads in part', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['its length', 'original.slice().length;'],
    ['a member that is no element', 'original.slice()["label"].nested.box;'],
    ['the copy itself', 'original.slice();'],
    ['the copy of a filter itself', 'original.filter(Boolean);'],
    ['a copy kept under a name, read whole', 'const copy = original.slice(); copy;'],
    ['a copy of fresh objects, at a known index', '[{ nested: { box: 0 } }].slice()[0].nested;'],
    [
      'a copy of fresh objects, at an unknown index',
      '[{ nested: { box: 0 } }].filter(Boolean)[index].nested;',
    ],
    [
      'a copy of a local list, at an unknown index',
      'const fresh = [row]; fresh.slice()[index].count;',
    ],
    ['a string', '"abc".slice(1)[0];'],
    ['a member of a method of no list', 'original.label.toUpperCase()[0];'],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});
