import { isCallExpression, isExpressionStatement, isNewExpression } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { regexpAwaitedArrayFields } from '../src/compiler/render-regexp-array-fields.ts';
import { regexpConstructionAnswers } from '../src/compiler/render-regexp-construction-returns.ts';
import { regexpConstructorSources } from '../src/compiler/render-regexp-constructor-sources.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('sources selected by constructor analysis', () => {
  it.each([
    ['Object.create(null);', []],
    ['Object.create((null));', []],
    ['({__proto__:null});', []],
    ['({__proto__:parent});', ['parent']],
    ['Object.create(parent) as Record<string, unknown>;', ['parent']],
    ['class Base{}class Child extends Base{};(Child);', ['Base']],
    ['class Base{}const Child=class extends Base{};Child;', ['Base']],
    ['class Base{}const Child=class extends Base{};const Alias=Child;(Alias);', ['Base']],
    ['const Child=class{};Child;', []],
    ['const {Child}=record;Child;', undefined],
  ] as const)('reads %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'constructors.ts', code);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));

    expect(regexpConstructorSources(last.expression)?.map((node) => node.getText())).toStrictEqual(
      expected,
    );
  });

  it.each([
    ['Reflect.construct(...args);', undefined],
    ['ordinary(...args);', []],
    [
      'class Base{constructor(){return result}}class Child extends Base{constructor();constructor(){super()}}new Child();',
      ['result'],
    ],
    [
      'class Base{constructor(x){return x}}class Child extends Base{constructor(){if(flag)super(left);else super(right)}}new Child();',
      ['x', 'left', 'right'],
    ],
    [
      'class Base{constructor(x){return x}}class Child extends Base{constructor(){if(false)super(left);else super(right)}}new Child();',
      ['x', 'right'],
    ],
    [
      'class Base{constructor(x){return x}}class Child extends Base{constructor(){super(right)}}new Child();',
      ['x', 'right'],
    ],
  ] as const)('returns possible construction inputs of %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'returns.ts', code);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));
    const call = last.expression;
    assert(isCallExpression(call) || isNewExpression(call));
    const answers = regexpConstructionAnswers(call)?.map((node) => node.getText());

    expect(answers === undefined ? undefined : new Set(answers)).toStrictEqual(
      expected === undefined ? undefined : new Set(expected),
    );
  });

  it.each([
    ['[input]', undefined],
    ['[{item: value}]', ['value']],
    ['[{}]', []],
  ] as const)('reads an originally selected array element in %s', (code, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'entries.ts', `${code};`);
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last));
    const array = last.expression;

    expect(
      regexpAwaitedArrayFields(array, ['0', 'item'], array)?.map((node) => node.getText()),
    ).toStrictEqual(expected);
  });
});
