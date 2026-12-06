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
