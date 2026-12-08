import {
  type ArrayLiteralExpression,
  type Expression,
  isArrayLiteralExpression,
  isOmittedExpression,
  isSpreadElement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';

/** A written array literal no spread can shift, whose element positions are its runtime indexes. */
function slotted(value: Expression): ArrayLiteralExpression | undefined {
  const array = unwrapped(value);
  return isArrayLiteralExpression(array) && !array.elements.some((each) => isSpreadElement(each))
    ? array
    : undefined;
}

/** Present literal slots, in native iteration order, when no spread can shift their indexes. */
export function literalArraySlots(value: Expression): readonly number[] | undefined {
  return slotted(value)?.elements.flatMap((element, index) =>
    isOmittedExpression(element) ? [] : [index],
  );
}

/** A written array's elements by position, a hole as none, when no spread can shift them. */
export function literalArrayElements(
  value: Expression,
): readonly (Expression | undefined)[] | undefined {
  return slotted(value)?.elements.map((each) => (isOmittedExpression(each) ? undefined : each));
}

/** Fresh nested literals expand in order; aliased sources keep their unknown positions. */
export function* inlineArrayElements(array: ArrayLiteralExpression): Iterable<Expression> {
  const pending = [array.elements[Symbol.iterator]()];
  for (let at = pending.at(-1); at !== undefined; at = pending.at(-1)) {
    const next = at.next();
    if (next.done === true) pending.pop();
    else {
      const element = next.value;
      const spread = isSpreadElement(element) ? unwrapped(element.expression) : undefined;
      if (spread !== undefined && isArrayLiteralExpression(spread))
        pending.push(spread.elements[Symbol.iterator]());
      else yield element;
    }
  }
}
