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

const ARRAY = new Set(['Array', 'Array.prototype.indexOf', 'Array.prototype.lastIndexOf']);
const CALLBACK_ARRAY = new Set([
  'Array',
  'Array.prototype.findIndex',
  'Array.prototype.findLastIndex',
]);
const CALLBACK_METHODS = new Set(['findIndex', 'findLastIndex']);
const CALLBACK_PATHS = new Set(['Array.prototype.findIndex', 'Array.prototype.findLastIndex']);
const REFLECT = new Set(['Reflect']);

/** A source-known native array index search returns a Number whenever it completes. */
export function nativeArrayIndexResult(call: CallExpression): boolean {
  const borrowed = borrowedTextCall(call);
  let receiver: Expression;
  let callback: boolean;
  if (borrowed === undefined) {
    const callee = unwrapped(call.expression);
    if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
    const name = frameMemberName(callee);
    if (!indexMethodName(name)) return false;
    callback = CALLBACK_METHODS.has(name);
    receiver = callee.expression;
    if (sourceArrayFunction(callee)) return false;
  } else {
    const path = borrowed.path.join('.');
    if (!indexMethodPath(path)) return false;
    callback = CALLBACK_PATHS.has(path);
    receiver = borrowed.receiver;
  }
  const owners = callback ? CALLBACK_ARRAY : ARRAY;
  const source = framedQuietSource(receiver, undefined, call.end);
  return (
    source !== undefined &&
    isArrayLiteralExpression(source) &&
    framedQuietInputs([source], owners) &&
    unchangedIndexMethod(call, borrowed !== undefined, owners)
  );
}

/** Only native array search method names select this Number result proof. */
function indexMethodName(name: string | undefined): name is string {
  return (
    name !== undefined &&
    (name === 'indexOf' || name === 'lastIndexOf' || CALLBACK_METHODS.has(name))
  );
}

/** Borrowed calls retain the corresponding exact native method paths. */
function indexMethodPath(path: string): boolean {
  return (
    path === 'Array.prototype.indexOf' ||
    path === 'Array.prototype.lastIndexOf' ||
    CALLBACK_PATHS.has(path)
  );
}

/** Native forwarding retains the original Array method and Reflect.apply separately. */
function unchangedIndexMethod(
  call: CallExpression,
  borrowed: boolean,
  owners: ReadonlySet<string>,
): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, owners);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, owners) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, owners)
  );
}
