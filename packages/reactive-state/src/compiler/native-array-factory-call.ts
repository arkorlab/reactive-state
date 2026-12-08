import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietPrimitive, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { nativeJsonParsedArray } from './native-json-parsed-array.ts';
import { nativeRegExpExecResult } from './native-regexp-test-result.ts';
import { nativeStringMatchArray } from './native-string-match-array.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

const OBJECT_ARRAYS = new Set([
  'Object.entries',
  'Object.getOwnPropertyNames',
  'Object.getOwnPropertySymbols',
  'Object.keys',
  'Object.values',
  'Reflect.ownKeys',
]);
const OBJECT_OWNERS = new Set(['Object', 'Reflect']);
const ARRAY_CONSTRUCTOR = new Set(['Array']);
const ARRAY_OWNERS = new Set(['Array', 'Reflect']);
const GENERIC_ARRAYS = new Set(['Array.from', 'Array.of']);
const STRING_OWNERS = new Set(['String', 'String.prototype.split']);
const REFLECT_OWNER = new Set(['Reflect']);

/** Proven native factories retain their original Array prototype when the call completes. */
export function nativeArrayFactoryCall(expression: Expression): boolean {
  const call = unwrapped(expression);
  if (!isCallExpression(call)) return false;
  if (
    nativeStringSplitArray(call) ||
    nativeJsonParsedArray(call) ||
    nativeRegExpExecResult(call) ||
    nativeStringMatchArray(call)
  )
    return true;
  if (
    nativePrefixArguments(call, OBJECT_ARRAYS, 0) !== undefined &&
    unchangedNativeBind(call.expression, call, OBJECT_OWNERS)
  )
    return true;
  if (
    nativePrefixArguments(call, ARRAY_CONSTRUCTOR, 0) !== undefined &&
    unchangedNativeBind(call.expression, call, ARRAY_OWNERS)
  )
    return true;
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  return (
    framedNativeConstructor(callee.expression, ARRAY_CONSTRUCTOR) &&
    nativePrefixArguments(call, GENERIC_ARRAYS, 0) !== undefined &&
    unchangedNativeBind(call.expression, call, ARRAY_OWNERS)
  );
}

/** Native string split returns an array when the separator cannot supply Symbol.split. */
function nativeStringSplitArray(call: CallExpression): boolean {
  const borrowed = borrowedTextCall(call);
  let receiver: Expression | undefined;
  let given: readonly Expression[] | undefined;
  if (borrowed?.path.join('.') === 'String.prototype.split') {
    receiver = borrowed.receiver;
    given =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
  } else {
    const callee = unwrapped(call.expression);
    if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
    if (frameMemberName(callee) !== 'split') return false;
    receiver = callee.expression;
    given = call.arguments;
  }
  if (given === undefined || !literalString(receiver, call)) return false;
  if (!unchangedSplitMethod(call, borrowed !== undefined)) return false;
  const prefix = framedArgumentPrefix(call, given, Infinity);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return false;
  const separator = prefix.values[0];
  if (
    separator !== undefined &&
    !literalString(separator, call) &&
    globalPathOf(separator)?.join('.') !== 'undefined'
  )
    return false;
  return prefix.values.slice(1).every((argument) => framedQuietPrimitive(argument));
}

/** Native borrowing retains the original split callable and Reflect.apply identity. */
function unchangedSplitMethod(call: CallExpression, borrowed: boolean): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, STRING_OWNERS);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, STRING_OWNERS) &&
      unchangedNativeBind(callee, call, REFLECT_OWNER)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, STRING_OWNERS)
  );
}

/** String primitives and their unexposed constant aliases cannot provide custom split hooks. */
function literalString(value: Expression, call: CallExpression): boolean {
  const source = framedQuietSource(value, undefined, call.end);
  return (
    source !== undefined && (isStringLiteral(source) || isNoSubstitutionTemplateLiteral(source))
  );
}
