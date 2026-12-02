import {
  isCallExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isPropertyAccessExpression,
  type SourceFile,
} from 'typescript/ast';
import { assert, describe, expect, it, vi } from 'vitest';

import { projectReceiver, receiverMethodCalls } from '../src/compiler/receiver-method-calls.ts';
import { receiverOf } from '../src/compiler/this-aliases.ts';
import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { type Callees, invocationsOf } from '../src/compiler/write-handed-formals.ts';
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
});

describe('actual arguments of a borrowed call with a spread', () => {
  it.each([
    { source: 'f.call(receiver, ...payload);', actuals: ['payload'] },
    { source: 'Reflect.apply(f, receiver, ...[payload]);', actuals: ['payload'] },
    { source: 'f.call(...[receiver, first], second);', actuals: ['first', 'second'] },
    { source: 'f.call(...[receiver], ...payload);', actuals: ['payload'] },
  ])('excludes the receiver in $source', ({ source, actuals }) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'call.ts', source);
    const invocation = invocationsOf(lastCall(parsed.sourceFile), CALLEES)[0];

    expect(invocation?.receiver?.getText()).toBe('receiver');
    expect(invocation?.actuals.map(({ value }) => value.getText())).toStrictEqual(actuals);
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
