import {
  type Expression,
  type GetAccessorDeclaration,
  isComputedPropertyName,
  isGetAccessorDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  type ObjectLiteralExpression,
  type PropertyName,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { literalKey } from './exported-values.ts';
import type { Resolve } from './numbers.ts';
import { writtenOf } from './throw-shapes.ts';

/** The original own getter that remains possible when later descriptors cannot prove replacement. */
export function possibleLiteralGetter(
  object: ObjectLiteralExpression,
  key: string,
  resolve: Resolve | undefined,
): GetAccessorDeclaration | undefined {
  for (const property of object.properties.toReversed()) {
    if (isSpreadAssignment(property)) {
      if (copiedOwnDataKey(property.expression, key, resolve)) return undefined;
      continue;
    }
    if (isPrototypeEntry(property)) continue;
    const name = ownKey(property.name, resolve);
    if (name !== key || isSetAccessorDeclaration(property)) continue;
    return isGetAccessorDeclaration(property) ? property : undefined;
  }
  return undefined;
}

/** A closed inline data copy creates the selected own field without reading source accessors. */
function copiedOwnDataKey(
  expression: Expression,
  key: string,
  resolve: Resolve | undefined,
): boolean {
  const value = unwrapped(expression);
  if (!isObjectLiteralExpression(value)) return false;
  let found = false;
  for (const property of value.properties) {
    if (
      isSpreadAssignment(property) ||
      isGetAccessorDeclaration(property) ||
      isSetAccessorDeclaration(property)
    )
      return false;
    if (!isPrototypeEntry(property) && ownKey(property.name, resolve) === key) found = true;
  }
  return found;
}

/** A selected primitive key retains the existing literal getter key semantics. */
function ownKey(name: PropertyName, resolve: Resolve | undefined): string | undefined {
  if (isIdentifier(name)) return name.text;
  return literalKey(isComputedPropertyName(name) ? writtenOf(name.expression, resolve) : name);
}
