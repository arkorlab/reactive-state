import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * A Map or a Set made of an input holds the elements of that input: a shallow copy of a collection
 * an import supplies shares each entry with it, so a lookup or an iteration of the copy answers
 * the import's own values, and a write through one writes the import. A collection made of a
 * written list the compile reads is read for what that list holds, and one made of an input it
 * cannot read (an imported collection, a mapped or spread list, another collection) holds what the
 * input may.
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
        .filter((each) => each.unresolved !== true && each.local !== true)
        .map(({ imported }) => imported.name),
    ),
  ];
}

describe('a lookup in a Map made of an input the compile cannot read', () => {
  it.each([
    ['an imported collection', "new Map(original).get('a');"],
    ['an imported collection kept under a name', "const copy = new Map(original); copy.get('a');"],
    ['a member of the entry', "const copy = new Map(original); copy.get('a')!.stock;"],
    ['a spread list', "new Map([...original]).get('a');"],
    ['a mapped list', 'new Map(original.map((item) => [item.id, item])).get(1);'],
    [
      'entries of an object that holds the import',
      "new Map(Object.entries({ a: original })).get('a');",
    ],
    ['a copy of a copy', "new Map(new Map(original)).get('a');"],
    [
      'a copy of a copy kept under names',
      "const copy = new Map(original); const again = new Map(copy); again.get('a');",
    ],
    [
      'an entry another key was set beside',
      "const copy = new Map(original); copy.set('b', {}); copy.get('a');",
    ],
    [
      'a formal the caller hands the import',
      "function copied(map: Map<string, unknown>) { return new Map(map).get('a'); } copied(original);",
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['entries that hold a fresh object', "new Map(Object.entries({ a: {} })).get('a');"],
    ['an empty Map', "new Map().get('a');"],
    ['no input', "new Map(null).get('a');"],
    [
      'an entry the copy replaced',
      "const copy = new Map(original); copy.set('a', {}); copy.get('a');",
    ],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});

describe('an iteration of a Set or a Map made of an input', () => {
  it.each([
    ['a spread Set of an import', '[...new Set(original)][0];'],
    ['a spread Set of a written list', '[...new Set([original])][0];'],
    ['a Set kept under a name', 'const copy = new Set(original); [...copy][0];'],
    ['an Array.from of a Set', 'Array.from(new Set(original))[0];'],
    ['a Set of a mapped list', '[...new Set(original.map((item) => item.group))][0];'],
    ['a Set of a Set', '[...new Set(new Set(original))][0];'],
    ['the entries of a spread Map', '[...new Map(original)][0];'],
    ['the value of an entry of a Map', "[...new Map([['a', original]])][0][1];"],
    [
      'a loop over a Set',
      'let out: unknown; for (const item of new Set(original)) { out = item; } out;',
    ],
    [
      'a loop over a Map',
      'let out: unknown; for (const [key, value] of new Map(original)) { out = value; } out;',
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['a Set of fresh objects', '[...new Set([{}])][0];'],
    ['a Set of numbers', '[...new Set([1, 2])][0];'],
    ['a Map of fresh objects', "[...new Map([['a', {}]])][0][1];"],
    [
      'a loop over a Set of fresh objects',
      'let out: unknown; for (const item of new Set([{}])) { out = item; } out;',
    ],
    ['a WeakSet, which cannot be iterated', '[...new WeakSet([original])][0];'],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});

describe('a lookup in Maps made of each other, or of themselves', () => {
  it.each([
    [
      'two Maps made of each other',
      "declare const flag: boolean; const a: Map<string, any> = new Map(flag ? b.get('k') : undefined); const b: Map<string, any> = new Map(flag ? a.get('k') : undefined); a.get('x');",
      [],
    ],
    [
      'two Maps copied from each other',
      "const a: Map<string, any> = new Map(b); const b: Map<string, any> = new Map(a); a.get('x');",
      [],
    ],
    [
      'a Map made of its own lookup',
      "declare const flag: boolean; const a: Map<string, any> = new Map(flag ? a.get('k') : undefined); a.get('x');",
      [],
    ],
    [
      'two Maps made of each other, one of an import',
      "declare const flag: boolean; const a: Map<string, any> = new Map(flag ? b.get('k') : original); const b: Map<string, any> = new Map(flag ? a.get('k') : undefined); a.get('x');",
      ['original'],
    ],
    [
      'a Map made of its own lookup or an import',
      "declare const flag: boolean; const a: Map<string, any> = new Map(flag ? a.get('k') : original); a.get('x');",
      ['original'],
    ],
  ])('is read to its end, as %s', (_name, code, names) => {
    expect(retained(code)).toStrictEqual(names);
  });
});

describe('a member of an element of a Set or a Map made of a written list', () => {
  it.each([
    [
      'an Array.from of a Set',
      'Array.from(new Set([{ nested: { box: original } }]))[0].nested.box;',
    ],
    [
      'an Array.from of a Map entry',
      "Array.from(new Map([['a', { nested: { box: original } }]]))[0][1].nested.box;",
    ],
    [
      'a spread list within the list',
      'Array.from(new Set([...[{ nested: { box: original } }], 2]))[0].nested.box;',
    ],
    [
      'a spread list after an element',
      'Array.from(new Set([{ nested: { box: original } }, ...[1]]))[0].nested.box;',
    ],
    [
      'a Set of a Set',
      'Array.from(new Set(new Set([{ nested: { box: original } }])))[0].nested.box;',
    ],
    ['the import itself as an element', 'Array.from(new Set([original]))[0].nested.box;'],
    [
      'a loop over a Set',
      'let out: unknown; for (const item of new Set([{ nested: { box: original } }])) { out = item.nested.box; } out;',
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    [
      'a member of the element that holds a fresh object',
      'Array.from(new Set([{ nested: { box: {} }, other: original }]))[0].nested.box;',
    ],
    [
      'a member of a Map entry that holds a fresh object',
      "Array.from(new Map([['a', { nested: { box: {} }, other: original }]]))[0][1].nested.box;",
    ],
    [
      'a member of a spread list that holds a fresh object',
      'Array.from(new Set([...[{ nested: { box: {} }, other: original }]]))[0].nested.box;',
    ],
    [
      'another member of the element',
      'Array.from(new Set([{ nested: { box: original } }]))[0].other;',
    ],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});

describe('a member of an element of a Set or a Map made of a list a name stands for', () => {
  it.each([
    [
      'a list kept under a name',
      'const list = [{ nested: { box: original } }]; Array.from(new Set(list))[0].nested.box;',
    ],
    [
      'an element that holds a fresh object beside it',
      'const list = [{ box: {}, nested: { box: original } }]; Array.from(new Set(list))[0].nested.box;',
    ],
    [
      'a member three keys in',
      'const list = [{ other: {}, nested: { box: { deep: original } } }]; Array.from(new Set(list))[0].nested.box.deep;',
    ],
    [
      'a list of entries kept under a name',
      "const list: [string, any][] = [['a', { box: {}, nested: { box: original } }]]; Array.from(new Map(list))[0][1].nested.box;",
    ],
    [
      'a list spread within a list',
      'const list = [{ box: {}, nested: { box: original } }]; Array.from(new Set([...list]))[0].nested.box;',
    ],
    [
      'a list a helper returns',
      'function rows() { return [{ box: {}, nested: { box: original } }]; } Array.from(new Set(rows()))[0].nested.box;',
    ],
    [
      'a list held by a member',
      'const holder = { rows: [{ box: {}, nested: { box: original } }] }; Array.from(new Set(holder.rows))[0].nested.box;',
    ],
    [
      'a Set kept under a name, made into a Set',
      'const list = [{ box: {}, nested: { box: original } }]; const rows = new Set(list); Array.from(new Set(rows))[0].nested.box;',
    ],
    [
      'a member read by a key that is not known',
      'declare const key: string; const list = [{ other: {}, nested: { box: original } }]; Array.from(new Set(list))[0].nested.box[key];',
    ],
    [
      'a member read by a key that is not known, two keys further',
      'declare const key: string; const list = [{ other: {}, nested: { box: { deep: original } } }]; Array.from(new Set(list))[0].nested.box.deep[key];',
    ],
    [
      'a list of entries, a member read by a key that is not known',
      "declare const key: string; const list: [string, any][] = [['a', { other: {}, nested: { box: original } }]]; Array.from(new Map(list))[0][1].nested.box[key];",
    ],
    [
      'a Set made of a Set made of a list kept under a name',
      'const list = [{ other: {}, nested: { box: original } }]; Array.from(new Set(new Set(list)))[0].nested.box;',
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    [
      'a member the element holds a fresh object under, beside an import',
      'const list = [{ box: original, nested: { box: {} } }]; Array.from(new Set(list))[0].nested.box;',
    ],
    [
      'a member of an entry that holds a fresh object, beside an import',
      "const list: [string, any][] = [['a', { box: original, nested: { box: {} } }]]; Array.from(new Map(list))[0][1].nested.box;",
    ],
    [
      'a member the element holds no import under',
      'const list = [{ id: 1, nested: { box: original } }]; Array.from(new Set(list))[0].id;',
    ],
    [
      'a member read by a key that is not known, beside an import',
      'declare const key: string; const list = [{ box: original, nested: { box: {} } }]; Array.from(new Set(list))[0].nested.box[key];',
    ],
    [
      'a member of a Set made of a Set, beside an import',
      'Array.from(new Set(new Set([{ box: original, nested: { box: {} } }])))[0].nested.box;',
    ],
    [
      'a member of a Map made of a Map, beside an import',
      "Array.from(new Map(new Map([['a', { box: original, nested: { box: {} } }]])))[0][1].nested.box;",
    ],
    [
      'a Set made of a Set made of a list kept under a name, beside an import',
      'const list = [{ box: original, nested: { box: {} } }]; Array.from(new Set(new Set(list)))[0].nested.box;',
    ],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});
