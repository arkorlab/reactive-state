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
import { framedAppliedArguments } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';

const STRING_OWNERS = new Set([
  'String',
  'String.prototype.endsWith',
  'String.prototype.includes',
  'String.prototype.startsWith',
]);
const REFLECT = new Set(['Reflect']);

/** A source-known native string search call returns a Boolean when it completes. */
export function nativeStringBooleanResult(call: CallExpression): boolean {
  const frame = stringBooleanFrame(call);
  if (frame === undefined) return false;
  const text = framedQuietSource(frame.receiver, undefined, call.end);
  if (text === undefined || (!isStringLiteral(text) && !isNoSubstitutionTemplateLiteral(text)))
    return false;
  if (!unchangedMethod(call, frame.borrowed)) return false;
  return true;
}

/** Source-written receiver and native call frame retain the original argument nodes. */
function stringBooleanFrame(call: CallExpression):
  | {
      readonly name: string;
      readonly receiver: Expression;
      readonly given: readonly Expression[];
      readonly borrowed: boolean;
    }
  | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.slice(0, -1).join('.') === 'String.prototype') {
    const name = borrowed.path.at(-1);
    const given =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
    return given !== undefined && isBooleanMethod(name)
      ? { name, receiver: borrowed.receiver, given, borrowed: true }
      : undefined;
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const name = frameMemberName(callee);
  return isBooleanMethod(name)
    ? { name, receiver: callee.expression, given: call.arguments, borrowed: false }
    : undefined;
}

/** Only these native String methods always return a Boolean. */
function isBooleanMethod(name: string | undefined): name is string {
  return name === 'startsWith' || name === 'endsWith' || name === 'includes';
}

/** A reflected frame separately proves its original native target and Reflect owner. */
function unchangedMethod(call: CallExpression, borrowed: boolean): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, STRING_OWNERS);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, STRING_OWNERS) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, STRING_OWNERS)
  );
}
