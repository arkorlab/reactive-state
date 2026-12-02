import {
  type ArrayLiteralExpression,
  type BindingElement,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBindingElement,
  isIdentifier,
  isObjectBindingPattern,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSourceFile,
  isSpreadElement,
  type Node,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { memberName } from './write-member-names.ts';

/**
 * What a rest element copies of a written collection, as `middleware-shared-writes.ts` reads it: a
 * shell of its own, holding the values the collection's members hold — but those its pattern takes
 * beside the rest (`const { decision: taken, ...copy } = holder`).
 */

/** The rest element `name` is bound by itself, where it is one: `copy` of `{ ...copy }`. */
export function restElementOf(name: Identifier): BindingElement | undefined {
  const element = name.parent;
  return isBindingElement(element) && element.dotDotDotToken !== undefined ? element : undefined;
}

/** A known member of a rest copy selects the corresponding member of its source. */
export function restSourceKey(rest: BindingElement, key: string): string | undefined {
  const pattern = rest.parent;
  if (isArrayBindingPattern(pattern)) {
    const index = Number(key);
    return Number.isSafeInteger(index) && index >= 0 && String(index) === key
      ? String(index + pattern.elements.indexOf(rest))
      : undefined;
  }
  if (!isObjectBindingPattern(pattern)) return undefined;
  const excluded = pattern.elements.some((element) => {
    if (element === rest) return false;
    const taken = takenKey(element);
    return taken === undefined || taken === key;
  });
  return excluded ? undefined : key;
}

/** A rest selection translates each enclosing array tail before reading the original literal. */
export function restSourceSelection(
  rest: BindingElement,
  selected: readonly string[],
): { readonly keys: readonly string[]; readonly arrayStart: number } | undefined {
  const keys = [...selected];
  let arrayStart = 0;
  let element = rest;
  for (;;) {
    const pattern = element.parent;
    if (element.dotDotDotToken === undefined) {
      const key = bindingElementKey(element);
      if (key === undefined) return undefined;
      keys.unshift(key);
    } else if (keys[0] !== undefined) {
      const key = restSourceKey(element, keys[0]);
      if (key === undefined) return undefined;
      keys[0] = key;
    } else if (isArrayBindingPattern(pattern)) {
      arrayStart += pattern.elements.indexOf(element);
    }
    const owner = pattern.parent;
    if (!isBindingElement(owner)) return { keys, arrayStart };
    element = owner;
  }
}

/** An ordinary binding element selects its array position or written object key. */
function bindingElementKey(element: BindingElement): string | undefined {
  const pattern = element.parent;
  return isArrayBindingPattern(pattern)
    ? String(pattern.elements.indexOf(element))
    : takenKey(element);
}

/**
 * Whether a write into what the code selects as `value` reaches what `rest` copies of `collection`:
 * a value within one of its members, but none the pattern takes beside the rest.
 */
export function copiedBelow(
  value: Expression | undefined,
  collection: ArrayLiteralExpression | ObjectLiteralExpression,
  rest: BindingElement,
): boolean {
  if (value === undefined || value === collection) return false;
  let member: Node = value;
  while (member.parent !== collection) {
    if (isSourceFile(member.parent)) return false;
    member = member.parent;
  }
  return !takenBeside(rest, member, collection);
}

/** Whether the pattern of `rest` takes `member`, of `collection`, beside the rest it copies into. */
function takenBeside(
  rest: BindingElement,
  member: Node,
  collection: ArrayLiteralExpression | ObjectLiteralExpression,
): boolean {
  const pattern = rest.parent;
  if (isArrayLiteralExpression(collection)) {
    const elements: readonly Node[] = collection.elements;
    const index = elements.indexOf(member);
    const shifted = elements.slice(0, index).some((each) => isSpreadElement(each));
    const start = restSourceSelection(rest, [])?.arrayStart;
    return start !== undefined && !shifted && index < start;
  }
  const key =
    isPropertyAssignment(member) || isShorthandPropertyAssignment(member)
      ? memberName(member.name)
      : undefined;
  return (
    key !== undefined &&
    isObjectBindingPattern(pattern) &&
    pattern.elements.some((element) => element !== rest && takenKey(element) === key)
  );
}

/** The key an element of an object's pattern takes its member by, where the code writes it. */
function takenKey(element: BindingElement): string | undefined {
  if (element.propertyName !== undefined) return memberName(element.propertyName);
  return element.name !== undefined && isIdentifier(element.name) ? element.name.text : undefined;
}
