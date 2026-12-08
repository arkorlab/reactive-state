import {
  type CallExpression,
  isCallExpression,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';
import { API } from 'typescript/sync';
import { afterAll, assert, beforeAll, describe, expect, it } from 'vitest';

import { inputMetadata } from '../src/compiler/input-metadata.ts';

const BOX =
  'class Box { constructor(label: unknown, items: unknown = []) { return items as Box; } }';

/**
 * A return inside a synchronous function invoked where it is written completes that function, so
 * only the async helper's own returns adopt their value before a constructor spread is expanded.
 */
const CASES = [
  [
    'async function lookup(options:unknown){const settings=(()=>{return options})();return settings!==undefined}',
    'new Box(...[lookup(1)])',
    false,
  ],
  [
    'async function lookup(options:unknown){const settings=(function(){return options})();return settings!==undefined}',
    'new Box(...[lookup(1)])',
    false,
  ],
  ['async function lookup(options:unknown){return options}', 'new Box(...[lookup(1)])', true],
  [
    'async function lookup(options:unknown){return (()=>options)()}',
    'new Box(...[lookup(1)])',
    true,
  ],
  [
    'async function lookup(options:unknown){await (async()=>{return options})()}',
    'new Box(...[lookup(1)])',
    true,
  ],
] as const;

describe('returns inside functions an async helper invokes at once', () => {
  let api: API;

  beforeAll(() => {
    api = new API({ cwd: process.cwd() });
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  it.each(CASES)('%s before %s: refused %s', (helper, construction, refused) => {
    using parsed = api.createSourceFile(
      'return-owner.ts',
      `export function check(input: { n: number }): boolean { ${BOX} ${helper} return Object.isFrozen(${construction}); }`,
    );
    let target: CallExpression | undefined;
    const pending: Node[] = [parsed.sourceFile];
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      if (
        isCallExpression(at) &&
        isPropertyAccessExpression(at.expression) &&
        isIdentifier(at.expression.expression) &&
        at.expression.expression.text === 'Object'
      )
        target = at;
      at.forEachChild((child) => {
        pending.push(child);
      });
    }
    assert(target !== undefined);

    expect(inputMetadata(target) !== undefined).toBe(refused);
  });
});
