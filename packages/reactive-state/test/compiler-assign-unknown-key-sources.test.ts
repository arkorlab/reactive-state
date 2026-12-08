import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * `Object.assign({}, config)` copies every own field of `config`, so a copy read at a key the
 * compile cannot name (`copy[name]`) holds what `config` holds under that key, as `{ ...config }`
 * does. The members read below that unknown key are the field's, not `config`'s own: the import is
 * read whole (`config:`), not at `nested`, which names a member of the import that the module
 * exporting it may not have, and so misses what is nested under any of its fields. A key the code
 * names, and a literal source that gives a field a name, are read at that field as before.
 */

/** The imports, each as `name:path`, that the last statement of `code` may answer as a value. */
function origins(code: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'copies.ts',
    `import { original, other } from './data'; declare const name: string; ${code}`,
  );
  const result = parsed.sourceFile.statements.at(-1);
  assert(result !== undefined && isExpressionStatement(result));
  return [
    ...new Set(
      heldByValue(result.expression, [])
        .filter((each) => each.unresolved !== true && each.local !== true)
        .map(({ imported, path }) => `${imported.name}:${path.join('.')}`),
    ),
  ].toSorted((left, right) => left.localeCompare(right));
}

describe('a copy of an imported object made by Object.assign, read at an unknown key', () => {
  it.each([
    ['one member below it', 'Object.assign({}, original)[name].nested;', ['original:']],
    ['members below it', 'Object.assign({}, original)[name].nested.deep.deeper;', ['original:']],
    [
      'a copy kept under a name',
      'const copy = Object.assign({}, original); copy[name].nested;',
      ['original:'],
    ],
    [
      'two imports, a later one beside an earlier',
      'Object.assign({}, other, original)[name].nested;',
      ['original:', 'other:'],
    ],
    [
      'a source that is a spread of the import in a literal',
      'Object.assign({}, { ...original })[name].nested;',
      ['original:'],
    ],
    [
      'a source that is a constant spread of the import',
      'const source = { ...original }; Object.assign({}, source)[name].nested;',
      ['original:'],
    ],
    [
      'an import beside a named field of the same literal',
      'Object.assign({}, { ...original, extra: other })[name].nested;',
      ['original:', 'other:nested'],
    ],
  ])('reads the import whole, with %s', (_name, code, expected) => {
    expect(origins(code)).toStrictEqual(expected);
  });

  it.each([
    ['a known key', 'Object.assign({}, original).settings.nested;', ['original:settings.nested']],
    ['the copy whole', 'Object.assign({}, original);', ['original:']],
    ['an unknown key and nothing below it', 'Object.assign({}, original)[name];', ['original:']],
    [
      'a known key and an unknown one below it',
      'Object.assign({}, original).settings[name].x;',
      ['original:settings'],
    ],
    [
      'a literal source whose field is the import',
      'Object.assign({}, { field: original })[name].nested;',
      ['original:nested'],
    ],
    [
      'a literal source whose field has a computed key',
      'Object.assign({}, { [name]: original })[name].nested;',
      ['original:nested'],
    ],
    ['a spread of the import', '({ ...original })[name].nested;', ['original:']],
  ])('reads %s as before', (_name, code, expected) => {
    expect(origins(code)).toStrictEqual(expected);
  });

  it('holds nothing of the import for a copy of a fresh object', () => {
    expect(origins('Object.assign({}, { field: {} })[name].nested;')).toStrictEqual([]);
  });
});
