import { isArrayLiteralExpression, isSpreadElement, type Node } from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import type { Callees, Invocation, Written } from './write-handed-formals.ts';
import { argumentWrites, CALLBACKS } from './write-handed-natives.ts';

/**
 * A method of the language's that calls the function it is given with what it holds, borrowed by
 * `call`, `apply` or `Reflect.apply` — `target.forEach.call(target, run)` — and handed what it holds as
 * its receiver, for `write-handed-climb.ts`.
 */

/**
 * Whether `invocation`, which borrows a method of the language's — a callback's, `forEach`, `map`,
 * `some` — off a value, and runs it on a receiver, hands it a function that may write what it
 * calls it with, which is what the receiver holds: one the compile reads that writes a formal, one
 * it does not read, or a list it cannot read the function of (a spread, a list that is not written
 * out).
 */
export function borrowedCallbackWrites(
  invocation: Invocation,
  callees: Callees,
  written: (fn: Node) => Written,
): boolean {
  const { callee, resolved, actuals } = invocation;
  if (callee === undefined || resolved.unread || resolved.functions.length > 0) return false;
  if (!CALLBACKS.has(frameMemberName(unwrapped(callee)) ?? '')) return false;
  if (actuals.some((each) => isSpreadElement(each.node))) return true;
  const [first] = actuals;
  if (first === undefined) return false;
  // A list `apply` hands is spread over the formals: the function is its first element.
  if (!first.spread) return argumentWrites(first.value, true, callees, written);
  const list = unwrapped(first.value);
  if (!isArrayLiteralExpression(list)) return true;
  const [given] = list.elements;
  if (given === undefined) return false;
  return isSpreadElement(given) || argumentWrites(given, true, callees, written);
}
