import {
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isReturnStatement,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { framesKey } from '../src/compiler/write-call-frames.ts';
import { elementArguments } from '../src/compiler/write-element-arguments.ts';
import { returnedArguments } from '../src/compiler/write-return-arguments.ts';

describe('source locations of chained call frames', () => {
  it('gives the inner and outer step different keys', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'chained.ts', 'function make() { return () => {}; } make()();');
    const [fn, statement] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    assert(statement !== undefined && isExpressionStatement(statement));
    const outer = statement.expression;
    assert(isCallExpression(outer));
    const inner = outer.expression;
    assert(isCallExpression(inner));
    const key = (call: typeof outer) =>
      framesKey({ fn, call: { call, borrowed: false }, held: () => [] });

    expect(key(inner)).not.toStrictEqual(key(outer));
  });
});

describe('selected literal members with source prototypes', () => {
  it.each([
    ['an inherited member', '{ __proto__: source }', ['items'], ['input']],
    ['an own member that shadows the prototype', '{ __proto__: source, items: [] }', ['items'], []],
    ['an object with no prototype', '{ __proto__: null }', ['items'], []],
    ['a computed own __proto__ member', "{ ['__proto__']: source }", ['__proto__'], ['input']],
  ] as const)('retains the selected source of %s', (_what, value, path, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'literal-member.ts',
      `function pick(source) { return ${value}; } pick(input);`,
    );
    const [fn, statement] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );
    const answer = fn.body?.statements[0];
    assert(answer !== undefined && isReturnStatement(answer) && answer.expression !== undefined);

    const actuals = elementArguments(
      fn,
      answer.expression,
      { borrowed: false, call: statement.expression },
      path,
    );

    expect(new Set(actuals.map(({ value: actual }) => actual.getText()))).toStrictEqual(
      new Set(expected),
    );
  });
});

describe('actual arguments of selected returned values', () => {
  it.each([
    {
      what: 'a reassigned class',
      source:
        'function pick(value) { let C = class {}; C = class { field = value }; return new C(); }',
      expected: [['input', []]],
    },
    {
      what: 'a stable class',
      source: 'function pick(value) { const C = class { field = value }; return new C(); }',
      expected: [['input', []]],
    },
    {
      what: 'an unrelated class field',
      source: 'function pick(value) { const C = class { field = {}; }; return new C(); }',
    },
    {
      what: 'an excluded rest member',
      source: 'function pick({ skip, ...rest }) { return rest.skip; }',
    },
    {
      what: 'a query of an excluded rest member',
      source: 'function pick({ skip, ...rest }) { return rest; }',
      path: ['skip'],
    },
    {
      what: 'a kept rest member',
      source: 'function pick({ skip, ...rest }) { return rest.keep; }',
      expected: [['input', ['keep']]],
    },
    {
      what: 'a retained named member beside a numeric exclusion',
      source: 'function pick({ 0: ignored, ...rest }) { return rest.keep; }',
      expected: [['input', ['keep']]],
    },
    {
      what: 'a retained member after querying the rest result',
      source: 'function pick({ 1.0: ignored, ...rest }) { return rest; }',
      path: ['keep'],
      expected: [['input', []]],
    },
    {
      what: 'a direct selection of an excluded numeric key',
      source: 'function pick({ 0x10: ignored, ...rest }) { return rest["16"]; }',
    },
    {
      what: 'a query for a normalized numeric exclusion',
      source: 'function pick({ [1.50]: ignored, ...rest }) { return rest; }',
      path: ['1.5'],
    },
    {
      what: 'a retained member below a nested numeric exclusion',
      source: 'function pick(...[{ [0]: ignored, ...rest }]) { return rest.keep; }',
      expected: [['input', ['keep']]],
    },
    {
      what: 'a retained member beside an asserted string exclusion',
      source: "function pick({ [<string>'skip']: ignored, ...rest }) { return rest.keep; }",
      expected: [['input', ['keep']]],
    },
    {
      what: 'an unread excluded property name',
      source: 'function pick({ [key]: skip, ...rest }) { return rest.keep; }',
    },
    {
      what: 'an excluded member below an array rest binding',
      source: 'function pick(...[{ skip, ...rest }]) { return rest.skip; }',
    },
  ])('follows $what', ({ source, path = [], expected = [] }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'returned-argument.ts', `${source} pick(input);`);
    const [fn, statement] = parsed.sourceFile.statements;
    assert(fn !== undefined && isFunctionDeclaration(fn));
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isCallExpression(statement.expression),
    );
    const answer = fn.body?.statements.at(-1);
    assert(answer !== undefined && isReturnStatement(answer) && answer.expression !== undefined);
    const actuals = returnedArguments(
      fn,
      answer.expression,
      { borrowed: false, call: statement.expression },
      { path, kept: true },
    );

    expect(
      new Set(actuals.map(({ value, path: keys }) => JSON.stringify([value.getText(), keys]))),
    ).toStrictEqual(new Set(expected.map((item) => JSON.stringify(item))));
  });
});
