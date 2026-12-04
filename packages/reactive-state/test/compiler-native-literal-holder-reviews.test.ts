import { isCallExpression, isExpressionStatement, isNewExpression } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import {
  literalInheritsObject,
  literalNativeHolders,
} from '../src/compiler/native-literal-prototype.ts';
import { sourceNullConstruction } from '../src/compiler/native-null-construction.ts';
import { nativeConstructorPrototypeHolder } from '../src/compiler/native-prototype-get.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('native holders of literal expressions and selected properties', () => {
  it.each([
    ['({__proto__:null, label:1})', false],
    ['({__proto__:null, label(){}, ...rest})', false],
    ['({__proto__:null, [key]:1})', false],
    ["({['__proto__']:null, label:1})", true],
  ] as const)('determines the literal prototype of %s', (code, inherits) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'dictionary.ts', `${code};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(literalInheritsObject(last.expression)).toBe(inherits);
  });

  it.each([
    ['(class {})', ['Function']],
    ['(function(){})', ['Function']],
    ["/x/[flag ? 'global' : 'source']", ['Boolean', 'String']],
    ["Reflect.get(/x/,flag ? 'flags' : 'sticky')", ['Boolean', 'String']],
    ["Reflect.get(/x/,flag ? 'flags' : 'source')", ['String']],
    ["Reflect.get(/x/,flag ? 'sticky' : 'global')", ['Boolean']],
    ["Reflect.get(/x/,flag ? 'flags' : 'sticky',{})", []],
    ["Reflect.get(/x/,flag ? 'source' : 'exec')", []],
    ["(function(){})[flag ? 'length' : 'name']", ['Number', 'String']],
  ] as const)('reads %s', (code, holders) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'holders.ts', `${code};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(new Set(literalNativeHolders(last.expression))).toStrictEqual(new Set(holders));
  });

  it.each([
    ['Object.getPrototypeOf(Array)', 'Function'],
    ['Reflect.getPrototypeOf(Map)', 'Function'],
    ['Object.getPrototypeOf = () => null; Object.getPrototypeOf(Array)', undefined],
    ['Reflect.getPrototypeOf = () => null; Reflect.getPrototypeOf(Map)', undefined],
    ['const Object={getPrototypeOf(){return null}};Object.getPrototypeOf(Array)', undefined],
  ] as const)('reads the constructor through %s', (code, holder) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'constructor-read.ts', `${code};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(nativeConstructorPrototypeHolder(last.expression)).toBe(holder);
  });

  it.each([
    ['const {Inner}=Holder; new Inner()', false],
    ['const Alias=Holder; new Alias()', true],
    ['new Holder.Inner()', false],
    ['new Holder()', true],
  ] as const)('keeps a direct null result for %s', (code, matched) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'constructor.ts',
      `class Holder {static Inner=class{};constructor(){return {__proto__:null}}} ${code};`,
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isNewExpression(last.expression));

    expect(sourceNullConstruction(last.expression)).toBe(matched);
  });
});
