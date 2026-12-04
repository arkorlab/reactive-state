import {
  type ArrayLiteralExpression,
  type BindingElement,
  type Expression,
  type Identifier,
  type Node,
  type ObjectBindingPattern,
  type ObjectLiteralExpression,
  type SpreadAssignment,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBindingElement,
  isComputedPropertyName,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParameterDeclaration,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  SyntaxKind,
} from 'typescript/ast';

import { isTakenApart, useOf } from './code-globals.ts';
import {
  type FrameBinding,
  type FrameDeclaration,
  constantKey,
  frameDeclarationOf,
  frameMemberName,
} from './framed-bindings.ts';
import { framedSelectedMembers } from './framed-forwarded-selections.ts';
import { framedObjectSources } from './framed-object-members.ts';
import { bindingIdentifiers } from './scope.ts';

/**
 * Member and element path projections across destructuring bindings (including object and array
 * rest patterns), rest assignment patterns, `for … of` bindings, and object or array literals.
 */

export const MAX_SELECTION_KEYS = 16;
export const MAX_NODE_VISITS = 4;

export interface ExpressionSelection {
  readonly value: Expression;
  readonly keys: readonly (string | undefined)[];
}

interface BindingProjection {
  readonly binding: FrameBinding;
  readonly keys: readonly (string | undefined)[];
  readonly defaults: readonly ExpressionSelection[];
  readonly omitted: boolean;
}

interface RestStep {
  readonly next?: { readonly at: Node; readonly keys: readonly (string | undefined)[] };
  readonly rest: boolean;
}

/** Non-negative canonical array index represented by `key`, or `undefined`. */
export function elementIndex(key: string): number | undefined {
  const index = Number(key);
  return Number.isSafeInteger(index) && index >= 0 && String(index) === key ? index : undefined;
}

/** Iterable selection when `binding` is the `const` or `let` declaration of a `for … of` loop. */
export function forOfSelection(
  binding: FrameBinding,
  keys: readonly (string | undefined)[],
): ExpressionSelection | undefined {
  if (!isVariableDeclaration(binding)) return undefined;
  const list = binding.parent;
  if (!isVariableDeclarationList(list) || !isForOfStatement(list.parent)) return undefined;
  return { value: list.parent.expression, keys: [undefined, ...keys] };
}

/** The object whose keys `binding` holds when it is the declaration of a `for … in` loop. */
export function forInObject(binding: FrameBinding): Expression | undefined {
  if (!isVariableDeclaration(binding)) return undefined;
  const list = binding.parent;
  return isVariableDeclarationList(list) && isForInStatement(list.parent)
    ? list.parent.expression
    : undefined;
}

/** Projects `keys` read off `name` up to its enclosing parameter or variable declaration. */
export function bindingProjectionOf(
  name: Identifier,
  keys: readonly (string | undefined)[],
): BindingProjection | undefined {
  const declared = frameDeclarationOf(name);
  if (declared === undefined) return undefined;
  if (!isParameterDeclaration(declared) && !isVariableDeclaration(declared)) return undefined;
  if (isIdentifier(declared.name)) return { binding: declared, keys, defaults: [], omitted: false };
  const bound = bindingIdentifiers(declared.name).find((each) => each.text === name.text);
  if (bound === undefined || !isBindingElement(bound.parent)) return undefined;
  return walkBindingElements(declared, bound.parent, keys);
}

function walkBindingElements(
  declared: FrameBinding,
  leaf: BindingElement,
  initialKeys: readonly (string | undefined)[],
): BindingProjection | undefined {
  let current = leaf;
  let projected = initialKeys;
  const defaults: ExpressionSelection[] = [];
  for (;;) {
    if (current.initializer !== undefined)
      defaults.push({ value: current.initializer, keys: projected });
    const stepped = stepBindingElement(current, projected);
    if (stepped === undefined) return undefined;
    if (stepped.omitted) return { binding: declared, keys: stepped.keys, defaults, omitted: true };
    projected = stepped.keys;
    const owner = current.parent.parent;
    if (owner === declared) return { binding: declared, keys: projected, defaults, omitted: false };
    if (!isBindingElement(owner)) return undefined;
    current = owner;
  }
}

