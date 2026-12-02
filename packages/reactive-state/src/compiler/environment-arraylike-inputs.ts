import {
  type Expression,
  isComputedPropertyName,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isStringLiteral,
  isVoidExpression,
  type ObjectLiteralExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { constantArrayInitializer } from './framed-array-index.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { constantValue } from './numbers.ts';

/** Plain written data fields preserve their keys without a custom iterator or getter. */
function arrayLikeFields(
  literal: ObjectLiteralExpression,
): ReadonlyMap<string, Expression> | undefined {
  const fields = new Map<string, Expression>();
  for (const property of literal.properties) {
    if (!isPropertyAssignment(property) || isComputedPropertyName(property.name)) return undefined;
    const name = property.name;
    if (
      !isIdentifier(name) &&
      !isStringLiteral(name) &&
      !isNumericLiteral(name) &&
      !isNoSubstitutionTemplateLiteral(name)
    )
      return undefined;
    if (name.text === '__proto__') return undefined;
    fields.set(name.text, property.initializer);
  }
  return fields;
}

/** ToLength for written primitive lengths, with opaque conversions left unread. */
function arrayLikeLength(length: Expression): number | undefined {
  const source = framedQuietSource(length);
  if (source?.kind === SyntaxKind.TrueKeyword) return 1;
  if (
    source !== undefined &&
    (source.kind === SyntaxKind.FalseKeyword ||
      source.kind === SyntaxKind.NullKeyword ||
      isVoidExpression(source) ||
      globalPathOf(source)?.join('.') === 'undefined')
  )
    return 0;
  const size = constantValue(length, constantArrayInitializer);
  if (size === undefined) return undefined;
  const integer = Math.trunc(Number(size));
  return Math.min(Math.max(0, integer || 0), Number.MAX_SAFE_INTEGER);
}

/** A source-known ordinary array-like literal keeps its original present numeric values. */
export function environmentArrayLikeInputs(
  receiver: Expression,
): readonly Expression[] | undefined {
  const source = framedQuietSource(receiver);
  if (source === undefined || !isObjectLiteralExpression(unwrapped(source))) return undefined;
  const literal = unwrapped(source);
  if (!isObjectLiteralExpression(literal)) return undefined;
  const fields = arrayLikeFields(literal);
  if (fields === undefined) return undefined;
  const length = fields.get('length');
  const limit = length === undefined ? undefined : arrayLikeLength(length);
  if (limit === undefined) return undefined;
  const found: [number, Expression][] = [];
  for (const [key, value] of fields) {
    const index = Number(key);
    if (Number.isSafeInteger(index) && index >= 0 && index < limit && String(index) === key)
      found.push([index, value]);
  }
  return found.toSorted(([left], [right]) => left - right).map(([, value]) => value);
}
