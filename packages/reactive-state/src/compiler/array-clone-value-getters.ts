import {
  type Expression,
  type GetAccessorDeclaration,
  type ObjectLiteralExpression,
  isArrayLiteralExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
} from 'typescript/ast';

import { returnedBy } from './answers.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import type { Resolve } from './numbers.ts';
import { enumerationKey } from './throw-keys.ts';
import { writtenOf } from './throw-shapes.ts';

/** Recursive native cloning may invoke getters in original literal fields and array elements. */
export function nestedCloneValueGetters(
  roots: readonly Expression[],
  resolve: Resolve,
  ownGetters: (value: Expression) => readonly GetAccessorDeclaration[],
): readonly GetAccessorDeclaration[] {
  const pending = [...roots];
  const seen = new Set<Expression>();
  const found = new Set<GetAccessorDeclaration>();
  for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
    const value = writtenOf(at, resolve);
    if (seen.has(value)) continue;
    seen.add(value);
    if (isArrayLiteralExpression(value)) {
      pending.push(
        ...value.elements.map((element) =>
          isSpreadElement(element) ? element.expression : element,
        ),
      );
      continue;
    }
    if (!isObjectLiteralExpression(value)) continue;
    for (const getter of ownGetters(value)) {
      found.add(getter);
      pending.push(...returnedBy(getter));
    }
    pending.push(...clonedLiteralValues(value, resolve));
  }
  return [...found];
}

/** Literal field traversal preserves its original order without changing the pending worklist. */
function clonedLiteralValues(
  object: ObjectLiteralExpression,
  resolve: Resolve,
): readonly Expression[] {
  const values: Expression[] = [];
  for (const property of object.properties) {
    if (isSpreadAssignment(property)) {
      values.push(property.expression);
      continue;
    }
    if (clonePrototypeEntry(property) || enumerationKey(property.name, resolve) === null) continue;
    if (isPropertyAssignment(property)) values.push(property.initializer);
    else if (isShorthandPropertyAssignment(property) && isIdentifier(property.name))
      values.push(property.name);
  }
  return values;
}

/** The special-key predicate is Boolean here; a false answer does not exclude every data property. */
function clonePrototypeEntry(property: ObjectLiteralExpression['properties'][number]): boolean {
  return isPrototypeEntry(property);
}
