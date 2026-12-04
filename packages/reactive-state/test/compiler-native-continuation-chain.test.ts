import { isCallExpression, isExpressionStatement } from 'typescript/ast';
import { assert, describe, expect, it } from 'vitest';

import { openTypeScript, parseModule } from '../src/compiler/typescript.ts';
import { nativeContinuationChain } from '../src/compiler/write-promise-continuation-chain.ts';

describe('native settlement and continuation calls', () => {
  it.each([
    ["Promise.resolve('first').then(() => 'second')", true],
    ["Promise.reject('first').catch(() => 'recovered').then(() => 'last')", true],
    ["queue.resolve('first').then(() => 'second')", false],
  ] as const)('classifies %s', (expression, expected) => {
    using api = openTypeScript();
    using parsed = parseModule(api, 'continuations.ts', `${expression};`);
    const [statement] = parsed.sourceFile.statements;
    assert(statement !== undefined && isExpressionStatement(statement));
    const call = statement.expression;
    assert(isCallExpression(call));

    expect(nativeContinuationChain(call, call)).toBe(expected);
  });
});
