import {
  type CallExpression,
  type Expression,
  type Identifier,
  isBigIntLiteral,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { unchangedNativeBind } from './framed-native-bind.ts';
import { framedQuietInputs, framedQuietSource } from './framed-native-evaluation.ts';
import { framedNativeConstructor } from './framed-sources.ts';
import { unchangedNativeMethod } from './native-method-forwarding.ts';

const BIGINT_TO_STRING = 'BigInt.prototype.toString';
const BIGINT = new Set(['BigInt', BIGINT_TO_STRING]);
const SYMBOL = new Set(['Symbol', 'Symbol.for', 'Symbol.prototype.toString']);
const SYMBOL_FACTORIES = new Set(['Symbol', 'Symbol.for']);

type Kind = 'BigInt' | 'Symbol';

interface TextFrame {
  readonly receiver: Expression;
  readonly required?: Kind;
  readonly borrowed: boolean;
}

/** Literal BigInt and source-known native Symbol toString calls answer String when successful. */
export function nativePrimitiveTextResult(call: CallExpression): boolean {
  const frame = primitiveTextFrame(call);
  if (frame === undefined) return false;
  const source = framedQuietSource(frame.receiver, undefined, call.end);
  if (source === undefined) return false;
  const kind = primitiveKind(source, frame.borrowed ? symbolMethodRoot(call) : undefined);
  if (kind === undefined || (frame.required !== undefined && kind !== frame.required)) return false;
  return unchangedNativeMethod(call, kind === 'BigInt' ? BIGINT : SYMBOL);
}

/** A direct member or a fixed native borrowing retains its original receiver. */
function primitiveTextFrame(call: CallExpression): TextFrame | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed === undefined) {
    const target = unwrapped(call.expression);
    if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return undefined;
    return frameMemberName(target) === 'toString'
      ? { receiver: target.expression, borrowed: false }
      : undefined;
  }
  const path = borrowed.path.join('.');
  if (path !== BIGINT_TO_STRING && path !== 'Symbol.prototype.toString') return undefined;
  return {
    receiver: borrowed.receiver,
    required: path === BIGINT_TO_STRING ? 'BigInt' : 'Symbol',
    borrowed: true,
  };
}

/** Values are original literal nodes or a quiet, unchanged native Symbol factory call. */
function primitiveKind(
  expression: Expression,
  methodRoot: Identifier | undefined,
): Kind | undefined {
  const value = unwrapped(expression);
  if (isBigIntLiteral(value)) return 'BigInt';
  if (
    isPrefixUnaryExpression(value) &&
    value.operator === SyntaxKind.MinusToken &&
    isBigIntLiteral(unwrapped(value.operand))
  )
    return 'BigInt';
  if (
    isCallExpression(value) &&
    framedNativeConstructor(value.expression, SYMBOL_FACTORIES) &&
    framedQuietInputs(value.arguments, SYMBOL) &&
    unchangedNativeBind(value.expression, value, SYMBOL, (name) => name === methodRoot)
  )
    return 'Symbol';
  return undefined;
}

/** The earlier native method target is an intentional read, not a factory exposure. */
function symbolMethodRoot(call: CallExpression): Identifier | undefined {
  let target = unwrapped(call.expression);
  if (globalPathOf(target)?.join('.') === 'Reflect.apply') {
    const selected = call.arguments[0];
    if (selected === undefined) return undefined;
    target = unwrapped(selected);
  }
  while (isPropertyAccessExpression(target) || isElementAccessExpression(target))
    target = unwrapped(target.expression);
  return isIdentifier(target) && globalPathOf(target)?.join('.') === 'Symbol' ? target : undefined;
}
