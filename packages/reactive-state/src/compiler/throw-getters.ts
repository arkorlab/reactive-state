import {
  type BindingElement,
  type BindingPattern,
  type Expression,
  type GetAccessorDeclaration,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isComputedPropertyName,
  isDeleteExpression,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isGetAccessorDeclaration,
  isIdentifier,
  isNonNullExpression,
  isObjectLiteralExpression,
  isObjectBindingPattern,
  isOmittedExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTypeAssertion,
  isVariableDeclaration,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type PropertyName,
  SyntaxKind,
} from 'typescript/ast';

import { isPrototypeEntry } from './exported-prototypes.ts';
import { literalKey } from './exported-values.ts';
import type { Resolve } from './numbers.ts';
import { possibleLiteralGetter } from './possible-getter-sources.ts';
import { writtenOf } from './throw-shapes.ts';
import { interveningEvaluation } from './written-evaluation.ts';

/** The source getter a read invokes, where a literal object's last own descriptor proves it. */
export function ownReadGetter(
  node: Node,
  resolve: Resolve | undefined,
): GetAccessorDeclaration | undefined {
  if ((!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) || writesOnly(node)) {
    return undefined;
  }
  const key = isPropertyAccessExpression(node)
    ? node.name.text
    : literalKey(writtenOf(node.argumentExpression, resolve));
  const object = writtenOf(node.expression, resolve);
  if (
    key === undefined ||
    !isObjectLiteralExpression(object) ||
    interveningEvaluation(object, node)
  ) {
    return undefined;
  }
  return ownGetter(object, key, resolve);
}

/** A literal's original own getter remains a possible execution after other evaluations. */
export function possibleOwnReadGetter(
  node: Node,
  resolve: Resolve | undefined,
): GetAccessorDeclaration | undefined {
  if ((!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) || writesOnly(node)) {
    return undefined;
  }
  const key = isPropertyAccessExpression(node)
    ? node.name.text
    : literalKey(writtenOf(node.argumentExpression, resolve));
  const object = writtenOf(node.expression, resolve);
  return key === undefined || !isObjectLiteralExpression(object)
    ? undefined
    : possibleLiteralGetter(object, key, resolve);
}

/** Selected object binding reads retain original literal own getters as possible executions. */
export function possibleBindingGetters(
  node: Node,
  resolve: Resolve | undefined,
  before = Infinity,
): readonly GetAccessorDeclaration[] {
  if (
    !isVariableDeclaration(node) ||
    isIdentifier(node.name) ||
    node.initializer === undefined ||
    inside(node.initializer, before)
  )
    return [];
  const getters = new Set<GetAccessorDeclaration>();
  const pending: BindingRead[] = [{ pattern: node.name, source: node.initializer }];
  const reading = { before, getters, resolve };
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { pattern } = next;
    const source = writtenOf(next.source, resolve);
    const firstSpread = isArrayLiteralExpression(source)
      ? source.elements.findIndex((element) => isSpreadElement(element))
      : -1;
    for (const [index, element] of bindingReadElements(pattern, before).entries()) {
      if (!isBindingElement(element)) continue;
      const arrayIndex = firstSpread < 0 || index < firstSpread ? index : undefined;
      const nested = nestedBinding(element, { pattern, source }, arrayIndex, reading);
      if (nested !== undefined) pending.push(nested);
    }
  }
  return [...getters];
}

interface BindingRead {
  readonly pattern: BindingPattern;
  readonly source: Expression;
}

/** Records this element's getter and continues into any nested literal binding. */
function nestedBinding(
  element: BindingElement,
  { pattern, source }: BindingRead,
  arrayIndex: number | undefined,
  reading: {
    readonly before: number;
    readonly getters: Set<GetAccessorDeclaration>;
    readonly resolve: Resolve | undefined;
  },
): BindingRead | undefined {
  const { before, getters, resolve } = reading;
  if (element.name === undefined) return undefined;
  if (element.dotDotDotToken !== undefined) {
    if (isObjectBindingPattern(pattern) && isObjectLiteralExpression(source)) {
      for (const getter of copiedGetters(source, resolve)) getters.add(getter);
    }
    return undefined;
  }
  const name = element.propertyName ?? (isIdentifier(element.name) ? element.name : undefined);
  const key = name === undefined ? undefined : ownKey(name, resolve);
  const value = isObjectBindingPattern(pattern)
    ? objectBindingValue(source, key, resolve, getters)
    : arrayBindingValue(source, arrayIndex);
  return value === undefined || isIdentifier(element.name) || inside(element.initializer, before)
    ? undefined
    : { pattern: element.name, source: value };
}

