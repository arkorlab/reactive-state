import {
  type Expression,
  isArrowFunction,
  isClassDeclaration,
  isClassExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { functionSources } from './cross-functions.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { selectedValues } from './framed-selected-sources.ts';

/** Whether a value is a source-written function or class, or a name that is one. */
function writtenCallable(value: Expression): boolean {
  if (isArrowFunction(value) || isFunctionExpression(value) || isClassExpression(value))
    return true;
  const declaration = isIdentifier(value) ? frameDeclarationOf(value) : undefined;
  if (
    declaration !== undefined &&
    (isClassDeclaration(declaration) || isFunctionDeclaration(declaration))
  )
    return true;
  return (
    isIdentifier(value) &&
    candidatesOf(value).values.some((each) => isClassDeclaration(each) || isClassExpression(each))
  );
}

/**
 * Source-written classes and functions are callable holders, not their constructed instances, as the
 * value itself or as the one a member path selects.
 */
export function sourceCallableHolder(
  expression: Expression,
  keys: readonly string[] = [],
): boolean {
  const value = unwrapped(expression);
  const selected =
    keys.length === 0
      ? [{ value, keys }]
      : selectedValues(value, keys).filter((each) => each.keys.length === 0);
  if (selected.some((each) => writtenCallable(unwrapped(each.value)))) return true;
  return functionSources(value, keys).functions.length > 0;
}
