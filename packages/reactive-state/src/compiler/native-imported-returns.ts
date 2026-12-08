import type { CallExpression, Expression, Node } from 'typescript/ast';

import { importedCallableSourcesBounded } from './cross-write-returns.ts';
import type { WriteReading } from './cross-write-types.ts';
import { callableAnswers } from './write-call-returns.ts';
import { heldByValue } from './write-origins.ts';
import { returnedArguments } from './write-return-arguments.ts';

const LIMIT = 2048;

export interface NativeReturnedSource {
  readonly value: Expression;
  readonly keys: readonly string[];
}

/** Original source returns of a selected application import and their actual inputs. */
export function nativeImportedReturns(
  call: CallExpression,
  keys: readonly string[],
  reading: WriteReading | undefined,
  awaited = false,
): readonly NativeReturnedSource[] | undefined {
  const origins = heldByValue(call.expression, []);
  if (reading === undefined) return origins.some((held) => held.local !== true) ? undefined : [];
  const source = call.getSourceFile().fileName;
  const found: NativeReturnedSource[] = [];
  for (const held of origins) {
    const selected = importedCallableSourcesBounded(held, source, reading);
    if (selected.overflow) return undefined;
    for (const fn of selected.functions)
      if (!appendFunctionReturns(fn, found, { call, keys, awaited })) return undefined;
  }
  return found;
}

/** The original answer and formal inputs share one finite output budget. */
function appendFunctionReturns(
  fn: Node,
  found: NativeReturnedSource[],
  context: {
    readonly call: CallExpression;
    readonly keys: readonly string[];
    readonly awaited: boolean;
  },
): boolean {
  const { call, keys, awaited } = context;
  for (const answer of callableAnswers(fn, awaited)) {
    if (found.length >= LIMIT) return false;
    found.push({ value: answer, keys });
    const inputs = returnedArguments(fn, answer, { call, borrowed: false }, { path: keys });
    for (const input of inputs) {
      if (found.length >= LIMIT) return false;
      found.push({
        value: input.value,
        keys: [...input.path, ...keys.slice(input.consumed ?? 0)],
      });
    }
  }
  return true;
}
