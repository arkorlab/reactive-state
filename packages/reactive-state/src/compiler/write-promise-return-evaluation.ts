import {
  type Expression,
  isCallExpression,
  isNewExpression,
  isPropertyAccessExpression,
  isElementAccessExpression,
  type ObjectLiteralExpression,
  type ObjectLiteralElementLike,
  type SpreadAssignment,
  isBinaryExpression,
  isConditionalExpression,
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
import { keyOf } from './class-member-entries.ts';
import { framedQuietData, framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import { nonCallableWritten } from './throw-collections.ts';
import { getterReturnBranches } from './write-getter-return-branches.ts';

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

/** Synchronous evaluation of every receiver in a returned chain precedes native Promise reactions. */
export function factoryArgumentsMayThrow(value: Expression): boolean {
  let receiver = unwrapped(value);
  while (isCallExpression(receiver) || isNewExpression(receiver)) {
    if (receiver.arguments !== undefined && promiseReturnMayThrow(receiver.arguments)) return true;
    const method = unwrapped(receiver.expression);
    if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) break;
    if (isElementAccessExpression(method) && promiseReturnMayThrow([method.argumentExpression]))
      return true;
    receiver = unwrapped(method.expression);
  }
  return false;
}

/** A written callable then can settle its enclosing await with either channel. */
export function writtenThenable(value: Expression): boolean {
  const at = constantOrigin(value) ?? unwrapped(value);
  if (isObjectLiteralExpression(at)) return literalThen(at);
  if (!isConditionalExpression(at) && !isBinaryExpression(at)) return false;
  const branches = getterReturnBranches(at);
  return (
    branches === undefined ||
    branches.some((branch) => {
      const selected = constantOrigin(branch) ?? unwrapped(branch);
      return isObjectLiteralExpression(selected) && literalThen(selected);
    })
  );
}

function literalThen(value: ObjectLiteralExpression): boolean {
  const pending = [...value.properties];
  const seen = new Set<Expression>();
  for (let property = pending.pop(); property !== undefined; property = pending.pop()) {
    if (isSpreadAssignment(property)) {
      const source = constantOrigin(property.expression) ?? unwrapped(property.expression);
      if (!isObjectLiteralExpression(source)) {
        if (!framedQuietData(source)) return true;
        continue;
      }
      if (!seen.has(source)) {
        seen.add(source);
        pending.push(...source.properties);
      }
      continue;
    }
    const then = propertyThen(property);
    if (then !== undefined) return then;
  }
  return false;
}

function propertyThen(
  property: Exclude<ObjectLiteralElementLike, SpreadAssignment>,
): boolean | undefined {
  const key = keyOf(property.name);
  if (key === undefined) return true;
  if (key !== 'then') return undefined;
  return (
    !isPropertyAssignment(property) || !nonCallableWritten(property.initializer, constantOrigin)
  );
}
