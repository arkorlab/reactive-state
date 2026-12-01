import {
  type Expression,
  isArrowFunction,
  isClassDeclaration,
  isClassExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { frameDeclarationOf } from './framed-bindings.ts';

/** Source-written classes and functions are callable holders, not their constructed instances. */
export function sourceCallableHolder(
  expression: Expression,
  keys: readonly string[] = [],
): boolean {
  const value = unwrapped(expression);
  if (keys.length === 0) {
    if (isArrowFunction(value) || isFunctionExpression(value) || isClassExpression(value))
      return true;
    const declaration = isIdentifier(value) ? frameDeclarationOf(value) : undefined;
    if (
      declaration !== undefined &&
      (isClassDeclaration(declaration) || isFunctionDeclaration(declaration))
    )
      return true;
  }
  return functionSources(value, keys).functions.some((fn) => isMethodDeclaration(fn));
}
