import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const ABORT = new Set(['AbortSignal.abort']);
const OWNERS = new Set(['AbortSignal', 'AbortSignal.abort']);
const REFLECT = new Set(['Reflect']);

/** A selected static native abort reason keeps the original argument and remaining keys. */
export function staticAbortReason(
  expression: Expression,
  keys: readonly string[],
): { readonly value: Expression; readonly keys: readonly string[] } | undefined {
  let target = unwrapped(expression);
  let remaining = keys;
  if (isPropertyAccessExpression(target) || isElementAccessExpression(target)) {
    if (frameMemberName(target) !== 'reason') return undefined;
    target = unwrapped(target.expression);
  } else {
    if (keys[0] !== 'reason') return undefined;
    remaining = keys.slice(1);
  }
  if (!isCallExpression(target)) return undefined;
  const args = nativePrefixArguments(target, ABORT, 1);
  if (args === undefined || !unchangedStaticAbort(target)) return undefined;
  const reason = args[0];
  return reason === undefined ? undefined : { value: reason, keys: remaining };
}

/** A reflected frame separately proves its original native target and Reflect owner. */
function unchangedStaticAbort(call: Parameters<typeof nativePrefixArguments>[0]): boolean {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') !== 'Reflect.apply')
    return unchangedNativeBind(callee, call, OWNERS);
  const target = call.arguments[0];
  return (
    target !== undefined &&
    unchangedNativeBind(target, call, OWNERS) &&
    unchangedNativeBind(callee, call, REFLECT)
  );
}
