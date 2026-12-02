import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isNumericLiteral,
  isPrefixUnaryExpression,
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

const NUMBER_OWNERS = new Set([
  'Number',
  'Number.prototype.toExponential',
  'Number.prototype.toFixed',
  'Number.prototype.toPrecision',
  'Number.prototype.toString',
]);
const METHODS = new Set(['toExponential', 'toFixed', 'toPrecision', 'toString']);
const REFLECT = new Set(['Reflect']);

/** A source-known native Number formatting call returns text whenever it completes. */
export function nativeNumberTextResult(call: CallExpression): boolean {
  const frame = numberTextFrame(call);
  if (frame === undefined) return false;
  const number = framedQuietSource(frame.receiver, undefined, call.end);
  if (number === undefined || !writtenNumber(number)) return false;
  if (!unchangedMethod(call, frame.borrowed)) return false;
  return true;
}

/** Source-written receiver and native call frame retain the original argument nodes. */
function numberTextFrame(call: CallExpression):
  | {
      readonly name: string;
      readonly receiver: Expression;
      readonly given: readonly Expression[];
      readonly borrowed: boolean;
    }
  | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.slice(0, -1).join('.') === 'Number.prototype') {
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

/** Only these native Number methods always return text. */
function isTextMethod(name: string | undefined): name is string {
  return name !== undefined && METHODS.has(name);
}

/** Numeric literals and signed numeric literals require no application coercion. */
function writtenNumber(value: Expression): boolean {
  const source = unwrapped(value);
  if (isNumericLiteral(source)) return true;
  return (
    isPrefixUnaryExpression(source) &&
    (source.operator === SyntaxKind.MinusToken || source.operator === SyntaxKind.PlusToken) &&
    isNumericLiteral(unwrapped(source.operand))
  );
}

/** A reflected frame separately proves its original native target and Reflect owner. */
function unchangedMethod(call: CallExpression, borrowed: boolean): boolean {
  const callee = unwrapped(call.expression);
  if (!borrowed) return unchangedNativeBind(callee, call, NUMBER_OWNERS);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const target = call.arguments[0];
    return (
      target !== undefined &&
      unchangedNativeBind(target, call, NUMBER_OWNERS) &&
      unchangedNativeBind(callee, call, REFLECT)
    );
  }
  return (
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    unchangedNativeBind(callee.expression, call, NUMBER_OWNERS)
  );
}