/** A property Get can invoke a getter; its written data value can supply a nested pattern. */
function objectBindingValue(
  source: Expression,
  key: string | undefined,
  resolve: Resolve | undefined,
  getters: Set<GetAccessorDeclaration>,
): Expression | undefined {
  if (key === undefined || !isObjectLiteralExpression(source)) return undefined;
  const getter = possibleLiteralGetter(source, key, resolve);
  if (getter !== undefined) getters.add(getter);
  for (const property of source.properties.toReversed()) {
    if (isSpreadAssignment(property)) return undefined;
    if (isPrototypeEntry(property)) continue;
    const name = ownKey(property.name, resolve);
    if (name === undefined) return undefined;
    if (name !== key) continue;
    return literalDataValue(property);
  }
  return undefined;
}

/** A data property or shorthand can be the source of a nested pattern. */
function literalDataValue(property: ObjectLiteralElementLike): Expression | undefined {
  if (isPropertyAssignment(property)) return property.initializer;
  return isShorthandPropertyAssignment(property) && isIdentifier(property.name)
    ? property.name
    : undefined;
}

/** A literal array retains indices until a spread can move its later elements. */
function arrayBindingValue(source: Expression, index: number | undefined): Expression | undefined {
  if (index === undefined || !isArrayLiteralExpression(source)) return undefined;
  const selected = source.elements[index];
  return selected === undefined || isOmittedExpression(selected) ? undefined : selected;
}

/** A written rest copy can invoke the original own getters it copies. */
function copiedGetters(
  source: ObjectLiteralExpression,
  resolve: Resolve | undefined,
): readonly GetAccessorDeclaration[] {
  return source.properties.flatMap((property) => {
    if (!isGetAccessorDeclaration(property)) return [];
    const key = ownKey(property.name, resolve);
    const getter = key === undefined ? undefined : possibleLiteralGetter(source, key, resolve);
    return getter === undefined ? [] : [getter];
  });
}

/** Earlier Gets precede a later computed key; the current Get precedes its default or nested name. */
function bindingReadElements(
  pattern: BindingPattern,
  before: number,
): readonly BindingPattern['elements'][number][] {
  if (pattern.end <= before) return pattern.elements;
  for (const [index, element] of pattern.elements.entries()) {
    if (!isBindingElement(element) || !inside(element, before)) continue;
    const defaultRead = inside(element.initializer, before);
    const nestedRead =
      element.name !== undefined &&
      !isIdentifier(element.name) &&
      element.name.pos <= before &&
      before < element.name.end;
    return pattern.elements.slice(0, index + (defaultRead || nestedRead ? 1 : 0));
  }
  return [];
}

function inside(node: Node | undefined, position: number): boolean {
  return node !== undefined && node.pos <= position && position < node.end;
}

/** A later setter preserves a getter, while a later data member or method replaces it. */
function ownGetter(
  object: ObjectLiteralExpression,
  key: string,
  resolve: Resolve | undefined,
): GetAccessorDeclaration | undefined {
  for (const property of object.properties.toReversed()) {
    if (isSpreadAssignment(property)) {
      return undefined;
    }
    const name = ownKey(property.name, resolve);
    if (name === undefined) {
      return undefined;
    }
    if (name !== key || isSetAccessorDeclaration(property)) {
      continue;
    }
    return isGetAccessorDeclaration(property) ? property : undefined;
  }
  return undefined;
}

/** An ordinary name is literal; a computed name follows only its written primitive key. */
function ownKey(name: PropertyName, resolve: Resolve | undefined): string | undefined {
  if (isIdentifier(name)) {
    return name.text;
  }
  return literalKey(isComputedPropertyName(name) ? writtenOf(name.expression, resolve) : name);
}

/** A plain assignment or deletion obtains a reference without reading its getter. */
function writesOnly(node: Expression): boolean {
  let value: Node = node;
  let reference = true;
  for (;;) {
    const { parent } = value;
    if (
      (isParenthesizedExpression(parent) ||
        isNonNullExpression(parent) ||
        isAsExpression(parent) ||
        isSatisfiesExpression(parent) ||
        isTypeAssertion(parent)) &&
      parent.expression === value
    ) {
      value = parent;
      continue;
    }
    if (targetContainer(value, parent)) {
      value = parent;
      reference = false;
      continue;
    }
    return (
      (isBinaryExpression(parent) &&
        parent.operatorToken.kind === SyntaxKind.EqualsToken &&
        parent.left === value) ||
      ((isForOfStatement(parent) || isForInStatement(parent)) && parent.initializer === value) ||
      (reference && isDeleteExpression(parent) && parent.expression === value)
    );
  }
}

/** Literal assignment patterns preserve their member targets until the surrounding assignment. */
function targetContainer(value: Node, parent: Node): boolean {
  return (
    isArrayLiteralExpression(parent) ||
    isObjectLiteralExpression(parent) ||
    (isPropertyAssignment(parent) && parent.initializer === value) ||
    ((isSpreadAssignment(parent) || isSpreadElement(parent)) && parent.expression === value)
  );
}
