import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * `Object.assign(target, defaults)` copies every own field of `defaults` into `target`, so a member
 * read off `target` afterwards is the import's own, and a write through it writes the import. That
 * holds wherever the compile reads no literal of the source (an import, a formal, another call's
 * answer, a spread of one in a literal): the target's member of any name may be the source's. A
 * source that is a literal is read for the fields it names, as it was.
 */

/** The names of the imports that the last statement of `code` may answer. */
function retained(code: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'assigned.ts',
    `import { base, defaults } from './data'; import { load } from './load'; ${code}`,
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

const TARGET = 'const target = { own: {} };';

describe('a member of an assign target whose source the compile reads no literal of', () => {
  it.each([
    ['a member of the target', `${TARGET} Object.assign(target, defaults); target.inner;`],
    ['the target whole', `${TARGET} Object.assign(target, defaults); target;`],
    ['a member of a member', `${TARGET} Object.assign(target, defaults); target.inner.deep;`],
    ['a member by element access', `${TARGET} Object.assign(target, defaults); target['inner'];`],
    [
      'a member of a member read through a destructuring',
      `${TARGET} Object.assign(target, defaults); const { inner } = target; inner;`,
    ],
    [
      'a source kept under a name',
      `${TARGET} const source = defaults; Object.assign(target, source); target.inner;`,
    ],
    [
      'a spread of the import in a source literal',
      `${TARGET} Object.assign(target, { ...defaults }); target.inner;`,
    ],
    [
      'the import as the value of a computed field',
      `${TARGET} Object.assign(target, { [key]: defaults }); target.inner;`,
    ],
    [
      'a target that is a formal',
      'function fill(held: any) { Object.assign(held, defaults); return held.inner; } fill({});',
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['defaults']);
  });

  it.each([
    [
      'a source that is another call answer',
      `${TARGET} Object.assign(target, load()); target.inner;`,
      ['load'],
    ],
    [
      'two sources, each of them read for the member',
      `${TARGET} Object.assign(target, base, defaults); target.inner;`,
      ['base', 'defaults'],
    ],
    [
      'a source after a literal',
      `${TARGET} Object.assign(target, { inner: {} }, defaults); target.inner;`,
      ['defaults'],
    ],
  ])('keeps the imports of %s', (_name, code, imports) => {
    expect(retained(code)).toStrictEqual(imports);
  });

  it.each([
    [
      'sources that are fresh literals',
      `${TARGET} Object.assign(target, { inner: {} }); target.inner;`,
    ],
    [
      'a fresh literal kept under a name',
      `${TARGET} const fresh = { inner: {} }; Object.assign(target, fresh); target.inner;`,
    ],
    [
      'a spread of a fresh literal',
      `${TARGET} Object.assign(target, { ...{ inner: {} } }); target.inner;`,
    ],
    ['an empty source', `${TARGET} Object.assign(target, {}); target.inner;`],
    [
      'another object than the target',
      `${TARGET} const other = { inner: {} }; Object.assign(target, defaults); other.inner;`,
    ],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});
