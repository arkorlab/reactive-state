/** A local checkbox and keyed list whose only outside input is the authorized array. */
import {
  type Expression,
  type Identifier,
  isArrowFunction,
  isBlock,
  isCallExpression,
  isConditionalExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxSelfClosingElement,
  isJsxText,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isStringLiteral,
  isVariableStatement,
  type JsxChild,
  type JsxElement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { isRenderedChild, literalAttribute, literalTagName } from './jsx.ts';
import { unwrapped } from './page-shape.ts';
import { privateClientName } from './read-only-tail.ts';
import type { Sides } from './sides.ts';
import type { StateDeclaration } from './statements.ts';
import { framedChecked } from './type-checker.ts';

export interface FilteredList {
  readonly name: string;
  /** Source positions of the hook and declarations reached from the child's JSX. */
  readonly childStatements: ReadonlySet<number>;
}

function named(node: Node | undefined, name: string): boolean {
  return node !== undefined && isIdentifier(node) && node.text === name;
}

/** One ordinary item or event parameter, with no annotation referring back to the owner. */
function callback(value: Expression | undefined) {
  if (value === undefined || !isArrowFunction(value) || isBlock(value.body)) return;
  const [param] = value.parameters;
  return param !== undefined &&
    value.modifiers === undefined &&
    value.type === undefined &&
    value.typeParameters === undefined &&
    value.parameters.length === 1 &&
    isIdentifier(param.name) &&
    param.type === undefined &&
    param.initializer === undefined &&
    param.dotDotDotToken === undefined &&
    param.questionToken === undefined &&
    param.modifiers === undefined
    ? { param: param.name.text, body: unwrapped(value.body) }
    : undefined;
}

/** Calls are read directly on the known array (no optional calls, type arguments or thisArg). */
function arrayCallback(value: Expression, method: string) {
  if (
    !isCallExpression(value) ||
    value.questionDotToken !== undefined ||
    value.typeArguments !== undefined ||
    value.arguments.length !== 1
  )
    return;
  const callee = value.expression;
  if (
    !isPropertyAccessExpression(callee) ||
    callee.questionDotToken !== undefined ||
    !isIdentifier(callee.expression) ||
    !named(callee.name, method)
  )
    return;
  const mapper = callback(value.arguments[0]);
  return mapper === undefined ? undefined : { ...mapper, receiver: callee.expression };
}

function member(value: Expression | undefined, receiver: string): boolean {
  return (
    value !== undefined &&
    isPropertyAccessExpression(value) &&
    value.questionDotToken === undefined &&
    isIdentifier(value.name) &&
    named(value.expression, receiver)
  );
}

function expression(node: Node | undefined): Expression | undefined {
  return node !== undefined &&
    isJsxExpression(node) &&
    node.dotDotDotToken === undefined &&
    node.expression !== undefined
    ? unwrapped(node.expression)
    : undefined;
}

/** A keyed host row displays an own read from the same callback parameter. */
function keyedRows(list: JsxElement): Identifier | undefined {
  const [child, ...others] = list.children.filter((item) => isRenderedChild(item));
  const value = expression(child);
  if (value === undefined || others.length > 0) return undefined;
  const map = arrayCallback(value, 'map');
  if (map === undefined || !isJsxElement(map.body)) return undefined;
  const tag = map.body.openingElement;
  const [key, ...extra] = tag.attributes.properties;
  const [text, ...rest] = map.body.children.filter((item) => isRenderedChild(item));
  return key !== undefined &&
    tag.typeArguments === undefined &&
    extra.length === 0 &&
    rest.length === 0 &&
    named(tag.tagName, 'li') &&
    isJsxAttribute(key) &&
    named(key.name, 'key') &&
    member(expression(key.initializer), map.param) &&
    member(expression(text), map.param)
    ? map.receiver
    : undefined;
}

function checksEvent(value: Expression | undefined, setter: string): boolean {
  const change = callback(value);
  if (change === undefined || !isCallExpression(change.body)) return false;
  const call = change.body;
  const [checked] = call.arguments;
  return (
    named(call.expression, setter) &&
    call.questionDotToken === undefined &&
    call.typeArguments === undefined &&
    call.arguments.length === 1 &&
    checked !== undefined &&
    isPropertyAccessExpression(checked) &&
    checked.questionDotToken === undefined &&
    named(checked.name, 'checked') &&
    isPropertyAccessExpression(checked.expression) &&
    named(checked.expression.name, 'currentTarget') &&
    member(checked.expression, change.param)
  );
}

const CHECKBOX_ATTRIBUTES = 3;

/** Only the label, its native checkbox and static text remain ahead of the list. */
function filterLabel(label: JsxElement, flag: string, setter: string): boolean {
  if (literalTagName(label) !== 'label') return false;
  const children = label.children.filter((child) => !isJsxText(child) && isRenderedChild(child));
  const [input] = children;
  if (
    input === undefined ||
    children.length !== 1 ||
    !isJsxSelfClosingElement(input) ||
    !named(input.tagName, 'input') ||
    input.typeArguments !== undefined
  )
    return false;
  const attrs = new Map(
    input.attributes.properties.flatMap((attr) => {
      return isJsxAttribute(attr) && isIdentifier(attr.name)
        ? [[attr.name.text, attr.initializer] as const]
        : [];
    }),
  );
  const type = attrs.get('type');
  return (
    input.attributes.properties.length === CHECKBOX_ATTRIBUTES &&
    type !== undefined &&
    isStringLiteral(type) &&
    type.text === 'checkbox' &&
    named(expression(attrs.get('checked')), flag) &&
    checksEvent(expression(attrs.get('onChange')), setter)
  );
}

/** The filter and map operate on the array or tuple read by the authority. */
function knownArray(input: Expression): boolean {
  const checked = framedChecked(input);
  if (checked === undefined) return false;
  const type = checked.checker.getTypeAtLocation(checked.node);
  const types = type.isUnionType() ? type.getTypes() : [type];
  return types.every(
    (part) => checked.checker.isArrayType(part) || checked.checker.isTupleType(part),
  );
}

/** One setterless authority value and one browser-local boolean. */
function filterStates(component: Component, sides: Sides) {
  const [all, flag] = component.states;
  const [evaluated] = sides.evaluated;
  if (
    component.states.length !== 2 ||
    all?.kind !== 'state' ||
    all.setter !== undefined ||
    evaluated?.state !== all ||
    sides.evaluated.length !== 1 ||
    flag?.kind !== 'state' ||
    !sides.local.has(flag) ||
    flag.setter === undefined ||
    flag.input.kind !== SyntaxKind.FalseKeyword ||
    sides.slots.length > 0 ||
    sides.sites.length > 0
  )
    return;
  return { all, flag, setter: flag.setter.text };
}

interface FilterOwner {
  readonly component: Component;
  readonly flag: StateDeclaration;
  readonly statements: Set<number>;
}

/** A read claims its preceding browser const, whose whole statement moves with the filter. */
function claimConstant(
  read: Identifier,
  owner: FilterOwner,
  allowedType?: SyntaxKind.StringKeyword,
): Expression | undefined {
  const binding = owner.component.names.get(read.text);
  if (binding?.kind !== 'constant') return undefined;
  const declaration = binding.declaration;
  const statement = declaration.parent.parent;
  if (
    !isVariableStatement(statement) ||
    statement.declarationList.declarations.length !== 1 ||
    !isIdentifier(declaration.name) ||
    (declaration.type !== undefined && declaration.type.kind !== allowedType) ||
    declaration.initializer === undefined ||
    statement.pos < owner.flag.statement.end ||
    statement.end > read.pos
  )
    return undefined;
  owner.statements.add(statement.pos);
  return unwrapped(declaration.initializer);
}

/** The map's receiver is the filter that selects rows from the parent's only input. */
function shownArray(read: Identifier, all: string, owner: FilterOwner): boolean {
  const condition = claimConstant(read, owner);
  if (
    condition === undefined ||
    !isConditionalExpression(condition) ||
    !named(condition.condition, owner.flag.value.text) ||
    !named(condition.whenFalse, all)
  )
    return false;
  const filter = arrayCallback(condition.whenTrue, 'filter');
  return (
    filter !== undefined &&
    named(filter.receiver, all) &&
    isPrefixUnaryExpression(filter.body) &&
    filter.body.operator === SyntaxKind.ExclamationToken &&
    member(filter.body.operand, filter.param)
  );
}

/** A list class can read the local flag through any number of earlier string aliases. */
function localClass(value: Expression | undefined, owner: FilterOwner): boolean {
  let current = value;
  while (current !== undefined && isIdentifier(current)) {
    current = claimConstant(current, owner, SyntaxKind.StringKeyword);
  }
  return (
    current !== undefined &&
    isConditionalExpression(current) &&
    named(unwrapped(current.condition), owner.flag.value.text) &&
    isStringLiteral(unwrapped(current.whenTrue)) &&
    isStringLiteral(unwrapped(current.whenFalse))
  );
}

function listAttributes(list: JsxElement, owner: FilterOwner): boolean {
  const tag = list.openingElement;
  return (
    named(tag.tagName, 'ul') &&
    tag.typeArguments === undefined &&
    tag.attributes.properties.every((attr) => {
      return (
        literalAttribute(attr) ||
        (isJsxAttribute(attr) &&
          named(attr.name, 'className') &&
          localClass(expression(attr.initializer), owner))
      );
    })
  );
}

/** The parent reads the array; the private child owns the local hook and all its JSX consumers. */
export function filteredList(
  component: Component,
  sides: Sides,
  children: readonly JsxChild[],
): FilteredList | undefined {
  const states = filterStates(component, sides);
  if (states === undefined) return undefined;
  const { all, flag, setter } = states;
  const owner = { component, flag, statements: new Set([flag.statement.pos]) };
  const [label, list, ...rest] = children.filter((child) => isRenderedChild(child));
  if (
    label === undefined ||
    list === undefined ||
    rest.length > 0 ||
    !isJsxElement(label) ||
    !filterLabel(label, flag.value.text, setter) ||
    !isJsxElement(list) ||
    !listAttributes(list, owner)
  )
    return undefined;
  const rows = keyedRows(list);
  if (
    rows === undefined ||
    !shownArray(rows, all.value.text, owner) ||
    component.constants.some((statement) => !owner.statements.has(statement.pos)) ||
    !knownArray(all.input)
  )
    return undefined;
  const name = privateClientName(component, 'FilterControls');
  return name === undefined ? undefined : { name, childStatements: owner.statements };
}
