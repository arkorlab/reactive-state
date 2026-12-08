import {
  type Expression,
  isArrowFunction,
  isCallExpression,
  isClassExpression,
  isElementAccessExpression,
  isFunctionExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import {
  nativeClassLengthQuiet,
  nativeSourceFunctionLength,
} from './native-source-function-prototype.ts';

const FUNCTION = new Set(['Function']);
const NATIVE_ROOTS = new Map([
  ['Math.max', 'Math'],
  ['Object', 'Object'],
]);

/** These native or bound source functions have numeric lengths at their original read. */
export function nativeExtraFunctionLength(receiver: Expression, point: Expression): boolean {
  const value = framedQuietSource(receiver, undefined, point.end);
  if (value === undefined) return false;
  return nativeCallable(value, point) || boundSourceFunction(value);
}

/** The named global constructors and methods are known native callable values. */
function nativeCallable(value: Expression, point: Expression): boolean {
  const path = globalPathOf(unwrapped(value))?.join('.');
  const root = path === undefined ? undefined : NATIVE_ROOTS.get(path);
  return root !== undefined && unchangedNativeBind(value, point, new Set(['Function', root]));
}

/** A quiet source callable with unchanged native bind gives a fresh bound function. */
function boundSourceFunction(expression: Expression): boolean {
  const call = unwrapped(expression);
  if (!isCallExpression(call)) return false;
  const method = unwrapped(call.expression);
  if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) return false;
  if (frameMemberName(method) !== 'bind' || !framedQuietInputs(call.arguments, FUNCTION))
    return false;
  const receiver = framedQuietSource(method.expression, undefined, call.end);
  if (receiver === undefined || !unchangedNativeBind(method.expression, call, FUNCTION))
    return false;
  return (
    isArrowFunction(receiver) ||
    isFunctionExpression(receiver) ||
    (isClassExpression(receiver) && nativeClassLengthQuiet(receiver)) ||
    nativeSourceFunctionLength(method.expression, call)
  );
}
