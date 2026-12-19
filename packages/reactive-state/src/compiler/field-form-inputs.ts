/** Whether a field editor with bound form actions can receive just its props and state descriptors. */
import {
  type Expression,
  type Identifier,
  isCallExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxSelfClosingElement,
  isJsxText,
  isStringLiteral,
  isTemplateExpression,
  type JsxAttributeLike,
  type JsxChild,
  type JsxExpression,
  SyntaxKind,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import type { ClientSubtree } from './client-subtree.ts';
import type { DatabaseExport } from './database-handle.ts';
import { plainDot } from './field-constant-placement.ts';
import { readsNamedBinding } from './jsx-text-props.ts';
import { literalAttribute } from './jsx.ts';
import { readOnlyTextValue } from './read-only-heading.ts';
import { rowFieldInputs } from './row-field-inputs.ts';
import type { Sides } from './sides.ts';
import { propType } from './types.ts';

interface FormOwner {
  readonly component: Component;
  readonly prop: string;
}

/** The action stays bound in the client, to exactly the required scalar the view forwards. */
function boundAction(value: Expression, { component, prop }: FormOwner): boolean {
  if (
    !isCallExpression(value) ||
    value.questionDotToken !== undefined ||
    !plainDot(value.expression) ||
    value.expression.name.text !== 'bind' ||
    !isIdentifier(value.expression.expression)
  )
    return false;
  const action = component.names.get(value.expression.expression.text);
  const [receiver, argument, ...extra] = value.arguments;
  return (
    action?.kind === 'import' &&
    action.binding.module.target.kind === 'operations' &&
    receiver?.kind === SyntaxKind.NullKeyword &&
    argument !== undefined &&
    isIdentifier(argument) &&
    argument.text === prop &&
    extra.length === 0
  );
}

/** A known unshadowed global called on a direct binding; the call remains at its source position. */
function unaryRead(value: Expression, name: string, component: Component): string | undefined {
  if (
    !isCallExpression(value) ||
    !isIdentifier(value.expression) ||
    value.expression.text !== name ||
    value.questionDotToken !== undefined ||
    component.declared.has(name)
  )
    return undefined;
  const [arg, ...extra] = value.arguments;
  return arg !== undefined && isIdentifier(arg) && extra.length === 0 ? arg.text : undefined;
}

const HOSTS = new Set(['a', 'button', 'form', 'label', 'p']);

/** Check actual JSX tags: a lowercase tag is a host even if an import has the same spelling. */
export function knownFieldFormTags(child: JsxChild, controls: ReadonlySet<Identifier>): boolean {
  if (!isJsxElement(child) && !isJsxSelfClosingElement(child))
    return isJsxText(child) || isJsxExpression(child);
  const tag = (isJsxElement(child) ? child.openingElement : child).tagName;
  return (
    isIdentifier(tag) &&
    (HOSTS.has(tag.text) || controls.has(tag)) &&
    (isJsxSelfClosingElement(child) ||
      child.children.every((node) => knownFieldFormTags(node, controls)))
  );
}

function formAttribute(attr: JsxAttributeLike, tag: string, owner: FormOwner): boolean {
  if (!isJsxAttribute(attr) || !isIdentifier(attr.name)) return false;
  const key = attr.name.text;
  const init = attr.initializer;
  if (tag !== 'form' && literalAttribute(attr)) return true;
  if (init === undefined) return false;
  if (isStringLiteral(init)) return tag === 'button' && key === 'type' && init.text === 'submit';
  if (!isJsxExpression(init) || init.expression === undefined) return false;
  return formValue(init.expression, tag, key, owner);
}

function formValue(value: Expression, tag: string, key: string, owner: FormOwner): boolean {
  const { component, prop } = owner;
  if (tag === 'form') return key === 'action' && boundAction(value, owner);
  if (!HOSTS.has(tag) && isIdentifier(value)) {
    const entry = component.names.get(value.text);
    return (
      (key === 'value' && entry?.kind === 'state') ||
      (key === 'onChange' && entry?.kind === 'setter')
    );
  }
  if (tag === 'p' && key.startsWith('data-')) {
    const field = unaryRead(value, 'String', component);
    return field !== undefined && component.names.get(field)?.kind === 'state';
  }
  return (
    tag === 'a' &&
    key === 'href' &&
    isTemplateExpression(value) &&
    value.templateSpans.length === 1 &&
    value.templateSpans.every(
      (span) => unaryRead(span.expression, 'encodeURIComponent', component) === prop,
    )
  );
}

function formText(child: JsxExpression, component: Component): boolean {
  if (child.dotDotDotToken !== undefined) return false;
  if (child.expression === undefined) return true;
  const read = readOnlyTextValue(child.expression);
  return read !== undefined && component.names.get(read.text)?.kind === 'state';
}

function formChild(child: JsxChild, owner: FormOwner): boolean {
  const { component } = owner;
  if (isJsxText(child)) return true;
  if (isJsxExpression(child)) return formText(child, component);
  if (!isJsxElement(child) && !isJsxSelfClosingElement(child)) return false;
  const tag = isJsxElement(child) ? child.openingElement : child;
  if (!isIdentifier(tag.tagName) || tag.typeArguments !== undefined) return false;
  const name = tag.tagName.text;
  const binding = component.names.get(name);
  const control = binding?.kind === 'import' && binding.binding.module.target.kind === 'client';
  if (!control && !HOSTS.has(name)) return false;
  const attributes = tag.attributes.properties;
  if (name === 'form' && attributes.length !== 1) return false;
  return (
    attributes.every((attr) => formAttribute(attr, name, owner)) &&
    (isJsxSelfClosingElement(child) || child.children.every((node) => formChild(node, owner)))
  );
}

/** A site-free editor with native action forms can receive its existing props and states directly. */
export function fieldFormInputs(
  component: Component,
  sides: Sides,
  subtree: Extract<ClientSubtree, { readonly kind: 'siblings' }>,
  database: DatabaseExport | undefined,
): boolean {
  const [prop, ...others] = component.props;
  if (
    database === undefined ||
    prop === undefined ||
    others.length > 0 ||
    sides.sites.length > 0 ||
    sides.slots.length > 0 ||
    subtree.textProps !== undefined ||
    subtree.disclosure !== undefined ||
    component.constants.some((statement) => !sides.dropped.has(statement)) ||
    !sides.browser.values.has(prop.local.text) ||
    propType(component.propsType, prop.name, component) !== 'string'
  )
    return false;
  const form = subtree.children.some((node) => {
    return (
      isJsxElement(node) &&
      isIdentifier(node.openingElement.tagName) &&
      node.openingElement.tagName.text === 'form'
    );
  });
  if (!form || rowFieldInputs(component, sides, database) === undefined) return false;
  const owner = { component, prop: prop.local.text };
  return (
    !readsNamedBinding(component.declaration, ['arguments', 'eval', 'part']) &&
    subtree.children.every((child) => formChild(child, owner))
  );
}
