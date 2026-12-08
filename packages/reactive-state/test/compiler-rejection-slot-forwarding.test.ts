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

const OK = 'function handleOk(value) { return value; } ';
const RECOVER = 'function recover() { return {}; } ';

/**
 * A native `then` or `catch` passes a rejection on exactly when its rejection slot is not a
 * callable: what sits in the fulfillment slot is never called for a rejection, so a named
 * fulfillment handler leaves the rejection origin of the chain as it is.
 */
describe('rejections forwarded past a fulfillment handler', () => {
  it.each([
    [
      'an inline fulfillment handler',
      '(await Promise.reject(original).then((value) => value).catch((error) => error))',
    ],
    [
      'a named fulfillment handler',
      `${OK}(await Promise.reject(original).then(handleOk).catch((error) => error))`,
    ],
    [
      'a named handler and an undefined rejection slot',
      `${OK}(await Promise.reject(original).then(handleOk, undefined).catch((error) => error))`,
    ],
    [
      'a named handler and a null rejection slot',
      `${OK}(await Promise.reject(original).then(handleOk, null).catch((error) => error))`,
    ],
    [
      'two named fulfillment handlers',
      `${OK}(await Promise.reject(original).then(handleOk).then(handleOk).catch((error) => error))`,
    ],
    [
      'a named handler after an inline one',
      `${OK}(await Promise.reject(original).then((value) => value).then(handleOk).catch((error) => error))`,
    ],
    [
      'a named handler before a then rejection slot',
      `${OK}(await Promise.reject(original).then(handleOk).then(undefined, (error) => error))`,
    ],
    [
      'a constant arrow as the named handler',
      'const handleOk = (value) => value; (await Promise.reject(original).then(handleOk).catch((error) => error))',
    ],
    [
      'a handler rejection before a named handler',
      `${OK}(await Promise.resolve(0).then(() => Promise.reject(original)).then(handleOk).catch((error) => error))`,
    ],
    [
      'a settled reason behind a named handler',
      `${OK}(await Promise.allSettled([Promise.reject(original).then(handleOk)]))[0].reason`,
    ],
    [
      'a settled reason behind two named handlers',
      `${OK}(await Promise.allSettled([Promise.reject(original).then(handleOk).then(handleOk)]))[0].reason`,
    ],
  ] as const)('retains the import through %s', (_label, code) => {
    expect(retainedPaths(code)).toContain('');
  });

  it.each([
    [
      'a named rejection handler',
      `${OK}${RECOVER}(await Promise.reject(original).then(handleOk, recover).catch((error) => error))`,
    ],
    [
      'an inline rejection handler',
      `${OK}(await Promise.reject(original).then(handleOk, () => ({})).catch((error) => error))`,
    ],
    [
      'a named recovering catch',
      `${OK}${RECOVER}(await Promise.reject(original).then(handleOk).catch(recover).catch((error) => error))`,
    ],
    [
      'an inline recovering catch',
      `${OK}(await Promise.reject(original).then(handleOk).catch(() => ({})))`,
    ],
    ['no handler of the rejection', `${OK}(await Promise.reject(original).then(handleOk))`],
  ] as const)('retains nothing of the import behind %s', (_label, code) => {
    expect(retainedPaths(code)).toStrictEqual([]);
  });
});
