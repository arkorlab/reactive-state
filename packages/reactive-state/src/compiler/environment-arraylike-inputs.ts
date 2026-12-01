import {
  type Expression,
  isComputedPropertyName,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isStringLiteral,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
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
  const size = length === undefined ? undefined : constantValue(unwrapped(length));
  if (typeof size !== 'number' || !Number.isFinite(size)) return undefined;
  const limit = Math.max(0, Math.trunc(size));
  const found: Expression[] = [];
  for (const [key, value] of fields) {
    const index = Number(key);
    if (Number.isSafeInteger(index) && index >= 0 && index < limit && String(index) === key)
      found.push(value);
  }
  return found;
}
