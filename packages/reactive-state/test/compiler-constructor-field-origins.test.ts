import {
  type Node,
  isCallExpression,
  isClassDeclaration,
  isExpressionStatement,
  isFunctionDeclaration,
  isMethodDeclaration,
  isReturnStatement,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { memberEntries } from '../src/compiler/class-member-entries.ts';
import { factoryAnswerSources } from '../src/compiler/factory-answer-sources.ts';
import { constructorOf, copiedOntoThis, instanceFields } from '../src/compiler/instance-fields.ts';
import { looseThis } from '../src/compiler/instance-this-reads.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';

describe('a class’s known member keys', () => {
  it('normalizes an ordinary and a computed numeric spelling', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'class.ts', 'class Card { 0x1() {} [2]() {} }');
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));
    const methods = new Map<string, Node | readonly Node[]>();

    memberEntries(node, methods, { fields: false, statics: false });

    expect([...methods.keys()]).toStrictEqual(['1', '2']);
  });
});

describe('a constructor’s assigned fields', () => {
  it('keeps writes in source order and expands a known spread to copied objects', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `class Card { constructor() { this.label = 'first'; Object.assign(this, ...[{ title: 'two' }]); this.label = 'last'; } }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));

    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual([
      "'first'",
      "{ title: 'two' }",
      "'last'",
    ]);
  });

  it('keeps a spread input visible without proving the fields of an unknown list', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'fields.ts',
      `class Card { constructor(sources) { Object.assign(this, ...sources, { title: 'last' }); } }`,
    );
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));
    const call = constructorOf(node)?.body?.statements[0];
    assert(call !== undefined && isExpressionStatement(call) && isCallExpression(call.expression));

    expect(copiedOntoThis(call.expression).map((value) => value.getText())).toStrictEqual([
      'sources',
      "{ title: 'last' }",
    ]);
    expect(instanceFields(node)?.map(({ value }) => value.getText())).toStrictEqual([
      "{ title: 'last' }",
    ]);
  });
});

describe('the lifetime of a method’s receiver', () => {
  it.each([
    { body: 'this.label;', escapes: false },
    { body: 'throw this;', escapes: true },
    { body: 'throw this.label;', escapes: true },
  ])('tracks the receiver in $body', ({ body, escapes }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'throw.ts', `class Card { render() { ${body} } }`);
    const node = parsed.sourceFile.statements[0];
    assert(node !== undefined && isClassDeclaration(node));
    const method = node.members[0];
    assert(method !== undefined && isMethodDeclaration(method));

    expect(looseThis(method)).toBe(escapes);
  });
});

describe('a forwarded factory argument awaited after a selected member', () => {
  it('keeps the await on the member of the source factory’s result', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'factory.ts',
      `
      function inner(value) { return value; }
      function relay({ part }) { return inner(part); }
      function source() { return { part: 'ready' }; }
      relay(source());
    `,
    );
    const [inner, relay, , invoked] = parsed.sourceFile.statements;
    assert(inner !== undefined && isFunctionDeclaration(inner));
    assert(relay !== undefined && isFunctionDeclaration(relay));
    const answer = inner.body?.statements[0];
    const handed = relay.body?.statements[0];
    assert(answer !== undefined && isReturnStatement(answer) && answer.expression !== undefined);
    assert(
      handed !== undefined &&
        isReturnStatement(handed) &&
        handed.expression !== undefined &&
        isCallExpression(handed.expression),
    );
    assert(
      invoked !== undefined &&
        isExpressionStatement(invoked) &&
        isCallExpression(invoked.expression),
    );
    const awaits = new Set<boolean | undefined>();
    const call = handed.expression;

    factoryAnswerSources(
      {
        fn: inner,
        answer: answer.expression,
        call,
        keys: [],
        awaitedAt: [0],
        parents: [{ fn: relay, call: invoked.expression }],
      },
      (candidate, awaited) => {
        if (isFunctionDeclaration(candidate) && candidate.name?.text === 'source')
          awaits.add(awaited);
        return [];
      },
    );

    expect([...awaits]).toStrictEqual([false]);
  });
});
