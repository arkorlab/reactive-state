import { isCallExpression, isExpressionStatement, isFunctionDeclaration } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { unwrapped } from '../src/compiler/bounded.ts';
import { functionSources } from '../src/compiler/cross-functions.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { answersThis, changesThisUnanswered } from '../src/compiler/write-handed-bound.ts';
import { tracedCall } from '../src/compiler/write-traced-native-calls.ts';

describe('traced native results and callable sources', () => {
  it.each([
    ['known()', true],
    ['(flag ? known : create())()', false],
    ['(flag ? asynchronous : create())().then()', false],
    ['(current = known)()', true],
    ['Reflect.construct(Factory, [])', false],
    ['Array.of("draft", "ready")', true],
    ['Array.of(unknown())', false],
    ['Array.of(unknown()).at(0)', false],
    ['new Array(unknown(), "ready").at(0)', false],
    ['Object.values({ label: "draft" }).at(0)', true],
    ['Object.values(unknown()).at(0)', false],
    ['Object.entries(unknown())', false],
    ['Promise.resolve("draft").then()', true],
    ['Promise.all(["draft", "ready"]).then()', true],
    ['Promise.resolve(unknown())', false],
    ['Promise.resolve(unknown()).then()', false],
    ['Promise.all([unknown()]).then()', false],
  ])('proves only available result origins in %s', (expression, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'origins.ts',
      [
        'function known() { return "ready"; }',
        'async function asynchronous() { return "ready"; }',
        'function create() { return () => "draft"; }',
        'let current;',
        `${expression};`,
      ].join('\n'),
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(tracedCall(last.expression, (value) => [unwrapped(value)])).toBe(expected);
  });

  it('keeps a custom factory result under a platform spelling opaque', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'origins.ts',
      'const Promise = { factory() { return () => "draft"; } }; Promise.factory()();',
    );
    const last = parsed.sourceFile.statements.at(-1);
    assert(last !== undefined && isExpressionStatement(last) && isCallExpression(last.expression));

    expect(functionSources(last.expression.expression).opaque).toBe(true);
  });

  it('reports a direct receiver return as an answer', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'receivers.ts',
      [
        'function receiver() { return this; }',
        'function member() { return this.label; }',
        'function publish() { announce(this); }',
      ].join('\n'),
    );
    const functions = parsed.sourceFile.statements.filter((each) => isFunctionDeclaration(each));

    expect(functions.map((each) => answersThis(each))).toStrictEqual([true, true, false]);
    expect(functions.map((each) => changesThisUnanswered(each))).toStrictEqual([
      false,
      false,
      true,
    ]);
  });
});
