import {
  type Expression,
  type ObjectLiteralExpression,
  isIdentifier,
  isArrayLiteralExpression,
  isComputedPropertyName,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
} from 'typescript/ast';

import { accessorTargetMayThrow } from './array-accessor-control.ts';
import { unwrapped } from './bounded.ts';
import { framedQuietData, framedQuietPrimitive } from './framed-native-evaluation.ts';

/** An async method can reject before it returns a value, while evaluating an argument or a field. */
export function promiseReturnMayThrow(input: readonly Expression[]): boolean {
  const pending = [...input];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const value = unwrapped(next);
    if (framedQuietData(value)) continue;
    if (isArrayLiteralExpression(value)) pending.push(...value.elements);
    else if (isObjectLiteralExpression(value)) {
      if (propertyEvaluationMayThrow(value, pending)) return true;
    } else if (isSpreadElement(value) || accessorTargetMayThrow(value)) return true;
  }
  return false;
}

function propertyEvaluationMayThrow(
  record: ObjectLiteralExpression,
  pending: Expression[],
): boolean {
  for (const member of record.properties) {
    if (isSpreadAssignment(member)) {
      if (!framedQuietData(member.expression)) return true;
      continue;
    }
    if (isComputedPropertyName(member.name) && !framedQuietPrimitive(member.name.expression))
      return true;
    if (isPropertyAssignment(member)) pending.push(member.initializer);
    if (isShorthandPropertyAssignment(member) && isIdentifier(member.name))
      pending.push(member.name);
  }
  return false;
}
