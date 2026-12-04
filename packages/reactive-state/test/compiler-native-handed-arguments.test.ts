import {
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isExpressionStatement,
  isIdentifier,
  isMethodDeclaration,
  isNewExpression,
  isVariableStatement,
} from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { globalPathOf } from '../src/compiler/code-globals.ts';
import { answersOf } from '../src/compiler/kept-code.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import type { Callees, Written } from '../src/compiler/write-handed-formals.ts';
import { nativeHanded, nativeUse } from '../src/compiler/write-handed-natives.ts';
import { thisMethods } from '../src/compiler/write-handed-this.ts';
import { importedWrappedPromiseInput } from '../src/compiler/write-imported-promise-inputs.ts';
import { spreadElements } from '../src/compiler/write-spread-elements.ts';

describe('source values from a nested spread', () => {
  it.each([
    { source: 'const/*note*/ entries = [published]; [...entries]', expected: ['published'] },
    { source: 'const entries = [published]; [...entries]', expected: ['published'] },
    { source: 'const/*note*/ entries = [[published]]; [...entries]', expected: ['[published]'] },
    {
      source: 'const/*note*/ entries = [published]; expose(entries); [...entries]',
      expected: ['entries', 'published'],
    },
    { source: 'let entries = [published]; [...entries]', expected: ['entries'] },
  ])('selects the written values of $source', ({ source, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'nested-spread.ts', source);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(statement !== undefined && isExpressionStatement(statement));

    expect(spreadElements(statement.expression).map((value) => value.getText())).toStrictEqual(
      expected,
    );
  });
});

const CALLEES: Callees = {
  functionsOf: () => ({ functions: [], unread: false }),
  classesOf: () => [],
  classesAlone: () => false,
  replacedOn: () => false,
  nativeShadowed: () => false,
  givenOn: (): ReturnType<Callees['givenOn']> => undefined,
  nativePathOf: (value) => globalPathOf(value)?.join('.'),
  nativeOpen: () => false,
};

const NO_WRITES: Written = {
  positions: new Set(),
  returned: new Set(),
  answered: new Set(),
  from: undefined,
  answeredFrom: undefined,
};

describe('native calls with source-written inputs', () => {
  it.each(['Array.from.call(...forwarded)', 'Array.from.apply(...forwarded)'])(
    'leaves the argument layout unknown in %s',
    (expression) => {
      using api = openTypeScript();
      using parsed = parseModule(api, 'inputs.ts', `${expression};`);
      const [statement] = parsed.sourceFile.statements;
      assert(statement !== undefined && isExpressionStatement(statement));

      expect(nativeHanded(statement.expression, CALLEES)).toBeUndefined();
    },
  );

  it('recognizes a Promise executor as an invoked callback', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'inputs.ts', 'new Promise(executor);');
    const [statement] = parsed.sourceFile.statements;
    assert(statement !== undefined && isExpressionStatement(statement));
    const handed = nativeHanded(statement.expression, CALLEES);
    const callbacks = handed?.map(({ node, called }) => ({ called, name: node.getText() }));

    expect(callbacks).toStrictEqual([{ called: true, name: 'executor' }]);
  });

  it.each([
    ['fetch("/labels", { method: "GET" })', ['reads', 'reads']],
    ['fetch(new URL("/labels", origin), { body: stream })', ['reads', 'writes']],
    ['new Request(previous, { method: "GET" })', ['writes', 'reads']],
    ['new Response(stream, { status: 201 })', ['writes', 'reads']],
  ])('classifies only possible body-bearing inputs of %s as writes', (expression, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'inputs.ts', `${expression};`);
    const [statement] = parsed.sourceFile.statements;
    assert(statement !== undefined && isExpressionStatement(statement));
    const { expression: call } = statement;
    assert(isCallExpression(call) || isNewExpression(call));

    expect(
      (call.arguments ?? []).map((node) => nativeUse(call, node, CALLEES, () => NO_WRITES)),
    ).toStrictEqual(expected);
  });

  it.each([
    ['static label = "ready";', false],
    ['static create() { new Inner(); }', false],
    ['static create() { return new Inner(); }', true],
    ['static self = Inner;', true],
  ])('reads the openness of a named class with %s', (member, open) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'classes.ts',
      `const Outer = class Inner { ${member} invoke() { return this.read(); } read() {} };`,
    );
    const [statement] = parsed.sourceFile.statements;
    assert(statement !== undefined && isVariableStatement(statement));
    const made = statement.declarationList.declarations[0]?.initializer;
    assert(made !== undefined && isClassExpression(made));
    const invoke = made.members.find(
      (each) => isMethodDeclaration(each) && isIdentifier(each.name) && each.name.text === 'invoke',
    );
    assert(invoke !== undefined);
    const [call] = answersOf(invoke);
    assert(call !== undefined);

    expect(thisMethods(call, false, 'read', CALLEES).open).toBe(open);
  });

  it.each([
    { use: 'const box = new Box(); box.read = () => "local"; box.invoke();', open: true },
    { use: 'Object.assign(new Box(), { read: () => "local" }).invoke();', open: true },
    { use: 'const box = new Box(); observe(box); box.invoke();', open: true },
    { use: 'const box = new Box(); box.invoke();', open: false },
    { use: 'new Box().invoke();', open: false },
    {
      use: 'const box = new Box(); box.read = () => "local"; Box.invoke();',
      open: false,
      statics: true,
    },
  ])('checks whether a construction can change dispatch in $use', ({ use, open, statics }) => {
    using api = openTypeScript();
    const prefix = statics === true ? 'static ' : '';
    using parsed = parseModule(
      api,
      'classes.ts',
      `class Box { ${prefix}invoke() { return this.read(); } ${prefix}read() { return "initial"; } ${statics === true ? 'read() { return "instance"; }' : ''} } ${use}`,
    );
    const [made] = parsed.sourceFile.statements;
    assert(made !== undefined && isClassDeclaration(made));
    const invoke = made.members.find((each) => isMethodDeclaration(each));
    assert(invoke !== undefined);
    const [call] = answersOf(invoke);
    assert(call !== undefined);

    expect(thisMethods(call, false, 'read', CALLEES).open).toBe(open);
  });

  it('finds a real imported promise input and skips a hole in its apply list', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'inputs.ts',
      "import { tasks } from './tasks'; tasks.resolve.apply(tasks, [,]); tasks.resolve.apply(tasks, ['draft']);",
    );
    const calls = parsed.sourceFile.statements.flatMap((statement) => {
      if (!isExpressionStatement(statement) || !isCallExpression(statement.expression)) return [];
      return [statement.expression];
    });

    expect(calls.map((call) => importedWrappedPromiseInput(call)?.value.getText())).toStrictEqual([
      undefined,
      "'draft'",
    ]);
  });
});
