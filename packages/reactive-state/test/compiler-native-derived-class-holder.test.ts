import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import {
  literalInheritsObject,
  literalNativeHolders,
} from '../src/compiler/native-literal-prototype.ts';
import { nativeSelectedPrototypeGet } from '../src/compiler/native-prototype-get.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('the native holder of a class expression', () => {
  it.each([
    ['(class extends Map {})', []],
    ['(class extends Base {})', []],
    ['(class extends Base implements Shape {})', []],
    ['(class {})', ['Function']],
    ['(class implements Shape {})', ['Function']],
    ['(function(){})', ['Function']],
  ] as const)('holds the prototype of %s', (code, holders) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'holders.ts', `${code};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(literalNativeHolders(last.expression)).toStrictEqual(holders);
    expect(literalInheritsObject(last.expression)).toBe(true);
  });

  it.each([
    ['Object.getPrototypeOf(class extends Map {})', []],
    ['Object.getPrototypeOf(class extends Base {})', []],
    ['Object.getPrototypeOf(class {})', ['Function']],
    ['Object.getPrototypeOf(function(){})', ['Function']],
  ] as const)('answers the immediate prototype in %s', (code, holders) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'prototype.ts', `${code};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(nativeSelectedPrototypeGet(last.expression, [])).toStrictEqual(holders);
  });
});
