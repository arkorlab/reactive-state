import { isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { heldByValue } from '../src/compiler/write-origins.ts';

/** The member paths of `original` that `code` evaluates to a value retaining, whole as ''. */
function retainedPaths(code: string): readonly string[] {
  using api = openTypeScript();
  using parsed = parseModule(api, 'result.ts', `import { original } from './data'; ${code};`);
  const result = parsed.sourceFile.statements.at(-1);
  assert(result !== undefined && isExpressionStatement(result));
  return heldByValue(result.expression, [])
    .filter(({ imported }) => imported.name === 'original')
    .map(({ path }) => path.join('.'));
}

/**
 * A native JSON reviver answers for every property of the parsed text as well as for its root: an
 * answer for a child is that child's value, so a key read past the child is read off the answer.
 */
describe('answers a JSON reviver gives properties below the parsed root', () => {
  it.each([
    ['JSON.parse(\'{"item":0}\', (key, value) => (key === "item" ? original : value)).item', ''],
    [
      'JSON.parse(\'{"item":{"deep":0}}\', (key, value) => (key === "deep" ? original : value)).item.deep',
      '',
    ],
    [
      'JSON.parse(\'{"item":{"deep":0}}\', (key, value) => (key === "item" ? original : value)).item',
      '',
    ],
    [
      'JSON.parse(\'{"item":0}\', (key, value) => (key === "item" ? original : value)).item.leaf',
      'leaf',
    ],
    [
      'JSON.parse(\'{"item":0}\', (key, value) => (key === "item" ? { held: original } : value)).item.held',
      '',
    ],
    [
      'JSON.parse(\'{"item":0}\', (key, value) => (key === "item" ? { held: original } : value)).item',
      '',
    ],
    ['JSON.parse(\'{"item":0}\', (key, value) => (key === "" ? original : value))', ''],
    ['JSON.parse(\'{"item":0}\', (key, value) => (key === "" ? original : value)).item', 'item'],
  ] as const)('retains %s at %j', (code, path) => {
    expect(retainedPaths(code)).toContain(path);
  });

  it.each([
    'JSON.parse(\'{"item":0}\', (key, value) => (key === "item" ? {} : value)).item',
    'JSON.parse(\'{"item":{"held":0}}\', (key, value) => value).item',
    'JSON.parse(\'{"item":0}\', (key, value) => (key === "item" ? { held: {} } : value)).item.held',
  ] as const)('retains nothing of the import in %s', (code) => {
    expect(retainedPaths(code)).toStrictEqual([]);
  });
});
