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

type RestKeyMode = 'exact' | 'possible';

/** Exact reads require a retained key. Possible reads discard only a definite exclusion. */
export function restSourceKey(
  rest: BindingElement,
  key: string,
  mode: RestKeyMode = 'exact',
): string | undefined {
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
    return taken === key || (taken === undefined && mode === 'exact');
  });
  return excluded ? undefined : key;
}

/** A rest selection translates each enclosing array tail before reading the original literal. */
export function restSourceSelection(
  rest: BindingElement,
  selected: readonly string[],
  mode: RestKeyMode = 'exact',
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
      const key = restSourceKey(element, keys[0], mode);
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
 * a value within one of its members that the pattern might retain.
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

/** Whether the pattern definitely takes the member beside the rest. */
function takenBeside(
  rest: BindingElement,
  member: Node,
  collection: ArrayLiteralExpression | ObjectLiteralExpression,
): boolean {
  const pattern = rest.parent;
  if (isArrayLiteralExpression(collection)) {
    const elements: readonly Node[] = collection.elements;
    const index = elements.indexOf(member);
    if (elements.slice(0, index + 1).some((each) => isSpreadElement(each))) return false;
    if (isObjectBindingPattern(pattern))
      return restSourceKey(rest, String(index), 'possible') === undefined;
    const start = restSourceSelection(rest, [], 'possible')?.arrayStart;
    return start !== undefined && index < start;
  }
  const key =
    isPropertyAssignment(member) || isShorthandPropertyAssignment(member)
      ? memberName(member.name)
      : undefined;
  return (
    key !== undefined &&
    isObjectBindingPattern(pattern) &&
    restSourceKey(rest, key, 'possible') === undefined
  );
}

/** The key an element of an object's pattern takes its member by, where the code writes it. */
function takenKey(element: BindingElement): string | undefined {
  if (element.propertyName !== undefined) return memberName(element.propertyName);
  return element.name !== undefined && isIdentifier(element.name) ? element.name.text : undefined;
}
