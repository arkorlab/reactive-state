import {
  type ArrayBindingElement,
  type ArrowFunction,
  type Expression,
  type Identifier,
  isArrayBindingPattern,
  isArrowFunction,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCallExpression,
  isConditionalExpression,
  isExpressionStatement,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxText,
  isNumericLiteral,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isStringLiteral,
  isVariableStatement,
  type JsxAttributeLike,
  type JsxChild,
  type JsxElement,
  type JsxSelfClosingElement,
  type Node,
  SyntaxKind,
  type VariableDeclaration,
  type VariableStatement,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { namesHook } from './browser-only.ts';
import type { ComponentDependencies } from './component-dependencies.ts';
import { partition } from './control-owners.ts';
import { retainedClientProps, type TextProp } from './jsx-text-props.ts';
import { unwrapped } from './page-shape.ts';
import type { Reads } from './sides.ts';
import { propType } from './types.ts';
import { writtenIn } from './writes.ts';

type Element = JsxElement | JsxSelfClosingElement;

interface ScalarProp {
  readonly name: string;
  readonly local: string;
  readonly type: 'string' | 'number' | 'boolean';
}

export type ControlProp = ScalarProp & { readonly key: string };

export interface IndependentControl {
  readonly element: Element;
  readonly props: readonly ControlProp[];
  readonly statements: readonly VariableStatement[];
}

export interface IndependentControls {
  readonly kind: 'independent';
  readonly controls: readonly IndependentControl[];
  readonly slots?: readonly { readonly child: JsxChild; readonly name: string }[];
}

type Binding =
  | { readonly kind: 'setter'; readonly source: VariableStatement }
  | { readonly kind: 'value' | 'handler' | 'prop' };

type Bindings = ReadonlyMap<string, Binding>;

const STATE = new Set(['useState']);
const OPERATORS = new Set([
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
  SyntaxKind.MinusToken,
  SyntaxKind.PlusToken,
]);

function primitive(value: Expression): boolean {
  if (isPrefixUnaryExpression(value)) {
    return value.operator === SyntaxKind.MinusToken && isNumericLiteral(value.operand);
  }
  return (
    isStringLiteral(value) ||
    isNumericLiteral(value) ||
    value.kind === SyntaxKind.TrueKeyword ||
    value.kind === SyntaxKind.FalseKeyword
  );
}

/** A forwarded prop, read directly or under a preceding const that names the same value. */
function readsProp(value: Expression, bindings: Bindings): boolean {
  return isIdentifier(value) && bindings.get(value.text)?.kind === 'prop';
}

/** Values stay primitive from the initial state through every admitted setter call. */
function scalar(expression: Expression, bindings: Bindings, parameter?: string): boolean {
  let value = expression;
  while (isParenthesizedExpression(value)) value = value.expression;
  if (primitive(value)) return true;
  if (isIdentifier(value)) {
    const kind = bindings.get(value.text)?.kind;
    return value.text === parameter || kind === 'value' || kind === 'prop';
  }
  if (isConditionalExpression(value)) {
    return [value.condition, value.whenTrue, value.whenFalse].every((part) =>
      scalar(part, bindings, parameter),
    );
  }
  if (isPrefixUnaryExpression(value)) {
    return (
      value.operator === SyntaxKind.ExclamationToken && scalar(value.operand, bindings, parameter)
    );
  }
  if (isBinaryExpression(value)) {
    return (
      OPERATORS.has(value.operatorToken.kind) &&
      scalar(value.left, bindings, parameter) &&
      scalar(value.right, bindings, parameter)
    );
  }
  return false;
}

/** No erased annotation may refer to a declaration that would move to the other function. */
function plainArrow(value: Expression): value is ArrowFunction {
  return (
    isArrowFunction(value) &&
    value.type === undefined &&
    value.typeParameters === undefined &&
    value.modifiers === undefined
  );
}

function update(value: Expression, bindings: Bindings): boolean {
  if (!plainArrow(value)) return scalar(value, bindings);
  const [parameter] = value.parameters;
  return (
    value.parameters.length === 1 &&
    parameter !== undefined &&
    isIdentifier(parameter.name) &&
    parameter.initializer === undefined &&
    parameter.dotDotDotToken === undefined &&
    parameter.questionToken === undefined &&
    parameter.type === undefined &&
    parameter.modifiers === undefined &&
    !isBlock(value.body) &&
    scalar(value.body, bindings, parameter.name.text)
  );
}

/** An event can call only a local state setter, with a primitive or a pure functional update. */
function setterArgument(value: Expression, bindings: Bindings): Expression | undefined {
  if (!plainArrow(value) || value.parameters.length > 0) return undefined;
  let body: Expression;
  if (isBlock(value.body)) {
    const [only] = value.body.statements;
    if (only === undefined || value.body.statements.length !== 1 || !isExpressionStatement(only))
      return undefined;
    body = only.expression;
  } else {
    body = value.body;
  }
  if (
    !isCallExpression(body) ||
    !isIdentifier(body.expression) ||
    body.typeArguments !== undefined ||
    body.questionDotToken !== undefined
  )
    return undefined;
  const [argument] = body.arguments;
  return bindings.get(body.expression.text)?.kind === 'setter' && body.arguments.length === 1
    ? argument
    : undefined;
}

function eventHandler(value: Expression, bindings: Bindings): boolean {
  if (isIdentifier(value)) return bindings.get(value.text)?.kind === 'handler';
  const argument = setterArgument(value, bindings);
  return argument !== undefined && update(argument, bindings);
}

function tupleMember(item: ArrayBindingElement): string | undefined {
  if (
    !isBindingElement(item) ||
    item.name === undefined ||
    !isIdentifier(item.name) ||
    item.initializer !== undefined ||
    item.propertyName !== undefined ||
    item.dotDotDotToken !== undefined
  )
    return undefined;
  return item.name.text;
}

/** Both members belong to one native hook or an already resolved browser-local framework hook. */
export function stateNames(
  declaration: VariableDeclaration,
  value: Expression,
  reactive: boolean,
  bindings: Bindings,
): readonly [string, string] | undefined {
  const { name } = declaration;
  if (!isArrayBindingPattern(name) || name.elements.length !== 2 || !isCallExpression(value))
    return undefined;
  const callee = value.expression;
  if (
    (!isIdentifier(callee) &&
      !(
        isPropertyAccessExpression(callee) &&
        isIdentifier(callee.expression) &&
        callee.questionDotToken === undefined
      )) ||
    (!reactive && !namesHook(callee, STATE)) ||
    value.typeArguments !== undefined ||
    value.questionDotToken !== undefined
  )
    return undefined;
  const [initial] = value.arguments;
  if (initial === undefined || value.arguments.length !== 1) return undefined;
  if (!primitive(initial) && !readsProp(initial, bindings)) return undefined;
  const [state, setter] = name.elements.map((item) => tupleMember(item));
  if (state === undefined || setter === undefined) return undefined;
  return [state, setter];
}

interface Locals {
  readonly bindings: Map<string, Binding>;
  readonly statements: readonly VariableStatement[];
  readonly hooks: Set<VariableStatement>;
}

function record(statement: VariableStatement, locals: Locals, reactive: boolean): boolean {
  const [declaration] = statement.declarationList.declarations;
  if (
    statement.declarationList.declarations.length !== 1 ||
    declaration?.initializer === undefined ||
    declaration.type !== undefined ||
    declaration.exclamationToken !== undefined
  )
    return false;
  const value = declaration.initializer;
  const state = stateNames(declaration, value, reactive, locals.bindings);
  if (state !== undefined) {
    locals.hooks.add(statement);
    locals.bindings.set(state[0], { kind: 'value' });
    locals.bindings.set(state[1], { kind: 'setter', source: statement });
    return true;
  }
  if (!isIdentifier(declaration.name)) return false;
  const isValue = scalar(value, locals.bindings);
  if (!isValue && !eventHandler(value, locals.bindings)) return false;
  const valueKind = readsProp(value, locals.bindings) ? 'prop' : 'value';
  locals.bindings.set(declaration.name.text, {
    kind: isValue ? valueKind : 'handler',
  });
  return true;
}

const ATTRIBUTES = new Set(['className', 'disabled', 'id', 'name', 'title', 'type', 'value']);

function safeAttribute(attribute: JsxAttributeLike, bindings: Bindings): boolean {
  if (!isJsxAttribute(attribute) || !isIdentifier(attribute.name)) return false;
  const { initializer, name } = attribute;
  const expression =
    initializer !== undefined &&
    isJsxExpression(initializer) &&
    initializer.dotDotDotToken === undefined
      ? initializer.expression
      : undefined;
  if (name.text === 'onClick' || name.text === 'onChange') {
    return expression !== undefined && eventHandler(expression, bindings);
  }
  if (
    !ATTRIBUTES.has(name.text) &&
    !name.text.startsWith('aria-') &&
    !name.text.startsWith('data-')
  )
    return false;
  return (
    initializer === undefined ||
    isStringLiteral(initializer) ||
    (expression !== undefined && scalar(expression, bindings))
  );
}

function control(element: Element, bindings: Bindings): boolean {
  const tag = isJsxElement(element) ? element.openingElement : element;
  // An input can rely on its sibling's update to restore its value or checked state after a reset.
  if (
    !isIdentifier(tag.tagName) ||
    tag.tagName.text !== 'button' ||
    tag.typeArguments !== undefined
  )
    return false;
  if (tag.attributes.properties.some((attribute) => !safeAttribute(attribute, bindings)))
    return false;
  return (
    !isJsxElement(element) ||
    element.children.every((child) => {
      return (
        isJsxText(child) ||
        (isJsxExpression(child) &&
          child.dotDotDotToken === undefined &&
          (child.expression === undefined || scalar(child.expression, bindings)))
      );
    })
  );
}

export interface ButtonState {
  readonly statement: VariableStatement;
  readonly value: string;
  readonly setter: string;
}

/** A button whose single event updates only this state. A disclosure must keep its guard boolean. */
export function stateButton(
  element: JsxElement,
  state: ButtonState,
  booleanUpdates: boolean,
): boolean {
  const bindings: Bindings = new Map([
    [state.setter, { kind: 'setter', source: state.statement }],
    [state.value, { kind: 'value' }],
  ]);
  if (!control(element, bindings)) return false;
  const events = element.openingElement.attributes.properties.filter(
    (attr) => isJsxAttribute(attr) && isIdentifier(attr.name) && attr.name.text.startsWith('on'),
  );
  const [click] = events;
  if (
    click === undefined ||
    events.length !== 1 ||
    !isJsxAttribute(click) ||
    !isIdentifier(click.name) ||
    click.name.text !== 'onClick' ||
    click.initializer === undefined ||
    !isJsxExpression(click.initializer) ||
    click.initializer.expression === undefined
  )
    return false;
  if (!booleanUpdates) return true;
  const arg = setterArgument(click.initializer.expression, bindings);
  if (arg === undefined) return false;
  const value = plainArrow(arg) ? arg.body : arg;
  if (isBlock(value)) return false;
  const result = unwrapped(value);
  return (
    result.kind === SyntaxKind.TrueKeyword ||
    result.kind === SyntaxKind.FalseKeyword ||
    (isPrefixUnaryExpression(result) && result.operator === SyntaxKind.ExclamationToken)
  );
}

/** A primitive prop already forwarded under one unchanged authority key. */
export function scalarClientProp(
  component: Component,
  prop: Component['props'][number],
): ScalarProp | undefined {
  const { name } = prop;
  const local = prop.local.text;
  const type = propType(component.propsType, name, component);
  if (
    (type !== 'string' && type !== 'number' && type !== 'boolean') ||
    prop.node ||
    Object.hasOwn(Object.prototype, name) ||
    component.inferredBooleanProps?.has(local) === true ||
    component.props.some((other) => other !== prop && other.name === name) ||
    writtenIn(component).has(local)
  )
    return undefined;
  return { name, local, type };
}

/** Only primitive props already forwarded under a single authority key can be leaves of the graph. */
function controlProps(
  component: Component,
  browser: Reads,
  moved: readonly TextProp[],
): ReadonlyMap<Identifier, ScalarProp> | undefined {
  if (component.props.some((prop) => browser.types.has(prop.local.text))) return undefined;
  const props = new Map<Identifier, ScalarProp>();
  for (const prop of retainedClientProps(component, browser, moved).values) {
    const input = scalarClientProp(component, prop);
    if (input === undefined) return undefined;
    props.set(prop.local, input);
  }
  return props;
}

/** The scalar declarations and local hooks whose evaluation can be moved between client owners. */
function localBindings(
  component: Component,
  props: Iterable<ScalarProp>,
  reactive: ReadonlySet<VariableStatement>,
): Locals | undefined {
  const constants = new Set(component.constants);
  const statements = component.declaration.body?.statements.filter(
    (statement): statement is VariableStatement =>
      isVariableStatement(statement) && (reactive.has(statement) || constants.has(statement)),
  );
  if (statements?.length !== reactive.size + constants.size) return undefined;
  const locals: Locals = { bindings: new Map(), statements, hooks: new Set() };
  for (const prop of props) locals.bindings.set(prop.local, { kind: 'prop' });
  if (
    statements.some((statement) => {
      return (
        /@ts-(?:expect-error|ignore)/u.test(statement.getFullText(component.sourceFile)) ||
        !record(statement, locals, reactive.has(statement))
      );
    })
  )
    return undefined;
  return locals;
}

interface LocalRenderProof {
  readonly setters: ReadonlyMap<Node, VariableStatement>;
  readonly hooks: ReadonlySet<VariableStatement>;
  readonly statements: ReadonlySet<VariableStatement>;
  readonly attribute: (attribute: JsxAttributeLike) => boolean;
  readonly scalar: (value: Expression) => boolean;
}

/** A reorderable render uses local hooks and primitive computations only, including event captures. */
export function localRenderProof(
  component: Component,
  authoritySeeds: readonly ScalarProp[],
): LocalRenderProof | undefined {
  const reactive = new Set(component.states.map((state) => state.statement));
  const locals = localBindings(component, authoritySeeds, reactive);
  if (locals === undefined || locals.hooks.size < 2) return undefined;
  const setters = new Map<Node, VariableStatement>();
  for (const name of component.declaring) {
    const binding = isIdentifier(name) ? locals.bindings.get(name.text) : undefined;
    if (binding?.kind === 'setter') setters.set(name, binding.source);
  }
  return {
    hooks: locals.hooks,
    setters,
    statements: new Set(locals.statements),
    attribute: (attribute) => safeAttribute(attribute, locals.bindings),
    scalar: (value) => scalar(value, locals.bindings),
  };
}

interface PublicRenderProof extends Pick<LocalRenderProof, 'attribute' | 'scalar'> {
  readonly sources: ReadonlySet<Node>;
  readonly owners: (
    elements: readonly Element[],
    buttonsOnly?: boolean,
  ) => IndependentControls | undefined;
}

/** The same declaration and event proof used by independent buttons, for complete host regions. */
export function publicRenderProof(
  component: Component,
  browser: Reads,
  getGraph: () => ComponentDependencies,
  moved: readonly TextProp[] = [],
): PublicRenderProof | undefined {
  const props = controlProps(component, browser, moved);
  if (props === undefined) return undefined;
  const reactive = new Set(component.states.map((state) => state.statement));
  const locals = localBindings(component, props.values(), reactive);
  if (locals === undefined || locals.hooks.size === 0) return undefined;
  const sources = new Set<Node>(locals.statements);
  for (const prop of props.keys()) sources.add(prop);
  return {
    sources,
    attribute: (attribute) => safeAttribute(attribute, locals.bindings),
    scalar: (value) => scalar(value, locals.bindings),
    owners: (elements, buttonsOnly) => {
      if (
        buttonsOnly === true &&
        (locals.hooks.size !== elements.length ||
          elements.some((item) => !control(item, locals.bindings)))
      )
        return;
      return partition(locals, elements, props, { reactive, getGraph, sources });
    },
  };
}

/** Keep each button with its own declarations and the scalar inputs it reads. */
export function independentControls(
  component: Component,
  elements: readonly Element[],
  browser: Reads,
  options: {
    readonly getGraph: () => ComponentDependencies;
    readonly moved?: readonly TextProp[] | undefined;
  },
): IndependentControls | undefined {
  return publicRenderProof(component, browser, options.getGraph, options.moved)?.owners(
    elements,
    true,
  );
}
