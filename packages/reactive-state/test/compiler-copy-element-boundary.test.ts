import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * The keys below an element of a native copy of a list (or of a spread or an iteration of it) are
 * the element's, not the list's. The compile cannot tell, of an import, that it is a list, so the
 * keys of `copy[0].settings.nested` were handed to the import as its own: the import was read at
 * `settings.nested`, which the module that exports a list reads as the position `settings` and the
 * key `nested` of each element, missing an import nested under `settings` (and taking one under the
 * element's own `nested` for it). The import is read whole, as it is for an unknown index.
 */

/**
 * The imports, each as `name:path`, that the last statement of `code`, after the imports of
 * `original`, `other` and a namespace `data`, may answer as a value: not as the answer of a call of
 * a member of the import, nor of a helper it is, which the module that holds the list has no
 * function of the name for.
 */
function origins(code: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'copies.ts',
    `import { original, other } from './data'; import * as data from './data'; declare const index: number; ${code}`,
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
        .map(({ imported, path }) => `${imported.name}:${path.join('.')}`),
    ),
  ].toSorted((left, right) => left.localeCompare(right));
}

/**
 * What the module that exports a list written as `list` holds, of the paths the import of it was
 * read at in `copy`: the lookup the module that makes the copy leaves to the one that exports.
 */
function exported(copy: string, list: string): readonly string[] {
  const paths = origins(copy)
    .filter((each) => each.startsWith('original:'))
    .map((each) => each.slice('original:'.length).split('.').filter(Boolean));
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'data.ts',
    `import { original, other } from './shared'; const rows = ${list}; rows;`,
  );
  const result = parsed.sourceFile.statements.at(-1);
  assert(result !== undefined && isExpressionStatement(result));
  const { expression } = result;
  return [
    ...new Set(
      paths.flatMap((path) => {
        return heldByValue(expression, path)
          .filter((each) => each.unresolved !== true && each.local !== true)
          .map(({ imported }) => imported.name);
      }),
    ),
  ].toSorted((left, right) => left.localeCompare(right));
}

describe('the keys below an element of a copy of an imported list', () => {
  it.each([
    ['slice', 'original.slice()[0].settings.nested;'],
    ['slice from a start', 'original.slice(1)[0].settings.nested;'],
    ['concat', 'original.concat()[0].settings.nested;'],
    ['filter by a function', 'original.filter((each) => each.count > 0)[0].settings.nested;'],
    ['filter by Boolean', 'original.filter(Boolean)[0].settings.nested;'],
    ['map to the element', 'original.map((each) => each)[0].settings.nested;'],
    ['map to a member of the element', 'original.map((each) => each.settings)[0].nested;'],
    ['flat', 'original.flat()[0].settings.nested;'],
    ['toSorted', 'original.toSorted()[0].settings.nested;'],
    ['a copy of a copy', 'original.slice().filter(Boolean)[0].settings.nested;'],
    ['a bracketed method name', 'original["slice"]()[0].settings.nested;'],
    ['slice, three keys below the element', 'original.slice()[0].a.b.c;'],
    ['slice, a second position', 'original.slice()[1].settings.nested;'],
    ['Array.from', 'Array.from(original)[0].settings.nested;'],
    ['Array.from, a second position', 'Array.from(original)[1].settings.nested;'],
    ['Array.from with a mapper', 'Array.from(original, (each) => each)[0].settings.nested;'],
    ['a copy kept under a name', 'const copy = original.slice(); copy[0].settings.nested;'],
    ['the list kept under a name', 'const list = original; list.slice()[0].settings.nested;'],
    ['a spread of the copy', '[...original.slice()][0].settings.nested;'],
    ['a spread of the list', '[...original][0].settings.nested;'],
    ['an unknown position below the element', 'original.slice()[0].items[index].count;'],
  ])('reads the imported list whole, as the list is, for %s', (_name, code) => {
    expect(origins(code)).toStrictEqual(['original:']);
  });

  it.each([
    ['at', 'original.at(0).settings.nested;'],
    ['find', 'original.find((each) => each.count > 0).settings.nested;'],
    ['findLast', 'original.findLast((each) => each.count > 0).settings.nested;'],
  ])('reads the imported list whole, as the list is, for the element %s selects', (_name, code) => {
    expect(origins(code)).toStrictEqual(['original:']);
  });

  it.each([
    ['a member of an import', 'original.rows.slice()[0].settings.nested;', ['original:']],
    ['a member of a namespace import', 'data.rows.slice()[0].settings.nested;', ['rows:']],
  ])('reads the list %s is whole, as the list is', (_name, code, expected) => {
    expect(origins(code)).toStrictEqual(expected);
  });

  it.each([
    ['slice', 'original.slice()[0].settings.nested;'],
    ['concat', 'original.concat()[0].settings.nested;'],
    ['filter', 'original.filter(Boolean)[0].settings.nested;'],
    ['Array.from', 'Array.from(original)[0].settings.nested;'],
    ['Array.from with a mapper', 'Array.from(original, (each) => each)[0].settings.nested;'],
    ['at', 'original.at(0).settings.nested;'],
    ['find', 'original.find(Boolean).settings.nested;'],
  ])('is read by the module that exports the list as its own, for %s', (_name, code) => {
    const list = '[{ nested: other, settings: { nested: original } }]';

    expect(exported(code, list)).toContain('original');
  });

  it.each([
    ['its length', 'original.slice().length;'],
    ['a member that is no element', 'original.slice()["label"].settings.nested;'],
    ['a copy of fresh objects', '[{ settings: { nested: {} } }].slice()[0].settings.nested;'],
    ['Array.from of a string', 'Array.from("abc")[0];'],
  ])('holds nothing of %s', (_name, code) => {
    expect(origins(code)).toStrictEqual([]);
  });
});

describe('a read of an imported list that names its own keys', () => {
  it.each([
    ['a known index', 'original[0].settings.nested;', ['original:0.settings.nested']],
    ['a known index, then an unknown key', 'original[0].list[index].count;', ['original:0.list']],
    ['a member', 'original.label;', ['original:label']],
  ])('keeps the path for %s', (_name, code, expected) => {
    expect(origins(code)).toStrictEqual(expected);
  });

  it.each([
    [
      'a method of a local class that makes a fresh row',
      'class Repo { constructor(readonly db: unknown) {} find(id: number) { return { draft: {}, id }; } } const repo = new Repo(original); repo.find(1).draft;',
    ],
    [
      'a method of a local object that makes fresh rows',
      'const repo = { slice() { return [{ draft: {} }]; }, owner: original }; repo.slice()[0].draft;',
    ],
  ])('reads nothing of an import a receiver holds for %s', (_name, code) => {
    expect(origins(code)).toStrictEqual([]);
  });
});
