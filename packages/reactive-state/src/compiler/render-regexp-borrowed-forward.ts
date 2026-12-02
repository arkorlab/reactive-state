import {
  type CallExpression,
  type Expression,
  isArrowFunction,
  isFunctionExpression,
} from 'typescript/ast';

import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { borrowedContinuation } from './multipart-promise-forward.ts';
import { regexpPromiseReceiver } from './render-regexp-promise-receiver.ts';

const FINALLY: ReadonlySet<string> = new Set(['Promise.prototype.finally']);
const LIMIT = { binds: 2048 } as const;

/** A borrowed native continuation can forward its receiver's original fulfillment. */
export function borrowedFulfillment(call: CallExpression): Expression | null | undefined {
  const continuation = borrowedContinuation(call);
  if (continuation !== undefined && regexpPromiseReceiver(continuation.receiver)) {
    const first = continuation.handlers[0];
    if (first === undefined || continuation.method === 'catch' || possibleNonCallable(first))
      return continuation.receiver;
  }
  const receiver = borrowedFinallyReceiver(call);
  if (receiver === null) return null;
  return receiver !== undefined && regexpPromiseReceiver(receiver) ? receiver : undefined;
}

/** An opaque handler may be noncallable; directly written functions are definitely callable. */
function possibleNonCallable(expression: Expression): boolean {
  const value = unwrapped(expression);
  return !isArrowFunction(value) && !isFunctionExpression(value);
}

/** call/apply/Reflect.apply and a finite bound chain retain the first native finally receiver. */
function borrowedFinallyReceiver(call: CallExpression): Expression | null | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.join('.') === 'Promise.prototype.finally') return borrowed.receiver;
  let current = call.expression;
  const seen = new Set<Expression>();
  while (seen.size < LIMIT.binds) {
    const bound = boundCallOf({ expression: current });
    if (bound === undefined) return undefined;
    if (seen.has(bound.binding)) return null;
    seen.add(bound.binding);
    if (framedNativeConstructor(bound.source, FINALLY)) {
      const prefix = framedArgumentPrefix(bound.binding, bound.binding.arguments, 1);
      if (prefix.unknown || prefix.alternatives !== undefined) return null;
      return prefix.values[0];
    }
    current = bound.source;
  }
  return null;
}