function stepBindingElement(
  element: BindingElement,
  keys: readonly (string | undefined)[],
): { readonly keys: readonly (string | undefined)[]; readonly omitted: boolean } | undefined {
  const pattern = element.parent;
  if (isObjectBindingPattern(pattern)) {
    if (element.dotDotDotToken === undefined)
      return { keys: [frameMemberName(element), ...keys], omitted: false };
    return { keys, omitted: omittedByObjectRest(pattern, element, keys[0]) };
  }
  if (!isArrayBindingPattern(pattern)) return undefined;
  const index = pattern.elements.indexOf(element);
  if (index === -1) return undefined;
  if (element.dotDotDotToken === undefined)
    return { keys: [String(index), ...keys], omitted: false };
  return { keys: projectArrayRest(index, keys), omitted: false };
}

function omittedByObjectRest(
  pattern: ObjectBindingPattern,
  restElement: BindingElement,
  firstKey: string | undefined,
): boolean {
  if (firstKey === undefined) return false;
  const limit = pattern.elements.indexOf(restElement);
  for (let at = 0; at < limit; at += 1) {
    const sibling = pattern.elements[at];
    if (
      sibling !== undefined &&
      sibling.dotDotDotToken === undefined &&
      frameMemberName(sibling) === firstKey
    )
      return true;
  }
  return false;
}

function projectArrayRest(
  restStart: number,
  keys: readonly (string | undefined)[],
): readonly (string | undefined)[] {
  if (keys.length === 0) return [];
  const [head, ...tail] = keys;
  if (head === undefined) return [undefined, ...tail];
  const offset = elementIndex(head);
  if (offset === undefined) return [undefined, ...keys];
  return [String(restStart + offset), ...tail];
}

/** Selected member expressions of an object literal for a non-empty `keys` path. */
export function selectObjectMembers(
  object: ObjectLiteralExpression,
  keys: readonly (string | undefined)[],
): readonly ExpressionSelection[] {
  if (keys.length === 0) return [];
  const [head, ...tail] = keys;
  const sources =
    head === undefined
      ? framedSelectedMembers(object, [], object)
      : (framedObjectSources(object, [head]) ?? []);
  return sources.map((each) => ({ value: each.value, keys: [...each.keys, ...tail] }));
}

/** Selected element expressions of an array literal, optionally reading elements when `keys` is empty. */
export function selectArrayMembers(
  array: ArrayLiteralExpression,
  keys: readonly (string | undefined)[],
  includeWholeElements: boolean,
): readonly ExpressionSelection[] {
  if (keys.length === 0) return includeWholeElements ? anyArrayElements(array, []) : [];
  const [head, ...tail] = keys;
  if (head === undefined) return anyArrayElements(array, tail);
  const index = elementIndex(head);
  if (index === undefined) return [];
  if (array.elements.slice(0, index + 1).some((each) => isSpreadElement(each)))
    return anyArrayElements(array, tail);
  const element = array.elements[index];
  if (element === undefined || isOmittedExpression(element)) return [];
  return [{ value: element, keys: tail }];
}

function anyArrayElements(
  array: ArrayLiteralExpression,
  tail: readonly (string | undefined)[],
): readonly ExpressionSelection[] {
  const selected: ExpressionSelection[] = [];
  for (const element of array.elements) {
    if (isOmittedExpression(element)) continue;
    if (isSpreadElement(element))
      selected.push({ value: element.expression, keys: [undefined, ...tail] });
    else selected.push({ value: element, keys: tail });
  }
  return selected;
}

