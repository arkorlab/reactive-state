import {
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  type ObjectLiteralElementLike,
  type SpreadAssignment,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { memberName } from './write-declarations.ts';

/** A closed inline spread's values are erased only when every own key has later definite data. */
export function overwrittenLiteralSpread(
  spread: SpreadAssignment,
  later: readonly ObjectLiteralElementLike[],
): boolean {
  const source = unwrapped(spread.expression);
  if (!isObjectLiteralExpression(source)) return false;
  const keys = new Set<string>();
  for (const property of source.properties) {
    if (isSpreadAssignment(property) || literalPrototype(property)) return false;
    const name = memberName(property.name);
    if (name === undefined) return false;
    keys.add(name);
  }
  if (keys.size === 0) return false;
  return laterDataShadows(keys, later);
}

/** The final later own entry for every source key is definite data, preserving original order. */
function laterDataShadows(keys: Set<string>, later: readonly ObjectLiteralElementLike[]): boolean {
  for (const property of later.toReversed()) {
    if (isSpreadAssignment(property) || literalPrototype(property)) return false;
    const name = memberName(property.name);
    if (name === undefined) return false;
    if (!keys.has(name)) continue;
    if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) return false;
    keys.delete(name);
    if (keys.size === 0) return true;
  }
  return false;
}

/** The prototype predicate is Boolean, so its false answer retains ordinary data properties. */
function literalPrototype(property: ObjectLiteralElementLike): boolean {
  return isPrototypeEntry(property);
}
