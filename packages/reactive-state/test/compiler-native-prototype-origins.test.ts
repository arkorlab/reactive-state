import { type CallExpression, isCallExpression, type Node } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import {
  computedAccessesOf,
  originsOf,
  sharesOrigin,
} from '../src/compiler/native-proto-aliases.ts';
import { MAX_SELECTION_KEYS } from '../src/compiler/native-proto-selections.ts';
import { readOnlyUse } from '../src/compiler/native-prototype-lent-uses.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('native prototype origin selections', () => {
  it('keeps separate object-pattern members at their own allocations', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'selections.ts',
      'const first = {}; const second = {}; const { left, right } = { left: first, right: second }; observe(left, right, first);',
    );
    const [left, right, first] = callOf(parsed.sourceFile, 'observe').arguments;
    assert(left !== undefined && right !== undefined && first !== undefined);

    expect(sharesOrigin(right, originsOf(left))).toBe(false);
    expect(sharesOrigin(first, originsOf(left))).toBe(true);
  });

  it('retains a computed access after widening a long selection', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'selections.ts',
      `observe(records[key]${'.detail'.repeat(MAX_SELECTION_KEYS + 1)});`,
    );
    const [access] = callOf(parsed.sourceFile, 'observe').arguments;
    assert(access !== undefined);

    expect(computedAccessesOf(access).map((entry) => entry.getText())).toStrictEqual([
      'records[key]',
    ]);
  });
});

describe('native prototype observations', () => {
  it.each(['Object.hasOwn', 'Reflect.has'])('retains the selected key for %s', (native) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'observations.ts', `${native}(Array.prototype, 'sample');`);
    const call = callOf(parsed.sourceFile, native);
    const [prototype] = call.arguments;
    assert(prototype !== undefined);

    expect(readOnlyUse(call, prototype)).toStrictEqual({ names: ['sample'], every: false });
  });

  it.each([
    { scope: '', restored: true },
    { scope: 'const target = {};', restored: false },
  ])('recognizes a restore only for the captured binding ($restored)', ({ scope, restored }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'observations.ts',
      `const target = {}; const saved = Object.getPrototypeOf(target); { ${scope} Object.setPrototypeOf(target, saved); }`,
    );
    const call = callOf(parsed.sourceFile, 'Object.setPrototypeOf');
    const [, saved] = call.arguments;
    assert(saved !== undefined);

    expect(readOnlyUse(call, saved)).toStrictEqual(
      restored ? { names: [], every: false } : undefined,
    );
  });
});

function callOf(root: Node, callee: string): CallExpression {
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isCallExpression(node) && node.expression.getText() === callee) return node;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  throw new Error(`Expected ${callee} to be called.`);
}
