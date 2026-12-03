import {
  type ArrayLiteralExpression,
  type Expression,
  isArrayLiteralExpression,
  isIdentifier,
  isOmittedExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedWrittenArray } from './framed-array-factories.ts';
import { constantInitializer } from './framed-sources.ts';
import { branchArms } from './write-branch-arms.ts';

const SPREAD_ELEMENTS = new WeakMap<Expression, readonly Expression[]>();
const WRITTEN_ELEMENTS = new WeakMap<Expression, readonly Expression[]>();

/** Written elements of an opaque spread carrier supplement the carrier itself. */
export function spreadElements(
  expression: Expression,
  includeUnreadCarriers = true,
): readonly Expression[] {
  const cache = includeUnreadCarriers ? SPREAD_ELEMENTS : WRITTEN_ELEMENTS;
  const known = cache.get(expression);
  if (known !== undefined) return known;
  const elements: Expression[] = [];
  const seen = new Set<Expression>();
  const pending = [expression];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const value = unwrapped(each);
    if (seen.has(value)) continue;
    seen.add(value);
    const arms = branchArms(value);
    if (arms !== undefined) pending.push(...arms);
    else if (isIdentifier(value)) {
      const initializer = constantInitializer(value);
      if (initializer !== undefined) pending.push(initializer);
    } else if (isArrayLiteralExpression(value))
      collectSpreadElements(value, elements, pending, includeUnreadCarriers);
  }
  cache.set(expression, elements);
  return elements;
}

/** Collect the elements a written spread array supplies, without opening a nested array value. */
function collectSpreadElements(
  array: ArrayLiteralExpression,
  elements: Expression[],
  pending: Expression[],
  includeUnreadCarriers: boolean,
): void {
  for (const element of array.elements) {
    if (isSpreadElement(element)) {
      const operand = unwrapped(element.expression);
      if (includeUnreadCarriers && framedWrittenArray(operand, true) === undefined)
        elements.push(operand);
      pending.push(operand);
    } else if (!isOmittedExpression(element)) elements.push(element);
  }
}

/** An unread spread keeps its carrier and any elements written in the array it may spread. */
export function spreadValues(value: Expression): readonly Expression[] {
  return [value, ...spreadElements(value)];
}