/** Assignment RHS selections reaching `name` through object or array rest assignment patterns. */
export function restAssignedSelections(
  name: Identifier,
  declared: FrameDeclaration,
  keys: readonly (string | undefined)[],
): readonly ExpressionSelection[] {
  const results: ExpressionSelection[] = [];
  const pending: Node[] = [name.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (isIdentifier(node) && node.text === name.text && frameDeclarationOf(node) === declared)
      results.push(...assignedTargetSelections(node, keys));
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return results;
}

/** Trace a written leaf back to its selected input, or collect only rest assignments of a binding. */
export function assignedTargetSelections(
  target: Expression,
  initialKeys: readonly (string | undefined)[],
  source?: Expression,
): readonly ExpressionSelection[] {
  let at: Node = target;
  let projected = initialKeys;
  let sawRest = false;
  const selections: ExpressionSelection[] = [];
  for (;;) {
    const step = advanceRestTarget(at, projected, selections);
    if (step.rest) sawRest = true;
    if (step.next === undefined) {
      if (source !== undefined) return selections.filter((selection) => selection.value === source);
      return sawRest ? selections : [];
    }
    at = step.next.at;
    projected = step.next.keys;
  }
}

function advanceRestTarget(
  at: Node,
  projected: readonly (string | undefined)[],
  selections: ExpressionSelection[],
): RestStep {
  const used = useOf(at);
  const { parent } = used;
  if (isForOfStatement(parent) && parent.initializer === used.at) {
    selections.push({ value: parent.expression, keys: [undefined, ...projected] });
    return { rest: false };
  }
  if (isBinaryExpression(parent) && parent.operatorToken.kind === SyntaxKind.EqualsToken) {
    if (parent.left !== used.at) return { rest: false };
    selections.push({ value: parent.right, keys: projected });
    return isTakenApart(parent)
      ? { next: { at: parent, keys: projected }, rest: false }
      : { rest: false };
  }
  return stepAssignmentContainer(used.at, parent, projected);
}

function stepAssignmentContainer(
  item: Node,
  parent: Node,
  keys: readonly (string | undefined)[],
): RestStep {
  if (isSpreadAssignment(parent) && isObjectLiteralExpression(parent.parent)) {
    return omittedByObjectAssignmentRest(parent.parent, parent, keys[0])
      ? { rest: true }
      : { next: { at: parent.parent, keys }, rest: true };
  }
  if (isSpreadElement(parent) && isArrayLiteralExpression(parent.parent)) {
    const index = parent.parent.elements.indexOf(parent);
    return index === -1
      ? { rest: true }
      : { next: { at: parent.parent, keys: projectArrayRest(index, keys) }, rest: true };
  }
  if (isObjectLiteralExpression(parent.parent)) {
    const entry = objectEntryStep(item, parent, keys);
    if (entry !== undefined) return entry;
  }
  if (isArrayLiteralExpression(parent)) {
    const index = parent.elements.indexOf(item as Expression);
    return index === -1
      ? { rest: false }
      : { next: { at: parent, keys: [String(index), ...keys] }, rest: false };
  }
  return { rest: false };
}

function objectEntryStep(
  item: Node,
  parent: Node,
  keys: readonly (string | undefined)[],
): RestStep | undefined {
  if (isShorthandPropertyAssignment(parent) && parent.name === item && isIdentifier(parent.name))
    return { next: { at: parent.parent, keys: [parent.name.text, ...keys] }, rest: false };
  if (isPropertyAssignment(parent) && parent.initializer === item) {
    return {
      next: { at: parent.parent, keys: [assignmentPropertyKey(parent.name), ...keys] },
      rest: false,
    };
  }
  return undefined;
}

function omittedByObjectAssignmentRest(
  object: ObjectLiteralExpression,
  restProp: SpreadAssignment,
  firstKey: string | undefined,
): boolean {
  if (firstKey === undefined) return false;
  const limit = object.properties.indexOf(restProp);
  for (let at = 0; at < limit; at += 1) {
    const sibling = object.properties[at];
    if (sibling !== undefined && siblingPropertyKey(sibling) === firstKey) return true;
  }
  return false;
}

function siblingPropertyKey(sibling: Node): string | undefined {
  if (isPropertyAssignment(sibling)) return assignmentPropertyKey(sibling.name);
  if (isShorthandPropertyAssignment(sibling) && isIdentifier(sibling.name))
    return sibling.name.text;
  return undefined;
}

function assignmentPropertyKey(name: Node): string | undefined {
  if (isIdentifier(name)) return name.text;
  if (isComputedPropertyName(name)) return constantKey(name.expression);
  if (isStringLiteral(name) || isNoSubstitutionTemplateLiteral(name) || isNumericLiteral(name))
    return constantKey(name);
  return undefined;
}
