import {
  isCallExpression,
  isClassDeclaration,
  isElementAccessExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isPropertyAccessExpression,
  type SourceFile,
} from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { projectReceiver, receiverMethodCalls } from '../src/compiler/receiver-method-calls.ts';
import { receiverOf } from '../src/compiler/this-aliases.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import {
  argumentsReads,
  type Callees,
  invocationsOf,
} from '../src/compiler/write-handed-formals.ts';
import { getterPath } from '../src/compiler/write-handed-getters.ts';

function lastCall(file: SourceFile) {
  const statement = file.statements.at(-1);
  assert(
    statement !== undefined &&
      isExpressionStatement(statement) &&
      isCallExpression(statement.expression),
  );
  return statement.expression;
}

const CALLEES: Callees = {
  classesAlone: () => false,
  classesOf: () => [],
  functionsOf: () => ({ functions: [], unread: false }),
  givenOn: vi.fn<Callees['givenOn']>(),
  nativeOpen: () => false,
  nativePathOf: vi.fn<Callees['nativePathOf']>(),
  nativeShadowed: () => false,
  replacedOn: () => false,
};

describe('an original object getter selected with a computed name', () => {
  it('uses the same constant key as the member access', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'getter.ts',
      `const key = 'selected'; const object = { get [key]() { return this.item; } }; object[key];`,
    );
    const statement = parsed.sourceFile.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isElementAccessExpression(statement.expression),
    );

    expect(getterPath(statement.expression, ['item', 'label'])).toStrictEqual(['label']);
  });

  it.each([
    { fields: 'get selected() { return this.item; }, ...{ selected: {} }', expected: undefined },
    { fields: 'get selected() { return this.item; }, ...opaque', expected: undefined },
    { fields: 'get selected() { return this.item; }, [key]: {}', expected: undefined },
    { fields: 'get selected() { return this.item; }, ...{ other: {} }', expected: ['label'] },
    { fields: 'get selected() { return this.item; }, set selected(value) {}', expected: ['label'] },
    { fields: '...opaque, get selected() { return this.item; }', expected: ['label'] },
  ])('projects the surviving getter in $fields', ({ fields, expected }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'getter.ts', `const object = { ${fields} }; object.selected;`);
    const statement = parsed.sourceFile.statements.at(-1);
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isPropertyAccessExpression(statement.expression),
    );

    expect(getterPath(statement.expression, ['item', 'label'])).toStrictEqual(expected);
  });
});

describe('actual arguments of a borrowed call with a spread', () => {
  it.each([
    { source: 'f.call(receiver, ...payload);', actuals: ['payload'] },
    { source: 'Reflect.apply(f, receiver, ...[payload]);', actuals: ['payload'] },
    { source: 'f.call(...[receiver, first], second);', actuals: ['first', 'second'] },
    { source: 'f.call(...[receiver], ...payload);', actuals: ['payload'] },
    { source: 'f.apply(receiver, ...[[], ignored]);', actuals: ['[]'] },
    { source: 'Reflect.apply(f, receiver, ...[[], ignored]);', actuals: ['[]'] },
    {
      source: 'Reflect.apply(f, receiver, ...lead, payload, ignored);',
      actuals: ['lead', 'payload'],
    },
  ])('excludes the receiver in $source', ({ source, actuals }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'call.ts', source);
    const invocation = invocationsOf(lastCall(parsed.sourceFile), CALLEES)[0];

    expect(invocation?.receiver?.getText()).toBe('receiver');
    expect(invocation?.actuals.map(({ value }) => value.getText())).toStrictEqual(actuals);
  });

  it.each([
    { source: 'f.call(...lead, receiver, holder);', earliest: 0 },
    { source: 'f.call(receiver, first, ...lead, holder);', earliest: 1 },
  ])('keeps the earliest formal position in $source', ({ source, earliest }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'call.ts', source);
    const invocation = invocationsOf(lastCall(parsed.sourceFile), CALLEES)[0];
    const holder = invocation?.actuals.find(({ value }) => value.getText() === 'holder');

    expect(holder).toMatchObject({ index: earliest, spread: true });
  });
});

