import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isNewExpression,
  isRegularExpressionLiteral,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';

const REGEXP = new Set(['RegExp', 'RegExp.prototype.test']);
const REGEXP_EXEC = new Set(['RegExp', 'RegExp.prototype.exec']);
const REFLECT = new Set(['Reflect']);

/** A source-known native RegExp.test call returns a Boolean when it completes. */
export function nativeRegExpTestResult(call: CallExpression): boolean {
  return nativeRegExpResult(call, 'test', REGEXP);
}

/** A source-known native RegExp.exec call can return a native match Array. */
export function nativeRegExpExecResult(call: CallExpression): boolean {
  return nativeRegExpResult(call, 'exec', REGEXP_EXEC);
}

/** Native RegExp results keep their original receiver and selected callable proof. */
function nativeRegExpResult(
  call: CallExpression,
  method: string,
  owners: ReadonlySet<string>,
): boolean {
  const frame = regexpResultFrame(call, method);
  if (frame === undefined) return false;
  const source = framedQuietSource(frame.receiver, undefined, call.end);
  if (source === undefined) return false;
  if (
    !isRegularExpressionLiteral(source) &&
    (!isNewExpression(source) ||
      !framedNativeConstructor(source.expression, owners) ||
      !framedQuietInputs(source.arguments ?? [], owners))
  )
    return false;
  return unchangedMethod(call, frame.borrowed, owners);
}

/** Source-written receiver and native call frame retain the original argument nodes. */
function regexpResultFrame(
  call: CallExpression,
  method: string,
):
  | {
      readonly name: string;
      readonly receiver: Expression;
      readonly given: readonly Expression[];
      readonly borrowed: boolean;
    }
  | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.slice(0, -1).join('.') === 'RegExp.prototype') {
    const name = borrowed.path.at(-1);
    const given =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
    return given !== undefined && name === method
      ? { name, receiver: borrowed.receiver, given, borrowed: true }
      : undefined;
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const name = frameMemberName(callee);
  return name === method
    ? { name, receiver: callee.expression, given: call.arguments, borrowed: false }
    : undefined;
}

/** A reflected frame separately proves its original native target and Reflect owner. */
function unchangedMethod(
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
