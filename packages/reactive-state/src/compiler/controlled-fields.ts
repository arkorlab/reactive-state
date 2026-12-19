/** A pair of controlled fields that can keep their subscriptions together under a reactive host. */
import {
  type Expression,
  type Identifier,
  isArrowFunction,
  isCallExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxSelfClosingElement,
  isJsxText,
  isPropertyAccessExpression,
  isStringLiteral,
  type JsxAttributeLike,
  type JsxElement,
  type JsxSelfClosingElement,
  type VariableStatement,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import { isIntrinsicTag, isRenderedChild } from './jsx.ts';
import { canBindField } from './server-inputs.ts';
import type { Sides } from './sides.ts';
import type { StateDeclaration } from './statements.ts';

export interface ControlledFields {
  readonly kind: 'fields';
  readonly root: JsxElement;
  readonly heading: JsxElement;
  readonly saved: ControlReads;
  readonly draft: VariableStatement;
}

interface ControlReads {
  readonly state: StateDeclaration;
  readonly value: Identifier;
  readonly setter: Identifier;
}

interface FieldReads {
  readonly saved: ControlReads;
  readonly draft: ControlReads;
  readonly owner: Identifier;
}

/** The exact browser read for this declaration, with no type or other use crossing the cut. */
function onlyRead(name: Identifier | undefined, sides: Sides): Identifier | undefined {
  if (name === undefined || sides.browser.types.has(name.text)) return undefined;
  const uses = sides.browser.values.get(name.text);
  return uses?.length === 1 ? uses[0] : undefined;
}

function controlReads(state: StateDeclaration, sides: Sides): ControlReads | undefined {
  const value = onlyRead(state.value, sides);
  const setter = onlyRead(state.setter, sides);
  return value === undefined || setter === undefined ? undefined : { state, value, setter };
}

/** One authority input and one literal draft precede the read-only subscription on the host. */
function fieldReads(component: Component, sides: Sides): FieldReads | undefined {
  const [saved, draft, owner, ...extra] = component.states;
  if (
    saved?.kind !== 'state' ||
    draft?.kind !== 'state' ||
    owner?.kind !== 'state' ||
    extra.length > 0
  )
    return undefined;
  const [field, host] = sides.evaluated;
  if (
    field?.state !== saved ||
    !canBindField(field) ||
    host?.state !== owner ||
    owner.setter !== undefined ||
    !sides.local.has(draft) ||
    !isStringLiteral(draft.input) ||
    component.states.some((state) => {
      return (
        state.call.typeArguments !== undefined ||
        /@ts-(?:expect-error|ignore)/u.test(state.statement.getFullText())
      );
    })
  )
    return undefined;
  const savedReads = controlReads(saved, sides);
  const draftReads = controlReads(draft, sides);
  const retained = onlyRead(owner.value, sides);
  if (savedReads === undefined || draftReads === undefined || retained === undefined)
    return undefined;
  return {
    saved: savedReads,
    draft: draftReads,
    owner: retained,
  };
}

export function literalAttribute(attr: JsxAttributeLike): boolean {
  if (
    !isJsxAttribute(attr) ||
    !isIdentifier(attr.name) ||
    attr.initializer === undefined ||
    !isStringLiteral(attr.initializer)
  )
    return false;
  const name = attr.name.text;
  return ['className', 'id', 'role', 'title'].includes(name) || /^(?:data|aria)-/u.test(name);
}

export function expressionOf(attr: JsxAttributeLike): Expression | undefined {
  return isJsxAttribute(attr) &&
    attr.initializer !== undefined &&
    isJsxExpression(attr.initializer) &&
    attr.initializer.dotDotDotToken === undefined
    ? attr.initializer.expression
    : undefined;
}

/** The only dynamic host attribute is the retained subscription itself. */
function ownerHost(root: JsxElement, owner: Identifier): boolean {
  const tag = root.openingElement;
  if (
    !isIdentifier(tag.tagName) ||
    !['article', 'div', 'section'].includes(tag.tagName.text) ||
    tag.typeArguments !== undefined
  )
    return false;
  const dynamic = tag.attributes.properties.filter((attr) => !literalAttribute(attr));
  const [attribute] = dynamic;
  return (
    dynamic.length === 1 &&
    attribute !== undefined &&
    isJsxAttribute(attribute) &&
    isIdentifier(attribute.name) &&
    attribute.name.text.startsWith('data-') &&
    expressionOf(attribute) === owner
  );
}

function literalTag(element: JsxElement, names: RegExp): boolean {
  const tag = element.openingElement;
  return (
    isIdentifier(tag.tagName) &&
    names.test(tag.tagName.text) &&
    tag.typeArguments === undefined &&
    tag.attributes.properties.every((attr) => literalAttribute(attr))
  );
}

function valueOfEvent(value: Expression, event: Identifier): boolean {
  if (
    !isPropertyAccessExpression(value) ||
    value.questionDotToken !== undefined ||
    value.name.text !== 'value'
  )
    return false;
  const target = value.expression;
  return (
    isPropertyAccessExpression(target) &&
    target.questionDotToken === undefined &&
    target.name.text === 'currentTarget' &&
    isIdentifier(target.expression) &&
    target.expression.text === event.text
  );
}

/** The native change handler forwards only the value of its own event to the draft setter. */
function setsDraft(change: Expression, setter: Identifier): boolean {
  if (
    !isArrowFunction(change) ||
    change.modifiers !== undefined ||
    change.typeParameters !== undefined ||
    change.type !== undefined ||
    change.parameters.length !== 1
  )
    return false;
  const [event] = change.parameters;
  if (event === undefined || !isIdentifier(event.name) || event.getText() !== event.name.getText())
    return false;
  const call = change.body;
  if (
    !isCallExpression(call) ||
    call.expression !== setter ||
    call.questionDotToken !== undefined ||
    call.typeArguments !== undefined ||
    call.arguments.length !== 1
  )
    return false;
  const [value] = call.arguments;
  return value !== undefined && valueOfEvent(value, event.name);
}

function controlProps(
  element: JsxSelfClosingElement,
  reads: ControlReads,
  native: boolean,
): boolean {
  if (element.typeArguments !== undefined) return false;
  const dynamic = element.attributes.properties.filter((attr) => !literalAttribute(attr));
  if (dynamic.length !== 2) return false;
  const prop = (name: string): Expression | undefined => {
    const attr = dynamic.find(
      (item) => isJsxAttribute(item) && isIdentifier(item.name) && item.name.text === name,
    );
    return attr === undefined ? undefined : expressionOf(attr);
  };
  const change = prop('onChange');
  return (
    prop('value') === reads.value &&
    change !== undefined &&
    (native ? setsDraft(change, reads.setter) : change === reads.setter)
  );
}

/** The imported control keeps its props, closures and any internal hooks in their original position. */
export function importedControl(element: JsxSelfClosingElement, component: Component): boolean {
  if (!isIdentifier(element.tagName) || isIntrinsicTag(element.tagName.text)) return false;
  const name = component.names.get(element.tagName.text);
  return (
    name?.kind === 'import' &&
    name.binding.module.target.kind === 'client' &&
    name.binding.form !== 'namespace' &&
    !name.binding.typeOnly
  );
}

function draftControl(label: JsxElement, draft: ControlReads): boolean {
  if (!literalTag(label, /^label$/u)) return false;
  const elements = label.children.filter((child) => !isJsxText(child));
  const [control] = elements;
  return (
    elements.length === 1 &&
    control !== undefined &&
    isJsxSelfClosingElement(control) &&
    isIdentifier(control.tagName) &&
    control.tagName.text === 'textarea' &&
    controlProps(control, draft, true)
  );
}

/** The private child restores every original JSX sibling slot, including the heading the parent supplies. */
export function controlledFields(
  root: JsxElement,
  component: Component,
  sides: Sides,
): ControlledFields | undefined {
  if (sides.slots.length > 0 || sides.sites.length > 0 || component.constants.length > 0)
    return undefined;
  const reads = fieldReads(component, sides);
  if (reads === undefined || !ownerHost(root, reads.owner)) return undefined;
  const visible = root.children.filter((child) => isRenderedChild(child));
  const [heading, control, label, ...extra] = visible;
  if (
    heading === undefined ||
    !isJsxElement(heading) ||
    !literalTag(heading, /^h[1-6]$/u) ||
    !heading.children.every((child) => isJsxText(child)) ||
    heading.children.every((child) => !isRenderedChild(child))
  )
    return undefined;
  if (
    control === undefined ||
    !isJsxSelfClosingElement(control) ||
    !importedControl(control, component) ||
    !controlProps(control, reads.saved, false)
  )
    return undefined;
  if (
    label === undefined ||
    !isJsxElement(label) ||
    !draftControl(label, reads.draft) ||
    extra.length > 0
  )
    return undefined;
  return { kind: 'fields', root, heading, saved: reads.saved, draft: reads.draft.state.statement };
}
