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
 * A settled result is `{ status, value }` or `{ status, reason }`: the reason is the rejection as
 * given, so what a rejected input rejects with is what a write through `reason` reaches.
 */
describe('rejection reasons of Promise.allSettled', () => {
  it.each([
    '(await Promise.allSettled([Promise.reject(original)]))[0].reason',
    '(await Promise.allSettled([{}, Promise.reject(original)]))[1].reason',
    '(await Promise.allSettled([Promise.reject(original), {}]))[0].reason',
    '(await Promise.allSettled([new Promise((_, reject) => reject(original))]))[0].reason',
    'const failed = Promise.reject(original); (await Promise.allSettled([failed]))[0].reason',
    '(await Promise.allSettled([Promise.reject(original).then(() => 1)]))[0].reason',
    '(await Promise.allSettled(new Set([Promise.reject(original)])))[0].reason',
    '(await Promise.allSettled([Promise.reject(original)]))[0]',
    '(await Promise.allSettled([Promise.resolve(original)]))[0]',
  ] as const)('retains the import of %s', (code) => {
    expect(retainedPaths(code)).toContain('');
  });

  it.each([
    ['(await Promise.allSettled([Promise.reject({ held: original })]))[0].reason.held', ''],
    ['(await Promise.allSettled([Promise.reject({ held: original })]))[0].reason', ''],
    ['(await Promise.allSettled([Promise.resolve(original)]))[0].value', ''],
  ] as const)('keeps the member path of %s', (code, path) => {
    expect(retainedPaths(code)).toContain(path);
  });

  it.each([
    '(await Promise.allSettled([original]))[0].reason',
    '(await Promise.allSettled([Promise.resolve(original)]))[0].reason',
    '(await Promise.allSettled([Promise.reject(original)]))[0].value',
    '(await Promise.allSettled([Promise.reject(original)]))[0].status',
    '(await Promise.allSettled([Promise.reject(original), {}]))[1].reason',
    '(await Promise.allSettled([Promise.reject({})]))[0].reason',
    '(await Promise.allSettled([Promise.reject({ held: original })]))[0].reason.other',
  ] as const)('retains nothing of the import in %s', (code) => {
    expect(retainedPaths(code)).toStrictEqual([]);
  });
});
