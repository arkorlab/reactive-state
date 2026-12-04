import {
  type Expression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  type NewExpression,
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
import { BUILT_INS } from './built-ins.ts';
import { candidatesOf } from './class-candidates.ts';
import { keyOf } from './class-member-entries.ts';
import { globalPathOf } from './code-globals.ts';
import { framedQuietData, framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantOrigin } from './framed-sources.ts';
import { instanceMethods } from './held-class-methods.ts';
import { answersOf } from './kept-code.ts';
import { nonCallableWritten } from './throw-collections.ts';
import { getterReturnBranches } from './write-getter-return-branches.ts';
import { prototypeGetters } from './write-instance-getter-reads.ts';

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
  if (!isConditionalExpression(at) && !isBinaryExpression(at)) return selectedThen(at);
  const branches = getterReturnBranches(at);
  return (
    branches === undefined ||
    branches.some((branch) => selectedThen(constantOrigin(branch) ?? unwrapped(branch)))
  );
}

function selectedThen(value: Expression): boolean {
  if (isObjectLiteralExpression(value)) return literalThen(value);
  return isNewExpression(value) && constructedThen(value);
}

/** A source instance can inherit a method, install an own callback, or supply one through a getter. */
function constructedThen(value: NewExpression): boolean {
  if (instanceMethods(value, 'public')?.has('then') === true) return true;
  const candidates = candidatesOf(value.expression);
  if (candidates.unresolved) return true;
  return candidates.values.some((candidate) => {
    if (!isClassDeclaration(candidate) && !isClassExpression(candidate)) {
      const name = globalPathOf(candidate)?.join('.');
      return (
        name === undefined ||
        !BUILT_INS.has(name) ||
        name === 'Promise' ||
        name === 'Proxy' ||
        (name === 'Object' && (value.arguments?.length ?? 0) > 0)
      );
    }
    const lookup = prototypeGetters(candidate, 'then');
    return (
      lookup.unread ||
      lookup.getters.some((getter) =>
        answersOf(getter).some((answer) => !nonCallableWritten(answer, constantOrigin)),
      )
    );
  });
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