describe('the actuals of a bound invocation', () => {
  it.each([
    {
      source: 'fn.bind(receiver, first)(second);',
      actuals: ['first', 'second'],
      receiver: 'receiver',
    },
    {
      source: 'fn.bind(...[receiver, first])(second);',
      actuals: ['first', 'second'],
      receiver: 'receiver',
    },
    { source: 'fn.bind(...[receiver], ...payload)();', actuals: ['payload'], receiver: 'receiver' },
    { source: 'fn.bind(...[receiver, first]);', actuals: ['first'], receiver: 'receiver' },
    { source: 'fn.bind(...payload)();', actuals: ['payload'], receiver: undefined },
    { source: 'new (Box.bind(...[receiver, first]))(second);', actuals: ['first', 'second'] },
  ])('consumes one receiver value in $source', ({ source, actuals, receiver }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'bind.ts', `class Box { constructor() {} } ${source}`);
    const statement = parsed.sourceFile.statements.at(-1);
    const cls = parsed.sourceFile.statements.find((each) => isClassDeclaration(each));
    assert(statement !== undefined && isExpressionStatement(statement) && cls !== undefined);
    const invocation = invocationsOf(statement.expression, {
      ...CALLEES,
      classesAlone: () => true,
      classesOf: () => [cls],
    })[0];

    expect(invocation?.actuals.map(({ value }) => value.getText())).toStrictEqual(actuals);
    expect(invocation?.receiver?.getText()).toBe(receiver);
  });

  it.each([
    { bound: 'null, ...extras, {}', index: 1 },
    { bound: '...extras, {}, {}', index: 1 },
    { bound: 'null, {}, {}', index: 2 },
    { bound: 'null, ...extras', index: 0 },
    { bound: '...extras, {}', index: 0 },
  ])('keeps the earliest reflected position after bind($bound)', ({ bound, index }) => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'bound-reflect.ts',
      `class Box { constructor() {} } Reflect.construct(Box.bind(${bound}), [original]);`,
    );
    const [cls] = parsed.sourceFile.statements;
    assert(cls !== undefined && isClassDeclaration(cls));
    const invocation = invocationsOf(lastCall(parsed.sourceFile), {
      ...CALLEES,
      classesAlone: () => true,
      classesOf: () => [cls],
      nativePathOf: () => 'Reflect.construct',
    })[0];
    const reflected = invocation?.actuals.at(-1);

    expect(reflected?.value.getText()).toBe('[original]');
    expect(reflected).toMatchObject({ index, spread: true });
  });
});

describe('arguments read in the enclosing callable', () => {
  it('includes computed method names and skips their method bodies', () => {
    using api = openTypeScript();
    using parsed = parseModule(
      api,
      'arguments.ts',
      'function make() { return { [arguments[0]]() { return arguments[1]; } }; }',
    );
    const statement = parsed.sourceFile.statements[0];
    assert(statement !== undefined && isFunctionDeclaration(statement));

    expect(argumentsReads(statement).map(({ parent }) => parent.getText())).toStrictEqual([
      'arguments[0]',
    ]);
  });
});

describe('a receiver selected across an await', () => {
  it.each([
    { source: 'this.method.call(await this.card);', keys: ['card', undefined] },
    { source: 'this.method.call((await this.card).body);', keys: ['card', undefined] },
    { source: 'this.method.call(this.card.body);', keys: ['card', 'body'] },
  ])('keeps the known path to the await in $source', ({ source, keys }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'projection.ts', source);
    const receiver = receiverMethodCalls(lastCall(parsed.sourceFile))[0];
    assert(receiver !== undefined);

    expect(projectReceiver(receiver, undefined)).toStrictEqual({
      foreign: true,
      keys,
      receiver: undefined,
    });
  });

  it('does not treat awaiting a member as keeping the same receiver', () => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'receiver.ts', '(await this.card).label;');
    const statement = parsed.sourceFile.statements[0];
    assert(
      statement !== undefined &&
        isExpressionStatement(statement) &&
        isPropertyAccessExpression(statement.expression),
    );

    expect(receiverOf(statement.expression)).toBe(false);
  });
});
