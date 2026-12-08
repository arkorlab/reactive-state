import { isExpressionStatement, isCallExpression, isWhileStatement, isBlock } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { nativeArrayIncludesResult } from '../src/compiler/native-array-includes-result.ts';
import { nativeArrayIndexResult } from '../src/compiler/native-array-index-result.ts';
import { nativeArrayLengthValue } from '../src/compiler/native-array-length.ts';
import { nativeArrayMutationNumberResult } from '../src/compiler/native-array-mutation-number-result.ts';
import { nativeArrayPredicateResult } from '../src/compiler/native-array-predicate-result.ts';
import { nativeBufferNumberValue } from '../src/compiler/native-buffer-number.ts';
import { nativeCollectionSizeValue } from '../src/compiler/native-collection-size.ts';
import {
  nativeFunctionLengthValue,
  nativeFunctionNameValue,
} from '../src/compiler/native-function-length.ts';
import { nativePrimitiveCallHolders } from '../src/compiler/native-primitive-call.ts';
import { nativeRegExpBooleanValue } from '../src/compiler/native-regexp-boolean-getter.ts';
import { nativeRegExpStringValue } from '../src/compiler/native-regexp-string-getter.ts';
import { nativeStringMatchArray } from '../src/compiler/native-string-match-array.ts';
import { nativeSymbolDescriptionValue } from '../src/compiler/native-symbol-description.ts';
import {
  nativeTypedArrayElementHolders,
  nativeTypedArrayLengthValue,
} from '../src/compiler/native-typed-array-length.ts';
import { nativeUrlStringValue } from '../src/compiler/native-url-string-getter.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('native results for computed and reflected property keys', () => {
  it.each([
    [nativeArrayPredicateResult, '[1].some(() => true)', true],
    [nativeArrayPredicateResult, 'Array.prototype.every.call([1], 1)', true],
    [nativeArrayPredicateResult, 'Reflect.apply(Array.prototype.some, [1], [1])', true],
    [nativeArrayPredicateResult, 'const list = [1]; list.some = local; list.some(1)', false],
    [
      nativeArrayPredicateResult,
      'Function.prototype.call = local; Array.prototype.some.call([1], 1)',
      false,
    ],
    [nativeArrayIncludesResult, '[1].includes(() => true)', true],
    [nativeArrayIncludesResult, 'Array.prototype.includes.call([1], 1)', true],
    [nativeArrayIncludesResult, 'Reflect.apply(Array.prototype.includes, [1], [1])', true],
    [nativeArrayIncludesResult, 'const list = [1]; list.includes = local; list.includes(1)', false],
    [
      nativeArrayIncludesResult,
      'Function.prototype.call = local; Array.prototype.includes.call([1], 1)',
      false,
    ],
    [nativeArrayIndexResult, '[1].findIndex(() => true)', true],
    [nativeArrayIndexResult, 'Array.prototype.lastIndexOf.call([1], 1)', true],
    [nativeArrayIndexResult, 'Reflect.apply(Array.prototype.findIndex, [1], [1])', true],
    [nativeArrayIndexResult, 'const list = [1]; list.findIndex = local; list.findIndex(1)', false],
    [
      nativeArrayIndexResult,
      'Function.prototype.call = local; Array.prototype.findIndex.call([1], 1)',
      false,
    ],
    [nativeArrayMutationNumberResult, '[1].push(() => true)', true],
    [nativeArrayMutationNumberResult, 'Array.prototype.unshift.call([1], 1)', true],
    [nativeArrayMutationNumberResult, 'Reflect.apply(Array.prototype.push, [1], [1])', true],
    [nativeArrayMutationNumberResult, 'const list = [1]; list.push = local; list.push(1)', false],
    [
      nativeArrayMutationNumberResult,
      'Function.prototype.call = local; Array.prototype.push.call([1], 1)',
      false,
    ],
  ] as const)('checks the native array result of %s in %s', (recognizes, source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'array-method.ts', source);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(recognizes(last.expression)).toBe(expected);
  });

  it.each([
    [nativeCollectionSizeValue, "Reflect.get(new Map(), flag ? 'size' : 'get')", false],
    [nativeCollectionSizeValue, "Reflect.get(new Set(), 'size')", true],
    [nativeArrayLengthValue, "Reflect.get([], flag ? 'length' : 'toString')", false],
    [nativeArrayLengthValue, "Reflect.get([], 'length')", true],
    [nativeRegExpStringValue, "Reflect.get(/x/, flag ? 'source' : 'lastIndex')", false],
    [nativeRegExpStringValue, "Reflect.get(/x/, flag ? 'source' : 'flags')", true],
    [nativeRegExpStringValue, "/x/[flag ? 'source' : 'flags']", true],
    [nativeRegExpStringValue, "/x/[flag ? 'source' : 'lastIndex']", false],
    [nativeRegExpBooleanValue, "Reflect.get(/x/, flag ? 'global' : 'source')", false],
    [nativeRegExpBooleanValue, "Reflect.get(/x/, flag ? 'global' : 'sticky')", true],
    [
      nativeUrlStringValue,
      "Reflect.get(new URL('https://example.test'), flag ? 'href' : 'searchParams')",
      false,
    ],
    [
      nativeUrlStringValue,
      "Reflect.get(new URL('https://example.test'), flag ? 'href' : 'host')",
      true,
    ],
    [nativeUrlStringValue, "Reflect.get(new URL('https://example.test'), 'href', {})", false],
    [nativeFunctionLengthValue, "Reflect.get(() => 1, flag ? 'length' : 'prototype')", false],
    [nativeFunctionNameValue, "Reflect.get(() => 1, flag ? 'name' : 'length')", true],
    [nativeFunctionLengthValue, "Reflect.get(() => 1, flag ? 'name' : 'length')", true],
    [nativeArrayLengthValue, 'Reflect.get([], unknown)', false],
    [nativeCollectionSizeValue, "Reflect.get(new Map(), 'size', [])", false],
  ] as const)('reads %s in %s', (read, source, matches) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'property.ts', `${source};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(read(last.expression)).toBe(matches);
  });
});

describe('native primitive results', () => {
  it.each([
    ["JSON.parse('1')", true],
    ["globalThis.JSON['parse']('1')", true],
    ["Reflect.apply(JSON.parse, null, ['1'])", true],
    ["JSON.parse.call(null, '1')", true],
    ["JSON.parse('1'); globalThis.JSON.parse = () => true", false],
    ["JSON.parse.call(null, '1'); globalThis.JSON.parse.call = () => true", false],
  ] as const)('checks native dispatch across loop iterations with %s', (source, native) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'loop.ts', `while (again) { ${source}; }`);
    const loop = parsed.sourceFile.statements[0];
    assert(loop && isWhileStatement(loop) && isBlock(loop.statement));
    const first = loop.statement.statements[0];
    assert(first && isExpressionStatement(first));

    expect(nativePrimitiveCallHolders(first.expression)).toStrictEqual(native ? ['Number'] : []);
  });

  it.each([
    ["'abc'.codePointAt(index)", []],
    ["'a'.codePointAt(2)", []],
    ["''.codePointAt()", []],
    ["'abc'.codePointAt(...indices)", []],
    ["'abc'.codePointAt(1)", ['Number']],
    ["'abc'.charCodeAt(index)", ['Number']],
    ["const run = String.prototype.indexOf.bind('abc'); run('b')", ['Number']],
    ['Number.prototype.toFixed.apply(1, digits)', ['String']],
    ['Boolean.prototype.toString.apply(true, options)', ['String']],
    ['const format = BigInt.prototype.toString; format.call = () => 1; format.call(2n)', []],
    ['BigInt.prototype.toString.call(2n)', ['String']],
    ['Reflect.apply(Number.prototype.toString, 1, [])', ['String']],
    ["({ hasOwnProperty: 3 }).hasOwnProperty('item')", []],
    ["({ propertyIsEnumerable: false }).propertyIsEnumerable('item')", []],
    ["({ item: 1 }).hasOwnProperty('item')", ['Boolean']],
    ['globalThis.BigInt.prototype.toString.call = () => 1; BigInt.prototype.toString.call(2n)', []],
    ['globalThis.Function.prototype.call = () => 1; BigInt.prototype.toString.call(2n)', []],
    ["globalThis.JSON.parse.call = () => true; JSON.parse.call(null, '1')", []],
    ["JSON.parse.call(null, '1')", ['Number']],
    ['const view = new Uint8Array(1); view.join = () => 42; view.toString()', []],
    ['globalThis.Uint8Array.prototype.join = () => 42; new Uint8Array(1).toString()', []],
    ['new Uint8Array(1).toString()', ['String']],
    ['JSON.stringify(Symbol())', []],
    ["const label = () => 1; label.toJSON = () => 'text'; JSON.stringify(label)", ['String']],
    ['JSON.stringify(class { static toJSON() { return 1 } })', ['String']],
    ['JSON.stringify(class {})', []],
    ['JSON.stringify(Symbol.iterator)', []],
    ['JSON.stringify(function label() {})', []],
    ["const label = () => 'text'; JSON.stringify(label)", []],
    ["JSON.stringify(Symbol('label'), () => 'text')", ['String']],
    ["JSON.stringify({ item: Symbol('label') })", ['String']],
  ] as const)('reads the result holder in %s', (source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'primitive.ts', `${source};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(nativePrimitiveCallHolders(last.expression)).toStrictEqual(expected);
  });

  it.each([
    ['Symbol.asyncDispose.description', true],
    ['Symbol.dispose.description', true],
    ["Reflect.get(Symbol.iterator, 'description')", false],
    ["Reflect.get(Object(Symbol.iterator), 'description')", true],
    ["Reflect.get(Object(Symbol.iterator), 'description', Symbol.iterator)", true],
    ['Symbol.iterator.description', true],
    ["Reflect.get(Object(Symbol.iterator), 'description', {})", false],
    ["Reflect.get(Object(Symbol.iterator), flag ? 'description' : 'valueOf')", false],
  ] as const)('reads a native symbol description in %s', (source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'symbol.ts', `${source};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(nativeSymbolDescriptionValue(last.expression)).toBe(expected);
  });
});

describe('indexed native views and method overrides', () => {
  it.each([
    ['new Uint8Array(0)[0]', []],
    ['new Uint8Array(2)[2]', []],
    ['new Uint8Array(2)[1]', ['Number']],
    ['new BigInt64Array(2)[0]', ['BigInt']],
    ["Reflect.get(new Int32Array(3), flag ? '1' : '4')", []],
    ["Reflect.get(new Int32Array(3), flag ? '1' : '2')", ['Number']],
    ["new Uint8Array(4)[flag ? '1' : 'map']", []],
    ['new Uint8Array(size)[0]', []],
    [
      "Object.defineProperty(Object.getPrototypeOf(new Uint8Array(1)), 'length', { value: 'text' }); new Uint8Array(2)[0]",
      ['Number'],
    ],
  ] as const)('bounds the element holder in %s', (source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'view.ts', source);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(nativeTypedArrayElementHolders(last.expression)).toStrictEqual(expected);
  });

  it.each([
    [
      nativeBufferNumberValue,
      "Reflect.get(new ArrayBuffer(2), flag ? 'byteLength' : 'toString')",
      false,
    ],
    [
      nativeBufferNumberValue,
      "Reflect.get(new ArrayBuffer(2), flag ? 'maxByteLength' : 'byteLength')",
      true,
    ],
    [
      nativeTypedArrayLengthValue,
      "Object.defineProperty(Object.getPrototypeOf(new Uint8Array(1)), 'length', { value: 'text' }); new Uint8Array(2).length",
      false,
    ],
    [
      nativeTypedArrayLengthValue,
      "const proto = Reflect.getPrototypeOf(new Int16Array(1)); Object.defineProperty(proto, 'length', {value: false}); new Int16Array(2).length",
      false,
    ],
    [nativeTypedArrayLengthValue, 'new Uint8Array(2).length', true],
    [nativeTypedArrayLengthValue, 'Object.create(null); new Uint8Array(2).length', true],
  ] as const)('checks native getters in %s %s', (read, source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'getter.ts', source);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(read(last.expression)).toBe(expected);
  });

  it.each([
    ["globalThis.RegExp.prototype.exec = () => ({}); 'x'.match(/x/)", false],
    ["RegExp.prototype.exec = () => ({}); 'x'.match(/x/)", false],
    ["'x'.match(/x/)", true],
    ["'x'.match(new RegExp('x'))", true],
  ] as const)('checks the native RegExp match hook in %s', (source, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'match.ts', source);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(nativeStringMatchArray(last.expression)).toBe(expected);
  });
});
