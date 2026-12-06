import {
  type Expression,
  isCallExpression,
  isExpressionStatement,
  type SourceFile,
} from 'typescript/ast';
import { describe, expect, it } from 'vitest';

import { unwrapped } from '../src/compiler/bounded.ts';
import { allRejectionInputs } from '../src/compiler/multipart-all-rejections.ts';
import { raceFulfillmentInputs } from '../src/compiler/multipart-race-inputs.ts';
import { regexpCompileReceiver } from '../src/compiler/render-regexp-compile-receiver.ts';
import { regexpIteratorSelections } from '../src/compiler/render-regexp-iterator-sources.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

function inspect<T>(code: string, read: (value: Expression, file: SourceFile) => T): T {
  using api = openTypeScript();
  using parsed = parseModule(api, 'review.ts', code);
  const last = parsed.sourceFile.statements.at(-1);
  if (last === undefined || !isExpressionStatement(last))
    throw new Error('missing final expression');
  return read(unwrapped(last.expression), parsed.sourceFile);
}

describe('native promise combinators called through apply without an argument list', () => {
  it.each([
    ['Promise.all.apply(Promise)', false],
    ['Promise.all.apply()', false],
    ['Promise.all.apply(Promise, null)', false],
    ['Promise.all.apply(Promise, undefined)', false],
    ['Promise.all.apply(Promise, args)', true],
    ['Promise.all.apply(Promise, ...rest)', true],
    ['Promise.all.apply(...pair)', true],
    ['Promise.all.apply(Promise, [...args])', true],
  ] as const)('reads the rejection inputs of %s as unresolved: %s', (code, unresolved) => {
    expect(
      inspect(code, (call) => isCallExpression(call) && allRejectionInputs(call) === undefined),
    ).toBe(unresolved);
  });

  it.each([
    ['Promise.race.apply(Promise)', false],
    ['Promise.any.apply(Promise, null)', false],
    ['Promise.race.apply(Promise, undefined)', false],
    ['Promise.race.apply(Promise, args)', true],
    ['Promise.any.apply(Promise, ...rest)', true],
  ] as const)('reads the fulfillment inputs of %s as unresolved: %s', (code, unresolved) => {
    expect(inspect(code, (call) => raceFulfillmentInputs(call) === undefined)).toBe(unresolved);
  });
});

describe('a native compile called on one of the alternatives of a conditional', () => {
  const replaced = 'const re = /a/; re.compile = replacement;';

  it.each([
    [`${replaced} (choose ? re : /b/).compile('c')`, null],
    [`${replaced} (choose ? /b/ : re).compile('c')`, null],
    [`${replaced} (choose ? (other ? re : /b/) : /d/).compile('c')`, null],
    [`${replaced} re.compile('c')`, null],
    [`const re = /a/; (choose ? re : /b/).compile('c')`, '(choose ? re : /b/)'],
    [
      `const re = /a/; const other = /b/; other.compile = replacement; (choose ? re : /d/).compile('c')`,
      '(choose ? re : /d/)',
    ],
  ] as const)('selects the receiver of %s: %s', (code, receiver) => {
    expect(
      inspect(code, (call) => {
        if (!isCallExpression(call)) throw new Error('missing call');
        const value = regexpCompileReceiver(call);
        return value === null ? null : value?.getText();
      }),
    ).toBe(receiver);
  });
});

describe('a next replaced on one of the alternatives of a conditional receiver', () => {
  it.each([
    [
      'const a=new Set([item]).values(); a.next=()=>({value:0}); (flag ? a : b).next().value',
      false,
    ],
    [
      'const a=new Set([item]).values(); a.next=()=>({value:0}); (flag ? b : a).next().value',
      false,
    ],
    [
      'const a=new Map([[0,item]]).values(); a.next=()=>({value:0}); (flag ? (other ? b : a) : c).next().value',
      false,
    ],
    ['const a=new Set([item]).values(); a.next=()=>({value:0}); a.next().value', false],
    ['const a=new Set([item]).values(); (flag ? a : a).next().value', true],
    [
      'const a=new Set([item]).values(); const other={}; other.next=()=>0; (flag ? a : a).next().value',
      true,
    ],
  ] as const)('uses the original iterator payload in %s: %s', (code, contains) => {
    expect(
      inspect(code, (value) => {
        const selections = regexpIteratorSelections(value, []);
        return selections?.some((entry) => entry.value.getText() === 'item') === true;
      }),
    ).toBe(contains);
  });
});
