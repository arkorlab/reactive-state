import {
  type CallExpression,
  type Expression,
  isElementAccessExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isStringLiteral,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { borrowedTextCall } from './framed-array-borrowing.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedAppliedArguments, framedArgumentPrefix } from './framed-keys.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { nativeBoundStringIndexResult, STRING_INDEX_OWNERS } from './native-bound-string-index.ts';
import { unchangedNativeMethod } from './native-method-forwarding.ts';

const STRING_OWNERS = new Set([
  'String',
  'String.prototype.charCodeAt',
  'String.prototype.codePointAt',
]);
const METHODS = new Set(['charCodeAt', 'codePointAt', 'indexOf', 'lastIndexOf']);

/** Source-known native string code-unit, code-point and index calls can return a Number. */
export function nativeStringNumberResult(call: CallExpression): boolean {
  if (nativeBoundStringIndexResult(call)) return true;
  const frame = stringNumberFrame(call);
  if (frame === undefined) return false;
  const text = framedQuietSource(frame.receiver, undefined, call.end);
  if (text === undefined || (!isStringLiteral(text) && !isNoSubstitutionTemplateLiteral(text)))
    return false;
  const owners =
    frame.name === 'indexOf' || frame.name === 'lastIndexOf' ? STRING_INDEX_OWNERS : STRING_OWNERS;
  if (!unchangedNativeMethod(call, owners)) return false;
  if (frame.name !== 'codePointAt') return true;
  const prefix = framedArgumentPrefix(call, frame.given, 1);
  if (prefix.unknown || (prefix.alternatives?.length ?? 0) > 0) return false;
  const index = literalIndex(prefix.values[0]);
  return index !== undefined && index >= 0 && index < text.text.length;
}

/** Source-written receiver and native call frame retain the original argument nodes. */
function stringNumberFrame(call: CallExpression):
  | {
      readonly name: string;
      readonly receiver: Expression;
      readonly given: readonly Expression[];
    }
  | undefined {
  const borrowed = borrowedTextCall(call);
  if (borrowed?.path.slice(0, -1).join('.') === 'String.prototype') {
    const name = borrowed.path.at(-1);
    const given =
      borrowed.applied === undefined
        ? borrowed.given
        : framedAppliedArguments(call, borrowed.applied);
    return given !== undefined && name !== undefined && METHODS.has(name)
      ? { name, receiver: borrowed.receiver, given }
      : undefined;
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const name = frameMemberName(callee);
  return name !== undefined && METHODS.has(name)
    ? { name, receiver: callee.expression, given: call.arguments }
    : undefined;
}

/** Closed numeric positions rule out a code point beyond the written string. */
function literalIndex(value: Expression | undefined): number | undefined {
  if (value === undefined || globalPathOf(value)?.join('.') === 'undefined') return 0;
  const source = unwrapped(value);
  if (isNumericLiteral(source)) return Math.trunc(Number(source.text));
  if (
    !isPrefixUnaryExpression(source) ||
    (source.operator !== SyntaxKind.MinusToken && source.operator !== SyntaxKind.PlusToken)
  )
    return undefined;
  const operand = unwrapped(source.operand);
  if (!isNumericLiteral(operand)) return undefined;
  const number = Number(operand.text);
  return Math.trunc(source.operator === SyntaxKind.MinusToken ? -number : number);
}
