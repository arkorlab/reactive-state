import {
  type Expression,
  isCallExpression,
  isElementAccessExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isSpreadAssignment,
  isSpreadElement,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { memberName } from './write-declarations.ts';
import { CHANGING_FUNCTIONS } from './written.ts';

/** A copied own caller is application code whose supplied values remain possible write holders. */

/** Only a native Object.assign result with a written own call adds raw argument holders. */
export function assignedNativeCallerArguments(node: Node): readonly Expression[] {
  if (!isCallExpression(node)) return [];
  const callee = unwrapped(node.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return [];
  const method = frameMemberName(callee);
  if (method !== 'call') return [];
  const source = nativeCallableSource(callee.expression).source;
  if (
    !isCallExpression(source) ||
    nativeCallableSource(source.expression).path?.join('.') !== 'Object.assign'
  )
    return [];
  const [target, ...copies] = source.arguments;
  const path =
    target === undefined || isSpreadElement(target)
      ? undefined
      : nativeCallableSource(target).path?.join('.');
  if (
    path === undefined ||
    !CHANGING_FUNCTIONS.has(path) ||
    copies.every((copy) => !ownCaller(copy, method))
  )
    return [];
  return node.arguments.map((value) => (isSpreadElement(value) ? value.expression : value));
}

/** Literal copies contribute only named own caller entries, never inherited methods or call answers. */
function ownCaller(expression: Expression, method: string): boolean {
  const value = unwrapped(expression);
  return (
    isObjectLiteralExpression(value) &&
    value.properties.some(
      (field) => !isSpreadAssignment(field) && memberName(field.name) === method,
    )
  );
}
