import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isSpreadElement,
} from 'typescript/ast';

import { boundCallOf, type BoundCall } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/** Imported fetch callable identity adds possible body inputs without proving caller-property history. */

const CALLERS: ReadonlySet<string> = new Set(['apply', 'call']);
const APPLIES: ReadonlySet<string> = new Set(['Reflect.apply']);
const SLOTS = { reflected: 3 } as const;

interface FetchInputArguments {
  readonly given: readonly Expression[];
  readonly direct: false;
  readonly possible: readonly Expression[];
}

/** Invoked imported callers and bindings keep all original possible input arguments. */
export function importedFetchArguments(
  call: CallExpression,
  nativePathOf: ((source: Expression) => string | undefined) | undefined,
): FetchInputArguments | undefined {
  if (nativePathOf === undefined) return undefined;
  const bound = boundCallOf({ expression: nativeCallableSource(call.expression).source });
  if (bound !== undefined && nativePathOf(bound.source) === 'fetch')
    return possibleInputs(call, bound);
  const callee = unwrapped(call.expression);
  if (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    CALLERS.has(frameMemberName(callee) ?? '') &&
    nativePathOf(callee.expression) === 'fetch'
  )
    return possibleInputs(call, bound);
  const reflected = nativePrefixArguments(call, APPLIES, SLOTS.reflected);
  const target = reflected?.[0];
  return target !== undefined && nativePathOf(target) === 'fetch'
    ? possibleInputs(call, bound)
    : undefined;
}

/** Unproven caller and binding properties exclude no receiver, applied holder or captured position. */
function possibleInputs(call: CallExpression, bound: BoundCall | undefined): FetchInputArguments {
  return {
    given: [],
    direct: false,
    possible: [...(bound?.binding.arguments ?? []), ...call.arguments].map((value) =>
      isSpreadElement(value) ? value.expression : value,
    ),
  };
}
