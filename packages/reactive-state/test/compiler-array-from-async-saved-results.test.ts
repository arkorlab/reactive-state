import { isExpressionStatement, isFunctionDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/**
 * `await Array.fromAsync([a, b])` is an array of the values its elements settle to, so a write
 * through one of them writes the object the literal names. Saving the awaited array in a binding
 * (`const list = await Array.fromAsync([a, b]); list[0].count = 1`) is the ordinary way to use it:
 * the element a numeric index names retains the import it is written as, and so does each element
 * where the index is one the compile cannot tell (`index`, a loop's `k`), as for a copy made by
 * `Array.from`. A member of the array that is no element, its `length` among them, an element of
 * fresh values, a mapped result and a promise nobody awaited hold nothing of it.
 */

/** The names of the imports that the last statement of `code`, after an import of `original`, may answer. */
function retained(code: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(
    api,
    'results.ts',
    `import { original } from './data'; declare const index: number; async function read() { ${code} }`,
  );
  const reader = parsed.sourceFile.statements.at(-1);
  assert(reader !== undefined && isFunctionDeclaration(reader) && reader.body !== undefined);
  const result = reader.body.statements.at(-1);
  assert(result !== undefined && isExpressionStatement(result));
  return [
    ...new Set(
      heldByValue(result.expression, [])
        .filter((each) => each.unresolved !== true && each.local !== true)
        .map(({ imported }) => imported.name),
    ),
  ];
}

describe('an element of a saved result of Array.fromAsync over a written list', () => {
  it.each([
    ['the awaited array read at once', '(await Array.fromAsync([original]))[0].nested.box;'],
    ['a constant, at a known index', 'const list = await Array.fromAsync([original]); list[0];'],
    [
      'a constant, at a known index and a member',
      'const list = await Array.fromAsync([original]); list[0].enabled;',
    ],
    ['a variable, at a known index', 'let list = await Array.fromAsync([original]); list[0];'],
    [
      'a variable, at a known index and a member',
      'let list = await Array.fromAsync([original]); list[0].enabled;',
    ],
    [
      'the second element, beside a fresh one',
      'const list = await Array.fromAsync([{}, original]); list[1].enabled;',
    ],
    [
      'a promise of the import',
      'const list = await Array.fromAsync([Promise.resolve(original)]); list[0].enabled;',
    ],
    [
      'a promise kept under a name and awaited later',
      'const pending = Array.fromAsync([original]); const list = await pending; list[0].enabled;',
    ],
    [
      'a constant, at an unknown index',
      'const list = await Array.fromAsync([original]); list[index];',
    ],
    [
      'a constant, at an unknown index and a member',
      'const list = await Array.fromAsync([original]); list[index].enabled;',
    ],
    [
      'a variable, at an unknown index',
      'let list = await Array.fromAsync([original]); list[index].enabled;',
    ],
    [
      'the awaited array at an unknown index',
      '(await Array.fromAsync([original]))[index].enabled;',
    ],
    [
      'an unknown index beside a fresh element',
      'const list = await Array.fromAsync([{}, original]); list[index].enabled;',
    ],
    [
      'a loop index',
      'const list = await Array.fromAsync([original]); let out: unknown; for (let k = 0; k < list.length; k += 1) { out = list[k].enabled; } out;',
    ],
    [
      'a loop over the array',
      'const list = await Array.fromAsync([original]); let out: unknown; for (const item of list) { out = item.enabled; } out;',
    ],
    ['a spread of the array', 'const list = await Array.fromAsync([original]); [...list][0];'],
    [
      'an element taken apart by a pattern',
      'const [first] = await Array.fromAsync([original]); first;',
    ],
  ])('keeps the import of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual(['original']);
  });

  it.each([
    ['its length', 'const list = await Array.fromAsync([original]); list.length;'],
    ['a fresh element', 'const list = await Array.fromAsync([{}]); list[0].enabled;'],
    [
      'another element than the import',
      'const list = await Array.fromAsync([original, {}]); list[1].enabled;',
    ],
    [
      'a fresh element, at an unknown index',
      'const list = await Array.fromAsync([{}]); list[index].enabled;',
    ],
    [
      'a mapped result',
      'const list = await Array.fromAsync([original], () => ({})); list[0].enabled;',
    ],
    ['a promise nobody awaited', 'const list = Array.fromAsync([original]); list[0];'],
  ])('holds nothing of %s', (_name, code) => {
    expect(retained(code)).toStrictEqual([]);
  });
});
