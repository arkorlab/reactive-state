import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * A shallow copy of an object an import supplies shares each member with it, so a member read off
 * the copy is the import's own, and a write through it writes the import. A spread of the import
 * (`{ ...original }`) is read so; `Object.assign` into a new object, and the members `Object.values`
 * and `Object.entries` list, are read as that spread is, wherever the compile reads no literal of
 * the source. A source that is a literal is read for the fields it names, as it was.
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

describe('a member of an Object.assign result whose source is not a literal', () => {
  it.each([
    ['a member of a copy of the import', 'Object.assign({}, original).a;'],
    ['the copy whole', 'Object.assign({}, original);'],
    ['a member of a member', 'Object.assign({}, original).a.b;'],
    ['a copy kept under a name', 'const copy = Object.assign({}, original); copy.a;'],
    ['a member of a copy kept under a name', 'const copy = Object.assign({}, original); copy.a.b;'],
    ['a source after a literal', 'Object.assign({}, { a: {} }, original).a;'],
    ['a source among several', 'Object.assign({}, { a: {} }, original, { b: {} }).a;'],
    ['a spread inside a source literal', 'Object.assign({}, { ...original }).a;'],
    ['a list of sources', 'Object.assign({}, ...[original]).a;'],
    [
      'another key than the one a later literal replaces',
      'Object.assign({}, original, { a: {} }).b;',
    ],
    [
      'a later literal that may spread over the key',
      'Object.assign({}, original, { a: {}, ...more }).a;',
    ],
    [
      'a later literal with a spread before the key',
      'Object.assign({}, original, { ...more, a: {} }).a;',
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['a later literal that replaces the key', 'Object.assign({}, original, { a: {} }).a;'],
    [
      'a later literal with a spread of a literal',
      'Object.assign({}, original, { ...{ a: {} } }).a;',
    ],
    ['sources that are fresh literals', 'Object.assign({}, { a: {} }, { b: {} }).a;'],
    ['an empty source', 'Object.assign({}, {}).a;'],
    ['a literal that holds a fresh member', 'Object.assign({}, { a: {} }).a;'],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});

describe('the members Object.values and Object.entries list of an object that is not a literal', () => {
  it.each([
    ['a value of an import', 'Object.values(original)[0];'],
    ['a member of a value', 'Object.values(original)[0].b;'],
    ['the value of an entry', 'Object.entries(original)[0][1];'],
    ['a list kept under a name', 'const values = Object.values(original); values[0];'],
    ['a spread list', '[...Object.values(original)][0];'],
    ['a destructured list', 'const [first] = Object.values(original); first;'],
    [
      'a loop over values',
      'let out: unknown; for (const value of Object.values(original)) { out = value; } out;',
    ],
    [
      'a loop over entries',
      'let out: unknown; for (const [key, value] of Object.entries(original)) { out = value; } out;',
    ],
    ['a literal that spreads the import', 'Object.values({ ...original })[0];'],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['the key of an entry', 'Object.entries(original)[0][0];'],
    ['the list whole, a fresh array', 'Object.values(original);'],
    ['the keys', 'Object.keys(original)[0];'],
    ['a literal of fresh values', 'Object.values({ a: {} })[0];'],
    ['an empty literal', 'Object.values({})[0];'],
    ['the value of an entry of a literal of fresh values', 'Object.entries({ a: {} })[0][1];'],
    [
      'an object a helper makes',
      'function fresh() { return { a: {} }; } Object.values(fresh())[0];',
    ],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});

describe('a source of an Object.assign copy whose key is computed', () => {
  it.each([
    [
      'a member of a member of a computed field',
      'Object.assign({}, { [key]: { cfg: original } }).a.cfg.x;',
    ],
    [
      'a computed field of a literal a spread brings',
      'Object.assign({}, { ...{ [key]: { cfg: original } } }).a.cfg.x;',
    ],
    [
      'a member of a computed field of a copy kept under a name',
      'const copy = Object.assign({}, { [key]: { cfg: original } }); copy.a.cfg.x;',
    ],
    [
      'a computed field beside a field the literal names',
      'Object.assign({}, { b: {}, [key]: { cfg: original } }).a.cfg;',
    ],
    ['the import itself as a computed field', 'Object.assign({}, { [key]: original }).a.x;'],
    [
      'a computed field after a later literal that names another key',
      'Object.assign({}, { [key]: { cfg: original } }, { b: {} }).a.cfg.x;',
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    [
      'a member the computed field does not hold',
      'Object.assign({}, { [key]: { cfg: original } }).a.other;',
    ],
    ['a computed field of a fresh object', 'Object.assign({}, { [key]: { cfg: {} } }).a.cfg.x;'],
    [
      'a computed field a later literal replaces',
      'Object.assign({}, { [key]: { cfg: original } }, { a: {} }).a.cfg.x;',
    ],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});

describe('the members of an object kept under a name, read at an index that is not known', () => {
  it.each([
    [
      'a member of a value',
      'const source = { a: { nested: original } }; Object.values(source)[i].nested;',
    ],
    [
      'the value of an entry',
      'const source = { a: { nested: original } }; Object.entries(source)[i][1];',
    ],
    [
      'a member of the value of an entry',
      'const source = { a: { nested: original } }; Object.entries(source)[i][1].nested;',
    ],
    [
      'a member of a value of a list kept under a name',
      'const source = { a: { nested: original } }; const list = Object.values(source); list[i].nested;',
    ],
    [
      'a member of the value of an entry of a list kept under a name',
      'const source = { a: { nested: original } }; const list = Object.entries(source); list[i][1].nested;',
    ],
    [
      'a member of a value of an object that spreads a literal',
      'const source = { ...{ a: { nested: original } } }; Object.values(source)[i].nested;',
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    [
      'a member of a value of fresh objects',
      'const source = { a: { nested: {} } }; Object.values(source)[i].nested;',
    ],
    [
      'the value of an entry of fresh objects',
      'const source = { a: { nested: {} } }; Object.entries(source)[i][1].nested;',
    ],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});

describe('an await of a member that Object.values and Object.entries list of an object kept under a name', () => {
  it.each([
    [
      'a value',
      'const source = { a: Promise.resolve(original) }; (await Object.values(source)[0]).x;',
    ],
    [
      'a value at an index that is not known',
      'const source = { a: Promise.resolve(original) }; (await Object.values(source)[i]).x;',
    ],
    [
      'the value of an entry',
      'const source = { a: Promise.resolve(original) }; (await Object.entries(source)[0][1]).x;',
    ],
    [
      'the value of an entry at an index that is not known',
      'const source = { a: Promise.resolve(original) }; (await Object.entries(source)[i][1]).x;',
    ],
    [
      'a value that is no promise',
      'const source = { a: { nested: original } }; (await Object.values(source)[0]).nested;',
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    [
      'a value that a promise of a fresh object fulfills',
      'const source = { a: Promise.resolve({}) }; (await Object.values(source)[0]).x;',
    ],
    [
      'the value of an entry that a promise of a fresh object fulfills',
      'const source = { a: Promise.resolve({}) }; (await Object.entries(source)[0][1]).x;',
    ],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});
