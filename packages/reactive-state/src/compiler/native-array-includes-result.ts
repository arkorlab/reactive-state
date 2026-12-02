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

const ARRAY = new Set(['Array', 'Array.prototype.includes']);
const REFLECT = new Set(['Reflect']);

/** A source-known native Array.includes call returns a Boolean whenever it completes. */
export function nativeArrayIncludesResult(call: CallExpression): boolean {
  const borrowed = borrowedTextCall(call);
  let receiver: Expression;
  if (borrowed?.path.join('.') === 'Array.prototype.includes') receiver = borrowed.receiver;
  else {
    const callee = unwrapped(call.expression);
    if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
    if (frameMemberName(callee) !== 'includes') return false;
    receiver = callee.expression;
    if (sourceArrayFunction(callee)) return false;
  }
  const source = framedQuietSource(receiver, undefined, call.end);
  return (
    source !== undefined &&
    isArrayLiteralExpression(source) &&
    framedQuietInputs([source], ARRAY) &&
    unchangedIncludes(call, borrowed !== undefined)
  );
}

/** Native forwarding retains the original Array method and Reflect.apply separately. */
function unchangedIncludes(call: CallExpression, borrowed: boolean): boolean {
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
