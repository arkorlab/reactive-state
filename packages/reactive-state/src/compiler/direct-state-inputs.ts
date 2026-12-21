/**
 * Generated field owners can receive the state map. An editor with a local disclosure and a row
 * with a private read-only tail also receive their retained props. An observable argument stays whole.
 */
import {
  type ArrowFunction,
  type Expression,
  isArrowFunction,
  isCallExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxExpression,
  isJsxFragment,
  isJsxSelfClosingElement,
  isNumericLiteral,
  isPropertyAccessExpression,
  isStringLiteral,
  type JsxAttributeValue,
  type JsxChild,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import type { ClientExtraction, PrivateClient } from './client-subtree.ts';
import { readsNamedBinding, retainedClientProps, retainsProps } from './jsx-text-props.ts';
import { isRenderedChild } from './jsx.ts';
import { unwrapped } from './page-shape.ts';
import type { ReadOnlyTail } from './read-only-tail.ts';
import { canBindField } from './server-inputs.ts';
import type { Sides } from './sides.ts';

type Field = 'checked' | 'value';

/** Only the bound field and its change handler may have nonliteral attributes. */
function inputAttributes(child: JsxChild): ReadonlyMap<string, JsxAttributeValue> | undefined {
  if (
    !isJsxSelfClosingElement(child) ||
    !isIdentifier(child.tagName) ||
    child.tagName.text !== 'input' ||
    child.typeArguments !== undefined
  )
    return undefined;
  const result = new Map<string, JsxAttributeValue>();
  for (const prop of child.attributes.properties) {
    if (!isJsxAttribute(prop) || !isIdentifier(prop.name) || prop.initializer === undefined)
      return undefined;
    const name = prop.name.text;
    if (result.has(name) || !inputAttribute(name, prop.initializer)) return undefined;
    result.set(name, prop.initializer);
  }
  return result;
}

function expression(value: JsxAttributeValue | undefined): Expression | undefined {
  return value !== undefined && isJsxExpression(value) && value.dotDotDotToken === undefined
    ? value.expression
    : undefined;
}

function inputAttribute(name: string, value: JsxAttributeValue): boolean {
  if (name === 'checked' || name === 'value' || name === 'onChange') return true;
  if (name === 'maxLength') {
    const limit = expression(value);
    return limit !== undefined && isNumericLiteral(limit);
  }
  return (
    (name === 'type' || name === 'className' || name === 'aria-label') && isStringLiteral(value)
  );
}

/** The sole event argument supplies exactly event.currentTarget.checked or event.currentTarget.value. */
function fromCurrentTarget(value: Expression, event: string, field: Field): boolean {
  if (
    !isPropertyAccessExpression(value) ||
    value.questionDotToken !== undefined ||
    value.name.text !== field
  )
    return false;
  const target = value.expression;
  return (
    isPropertyAccessExpression(target) &&
    target.questionDotToken === undefined &&
    target.name.text === 'currentTarget' &&
    isIdentifier(target.expression) &&
    target.expression.text === event
  );
}

function eventName(handler: ArrowFunction): string | undefined {
  const [event] = handler.parameters;
  return event !== undefined &&
    handler.parameters.length === 1 &&
    isIdentifier(event.name) &&
    event.initializer === undefined &&
    event.dotDotDotToken === undefined &&
    event.questionToken === undefined &&
    event.type === undefined &&
    event.modifiers === undefined
    ? event.name.text
    : undefined;
}

/** An unannotated unary arrow that calls the bound state's own setter. */
function handlesChange(handler: Expression | undefined, setter: string, field: Field): boolean {
  if (
    handler === undefined ||
    !isArrowFunction(handler) ||
    handler.type !== undefined ||
    handler.typeParameters !== undefined ||
    handler.modifiers !== undefined
  )
    return false;
  const event = eventName(handler);
  const call = handler.body;
  if (
    event === undefined ||
    event === setter ||
    !isCallExpression(call) ||
    call.questionDotToken !== undefined ||
    call.typeArguments !== undefined ||
    !isIdentifier(call.expression) ||
    call.expression.text !== setter ||
    call.arguments.length !== 1
  )
    return false;
  const [argument] = call.arguments;
  return argument !== undefined && fromCurrentTarget(argument, event, field);
}

function inputField(attributes: ReadonlyMap<string, JsxAttributeValue>): Field | undefined {
  const type = attributes.get('type');
  if (attributes.has('checked'))
    return type !== undefined &&
      isStringLiteral(type) &&
      type.text === 'checkbox' &&
      !attributes.has('value')
      ? 'checked'
      : undefined;
  return type === undefined || (isStringLiteral(type) && type.text === 'text')
    ? 'value'
    : undefined;
}

/** The directly evaluated state a control both displays and changes. */
function control(child: JsxChild, sides: Sides): { field: Field; state: string } | undefined {
  const attributes = inputAttributes(child);
  if (attributes === undefined) return undefined;
  const field = inputField(attributes);
  if (field === undefined) return undefined;
  const value = expression(attributes.get(field));
  if (value === undefined || !isIdentifier(value)) return undefined;
  const entry = sides.evaluated.find(({ key }) => key === value.text);
  if (entry === undefined || !canBindField(entry) || entry.state.kind !== 'state') return undefined;
  const { state } = entry;
  if (
    state.value.text !== value.text ||
    state.setter === undefined ||
    !handlesChange(expression(attributes.get('onChange')), state.setter.text, field)
  )
    return undefined;
  return { field, state: value.text };
}

/** A complete input pair can keep its component and receive its authority state map directly. */
function boundInputPair(component: Component, sides: Sides): boolean {
  return (
    component.render?.exits.every((returned) => {
      if (
        returned.expression === undefined ||
        component.states.length !== 2 ||
        sides.evaluated.length !== 2 ||
        sides.sites.length > 0 ||
        sides.slots.length > 0 ||
        component.constants.length > 0
      )
        return false;
      const root = unwrapped(returned.expression);
      if (!isJsxFragment(root)) return false;
      const children = root.children.filter((child) => isRenderedChild(child));
      const [first, second] = children;
      if (first === undefined || second === undefined || children.length !== 2) return false;
      const left = control(first, sides);
      const right = control(second, sides);
      return (
        left !== undefined &&
        right !== undefined &&
        left.field !== right.field &&
        left.state !== right.state
      );
    }) === true
  );
}

export type DirectClientInput = 'states' | 'props-and-states';

/** Imported values used while rendering the row, including its link helper, must be hook-free. */
function hasOnlyRowInputs(component: Component, sides: Sides, tail: ReadOnlyTail): boolean {
  const { openingElement, closingElement } = tail.prefix;
  for (const [name, reads] of sides.browser.values) {
    const binding = component.names.get(name);
    if (binding?.kind !== 'import' || binding.binding.module.target.kind === 'shared') continue;
    // React renders the leading component separately. Any other use can call a browser hook.
    if (reads.some((node) => node !== openingElement.tagName && node !== closingElement.tagName))
      return false;
  }
  return retainedClientProps(component, sides.browser).values.length > 0;
}

/** The fields the host can pass to the existing client without a server view. */
export function directClientInput(
  component: Component,
  sides: Sides,
  subtree: ClientExtraction | PrivateClient | undefined,
): DirectClientInput | undefined {
  let input: DirectClientInput;
  if (
    ((subtree?.kind === 'fields' && 'saved' in subtree) ||
      (subtree === undefined && boundInputPair(component, sides))) &&
    !retainsProps(component, sides)
  ) {
    input = 'states';
  } else if (
    (subtree?.kind === 'fields' && 'toggle' in subtree) ||
    (subtree?.kind === 'private' &&
      subtree.tail !== undefined &&
      hasOnlyRowInputs(component, sides, subtree.tail))
  ) {
    input = 'props-and-states';
  } else {
    return undefined;
  }
  return readsNamedBinding(component.declaration, ['arguments', 'eval', 'part']) ||
    /@ts-(?:expect-error|ignore)/u.test(component.declaration.getFullText())
    ? undefined
    : input;
}
