import {
  type CallExpression,
  type Expression,
  isNumericLiteral,
  isPrefixUnaryExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { nativeTextMethodReceiver, unchangedNativeMethod } from './native-method-forwarding.ts';

const NUMBER_OWNERS = new Set([
  'Number',
  'Number.prototype.toExponential',
  'Number.prototype.toFixed',
  'Number.prototype.toPrecision',
  'Number.prototype.toString',
]);
const METHODS = new Set(['toExponential', 'toFixed', 'toPrecision', 'toString']);

/** A source-known native Number formatting call returns text whenever it completes. */
export function nativeNumberTextResult(call: CallExpression): boolean {
  const receiver = nativeTextMethodReceiver(call, 'Number.prototype', METHODS);
  if (receiver === undefined) return false;
  const value = framedQuietSource(receiver, undefined, call.end);
  return value !== undefined && writtenNumber(value) && unchangedNativeMethod(call, NUMBER_OWNERS);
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
