import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isStringLiteral,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { nativeRegExpInstance } from './native-regexp-string-getter.ts';

const STRING = new Set(['String', 'String.prototype.match']);
const REFLECT = new Set(['Reflect']);
const REGEXP_HOOKS = new Set([
  'RegExp',
  'RegExp.prototype',
  'RegExp.prototype.exec',
  'Symbol.match',
]);

/** Native String.match with an unchanged native pattern can return an Array match result. */
export function nativeStringMatchArray(call: CallExpression): boolean {
  const frame = matchFrame(call);
  if (frame === undefined || !literalString(frame.receiver, call)) return false;
  const prefix = framedArgumentPrefix(call, frame.given, Infinity);
  if (prefix.unknown || prefix.alternatives !== undefined) return false;
  const pattern = prefix.values[0];
  if (
    pattern === undefined ||
    !nativeRegExpInstance(pattern, call) ||
    !unchangedNativeBind(pattern, call, REGEXP_HOOKS, { members: true })
  )
    return false;
  if (!prefix.values.slice(1).every(framedQuietPrimitive)) return false;
  return unchangedMethod(call, frame.borrowed);
}

/** Original direct and fixed borrowed match frames keep their receiver and argument nodes. */
function matchFrame(call: CallExpression):
  | {
      readonly receiver: Expression;
      readonly given: readonly Expression[];
      readonly borrowed: boolean;
    }
  | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.join('.') === 'String.prototype.match') {
    const given =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
    return given === undefined ? undefined : { receiver: borrowed.receiver, given, borrowed: true };
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  return frameMemberName(callee) === 'match'
    ? { receiver: callee.expression, given: call.arguments, borrowed: false }
    : undefined;
}

/** A quiet literal string and its whole constant aliases retain native method lookup. */
function literalString(receiver: Expression, call: CallExpression): boolean {
  const source = framedQuietSource(receiver, undefined, call.end);
  return (
    source !== undefined && (isStringLiteral(source) || isNoSubstitutionTemplateLiteral(source))
  );
}

/** Borrowing proves the original native match callable and Reflect.apply identity separately. */
function unchangedMethod(call: CallExpression, borrowed: boolean): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, STRING);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, STRING) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, STRING)
  );
}
