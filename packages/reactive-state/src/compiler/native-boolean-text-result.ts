import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isPropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments } from './framed-keys.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';

const BOOLEAN_OWNERS = new Set(['Boolean', 'Boolean.prototype.toString']);
const REFLECT = new Set(['Reflect']);

/** A source-known native Boolean toString call returns text whenever it completes. */
export function nativeBooleanTextResult(call: CallExpression): boolean {
  const frame = booleanTextFrame(call);
  if (frame === undefined) return false;
  const value = framedQuietSource(frame.receiver, undefined, call.end);
  if (value === undefined || !writtenBoolean(value)) return false;
  if (!unchangedMethod(call, frame.borrowed)) return false;
  return true;
}

/** Source-written receiver and native call frame retain the original argument nodes. */
function booleanTextFrame(call: CallExpression):
  | {
      readonly name: string;
      readonly receiver: Expression;
      readonly given: readonly Expression[];
      readonly borrowed: boolean;
    }
  | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.slice(0, -1).join('.') === 'Boolean.prototype') {
    const name = borrowed.path.at(-1);
    const given =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
    return given !== undefined && isTextMethod(name)
      ? { name, receiver: borrowed.receiver, given, borrowed: true }
      : undefined;
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const name = frameMemberName(callee);
  return isTextMethod(name)
    ? { name, receiver: callee.expression, given: call.arguments, borrowed: false }
    : undefined;
}

/** Only the native Boolean toString method establishes this result. */
function isTextMethod(name: string | undefined): name is string {
  return name === 'toString';
}

/** Boolean literals require no application coercion. */
function writtenBoolean(value: Expression): boolean {
  const source = unwrapped(value);
  return source.kind === SyntaxKind.TrueKeyword || source.kind === SyntaxKind.FalseKeyword;
}

/** A reflected frame separately proves its original native target and Reflect owner. */
function unchangedMethod(call: CallExpression, borrowed: boolean): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, BOOLEAN_OWNERS);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, BOOLEAN_OWNERS) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, BOOLEAN_OWNERS)
  );
}
