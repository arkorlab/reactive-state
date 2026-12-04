import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isVoidExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { globalPathOf } from './code-globals.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { literalArrayElements, literalArraySlots } from './framed-array-slots.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeArguments } from './framed-native-arguments.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { CALLING } from './throw-callback-methods.ts';
import { nativePairArguments } from './write-prototype-arguments.ts';

/** Possible native array callbacks, without a native-caller completion or replacement proof. */

const CALLBACKS = new WeakMap<CallExpression, readonly Expression[]>();
const FROM = new Set(['Array.from']);
const BORROWED = new Set([...CALLING.keys()].map((name) => `Array.prototype.${name}`));
const VISITS_HOLES = new Set(['find', 'findIndex', 'findLast', 'findLastIndex']);
const REDUCTIONS = new Set(['reduce', 'reduceRight']);
const COMPARISONS = new Set(['sort', 'toSorted']);

/** Fixed native argument positions add source callbacks, beside ordinary source-call candidates. */
export function accessorCallbacks(call: CallExpression): readonly Expression[] {
  const cached = CALLBACKS.get(call);
  if (cached !== undefined) return cached;
  const found = selectedCallbacks(call);
  CALLBACKS.set(call, found);
  return found;
}

/** Borrowed natives bypass own methods; direct native-shaped methods need a written array source. */
function selectedCallbacks(call: CallExpression): readonly Expression[] {
  const mapper = nativePairArguments(call, FROM)?.[1];
  if (mapper !== undefined) return [mapper];
  const bound = boundCallback(call);
  if (bound !== undefined) return bound;
  const borrowed = framedNativeArguments(call, BORROWED);
  if (borrowed !== undefined && !borrowed.constructed)
    return borrowed.args === undefined ? [] : nativeArgumentAt(call, borrowed.args, 0);
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return [];
  const method = frameMemberName(callee);
  if (
    method === undefined ||
    !CALLING.has(method) ||
    sourceArrayFunction(callee) ||
    candidatesOf(callee.expression).values.every((value) => !isArrayLiteralExpression(value)) ||
    !mayInvoke(callee.expression, method, call)
  )
    return [];
  return nativeArgumentAt(call, call.arguments, 0);
}

/** An actually invoked native bind keeps its callback slot after the captured this argument. */
function boundCallback(call: CallExpression): readonly Expression[] | undefined {
  const bound = boundCallOf(call);
  if (bound === undefined || !framedNativeConstructor(bound.source, BORROWED)) return undefined;
  const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, Infinity);
  return prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
    ? []
    : nativeArgumentAt(call, [...prefix.values.slice(1), ...call.arguments], 0);
}

/** Only an inline literal, never a named holder's initializer, proves an uninvoked callback. */
function mayInvoke(receiver: Expression, method: string, call: CallExpression): boolean {
  const array = unwrapped(receiver);
  if (!isArrayLiteralExpression(array)) return true;
  const slots = literalArraySlots(array);
  if (slots === undefined) return true;
  const count = VISITS_HOLES.has(method) ? array.elements.length : presentCount(array, method);
  if (!REDUCTIONS.has(method)) return count >= (CALLING.get(method) ?? 1);
  const prefix = framedArgumentPrefix(call, call.arguments, 2);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return count > 0;
  return count >= (prefix.values.length > 1 ? 1 : 2);
}

/** Comparators receive present defined elements; other skipping methods receive present slots. */
function presentCount(array: Expression, method: string): number {
  const elements = literalArrayElements(array) ?? [];
  return elements.filter((element) => {
    if (element === undefined) return false;
    if (!COMPARISONS.has(method)) return true;
    const value = unwrapped(element);
    return !isVoidExpression(value) && globalPathOf(value)?.join('.') !== 'undefined';
  }).length;
}
