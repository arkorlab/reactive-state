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

interface WrittenArrayLike {
  readonly fields: ReadonlyMap<string, Expression>;
  readonly length: number;
}

/** Plain object literals with a known length and own data fields keep their written shape. */
export function writtenArrayLike(value: ObjectLiteralExpression): WrittenArrayLike | undefined {
  const fields = arrayLikeFields(value);
  const length = fields?.get('length');
  if (fields === undefined || length === undefined) return undefined;
  const size = arrayLikeLength(length);
  return size === undefined ? undefined : { fields, length: size };
}

/** A source-known ordinary array-like literal keeps its original present numeric values. */
export function environmentArrayLikeInputs(
  receiver: Expression,
): readonly Expression[] | undefined {
  const source = framedQuietSource(receiver);
  if (source === undefined || !isObjectLiteralExpression(unwrapped(source))) return undefined;
  const literal = unwrapped(source);
  if (!isObjectLiteralExpression(literal)) return undefined;
  const arrayLike = writtenArrayLike(literal);
  if (arrayLike === undefined) return undefined;
  return presentArrayLikeEntries(arrayLike)
    .toSorted(([left], [right]) => left - right)
    .map(([, value]) => value);
}

/** Enumerate written in-range positions without allocating one entry per possible index. */
export function presentArrayLikeEntries(
  { fields, length }: WrittenArrayLike,
  start = 0,
): readonly (readonly [number, Expression])[] {
  const found: [number, Expression][] = [];
  for (const [key, value] of fields) {
    const index = Number(key);
    if (Number.isSafeInteger(index) && index >= start && index < length && String(index) === key)
      found.push([index, value]);
  }
  return found;
}
