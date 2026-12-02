import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';

const ARRAY = new Set(['Array', 'Array.prototype.every', 'Array.prototype.some']);
const REFLECT = new Set(['Reflect']);

/** A source-known native array predicate returns a Boolean whenever it completes. */
export function nativeArrayPredicateResult(call: CallExpression): boolean {
  const borrowed = borrowedTextCall(call);
  let receiver: Expression;
  if (borrowed === undefined) {
    const callee = unwrapped(call.expression);
    if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
    const name = frameMemberName(callee);
    if (name !== 'some' && name !== 'every') return false;
    receiver = callee.expression;
    if (sourceArrayFunction(callee)) return false;
  } else {
    const path = borrowed.path.join('.');
    if (path !== 'Array.prototype.some' && path !== 'Array.prototype.every') return false;
    receiver = borrowed.receiver;
  }
  const source = framedQuietSource(receiver, undefined, call.end);
  return (
    source !== undefined &&
    isArrayLiteralExpression(source) &&
    framedQuietInputs([source], ARRAY) &&
    unchangedPredicateMethod(call, borrowed !== undefined)
  );
}

/** Native forwarding retains the original Array method and Reflect.apply separately. */
function unchangedPredicateMethod(call: CallExpression, borrowed: boolean): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, ARRAY);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, ARRAY) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, ARRAY)
  );
}
