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

const ARRAY = new Set(['Array', 'Array.prototype.push', 'Array.prototype.unshift']);
const REFLECT = new Set(['Reflect']);

/** A source-known native array insertion method returns a Number whenever it completes. */
export function nativeArrayMutationNumberResult(call: CallExpression): boolean {
  const borrowed = borrowedTextCall(call);
  let receiver: Expression;
  if (borrowed === undefined) {
    const callee = unwrapped(call.expression);
    if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
    const name = frameMemberName(callee);
    if (name !== 'push' && name !== 'unshift') return false;
    receiver = callee.expression;
    if (sourceArrayFunction(callee)) return false;
  } else {
    const path = borrowed.path.join('.');
    if (path !== 'Array.prototype.push' && path !== 'Array.prototype.unshift') return false;
    receiver = borrowed.receiver;
  }
  const source = framedQuietSource(receiver, undefined, call.end);
  return (
    source !== undefined &&
    isArrayLiteralExpression(source) &&
    framedQuietInputs([source], ARRAY) &&
    unchangedMutationMethod(call, borrowed !== undefined)
  );
}

/** Native forwarding retains the original Array method and Reflect.apply separately. */
function unchangedMutationMethod(call: CallExpression, borrowed: boolean): boolean {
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
