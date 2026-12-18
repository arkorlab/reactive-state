import {
  isBinaryExpression,
  isCallExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxText,
  isStringLiteral,
  type JsxChild,
  type JsxElement,
  type JsxExpression,
  SyntaxKind,
  type VariableStatement,
} from 'typescript/ast';

import type { Component } from './analyze.ts';
import type { ClientSubtree } from './client-subtree.ts';
import { type ButtonState, stateButton, stateNames } from './independent-controls.ts';
import { isRenderedChild } from './jsx.ts';
import { unwrapped } from './page-shape.ts';
import { privateClientName } from './read-only-tail.ts';
import { freeReads } from './scope.ts';
import { canBindField } from './server-inputs.ts';
import type { Sides } from './sides.ts';
import type { StateDeclaration } from './statements.ts';

export interface LocalDisclosure {
  readonly statement: VariableStatement;
  readonly button: JsxElement;
  readonly panel: JsxExpression;
  readonly counter?: {
    readonly state: StateDeclaration;
    readonly name: string;
    readonly before: boolean;
  };
}

const LITERAL_ATTRIBUTES = new Set(['className', 'id', 'role', 'title']);

function literalTag(element: JsxElement, name: string): boolean {
  const tag = element.openingElement;
  return (
    isIdentifier(tag.tagName) &&
    tag.tagName.text === name &&
    tag.typeArguments === undefined &&
    tag.attributes.properties.every((attr) => {
      return (
        isJsxAttribute(attr) &&
        isIdentifier(attr.name) &&
        (LITERAL_ATTRIBUTES.has(attr.name.text) ||
          attr.name.text.startsWith('data-') ||
          attr.name.text.startsWith('aria-')) &&
        attr.initializer !== undefined &&
        isStringLiteral(attr.initializer)
      );
    })
  );
}

/** The flag controls only whether the paragraph exists. Its host and text have no render effects. */
function literalPanel(guard: JsxExpression, flag: string): boolean {
  if (guard.expression === undefined || guard.dotDotDotToken !== undefined) return false;
  const condition = unwrapped(guard.expression);
  if (
    !isBinaryExpression(condition) ||
    condition.operatorToken.kind !== SyntaxKind.AmpersandAmpersandToken
  )
    return false;
  const test = unwrapped(condition.left);
  const paragraph = unwrapped(condition.right);
  return (
    isIdentifier(test) &&
    test.text === flag &&
    isJsxElement(paragraph) &&
    literalTag(paragraph, 'p') &&
    paragraph.children.every((child) => isJsxText(child))
  );
}

function showsField(output: JsxElement, name: string): boolean {
  if (!literalTag(output, 'output')) return false;
  const parts = output.children.filter((child) => isRenderedChild(child));
  const [part] = parts;
  return (
    parts.length === 1 &&
    part !== undefined &&
    isJsxExpression(part) &&
    part.dotDotDotToken === undefined &&
    part.expression !== undefined &&
    isIdentifier(part.expression) &&
    part.expression.text === name
  );
}

/** A skipped parent render may otherwise have effects or restore a controlled field after a form reset. */
function counter(children: readonly JsxChild[], field: ButtonState): boolean {
  let outputs = 0;
  let buttons = 0;
  for (const child of children) {
    if (!isJsxElement(child)) return false;
    if (showsField(child, field.value)) {
      outputs += 1;
    } else {
      const group = literalTag(child, 'div')
        ? child.children.filter((item) => isRenderedChild(item))
        : [child];
      if (
        group.length === 0 ||
        group.some((item) => !isJsxElement(item) || !stateButton(item, field, false))
      )
        return false;
      buttons += group.length;
    }
  }
  return outputs === 1 && buttons > 0;
}

function booleanState(statement: VariableStatement, reactive: boolean): ButtonState | undefined {
  const declarations = statement.declarationList.declarations;
  const [decl] = declarations;
  if (
    declarations.length !== 1 ||
    decl?.initializer === undefined ||
    decl.type !== undefined ||
    decl.exclamationToken !== undefined ||
    !isCallExpression(decl.initializer)
  )
    return undefined;
  const [initial] = decl.initializer.arguments;
  if (initial?.kind !== SyntaxKind.TrueKeyword && initial?.kind !== SyntaxKind.FalseKeyword)
    return undefined;
  const names = stateNames(decl, decl.initializer, reactive, new Map());
  return names === undefined ? undefined : { statement, value: names[0], setter: names[1] };
}

function disclosureStates(
  component: Component,
  sides: Sides,
):
  | {
      readonly field: ButtonState & { readonly state: StateDeclaration };
      readonly flag: ButtonState;
    }
  | undefined {
  const [source] = sides.evaluated;
  if (
    source === undefined ||
    sides.evaluated.length !== 1 ||
    !canBindField(source) ||
    source.state.kind !== 'state' ||
    source.state.setter === undefined
  )
    return undefined;
  const field = source.state;
  const other = component.states.filter((state) => state !== field);
  const [local] = other;
  if (local !== undefined && (local.kind !== 'state' || !sides.local.has(local))) return undefined;
  if (other.length + component.constants.length !== 1) return undefined;
  const statement = local?.statement ?? component.constants[0];
  if (statement === undefined || /@ts-(?:expect-error|ignore)/u.test(statement.getFullText()))
    return undefined;
  const flag = booleanState(statement, local !== undefined);
  if (
    flag === undefined ||
    freeReads(field.input).some((read) => read.text === flag.value || read.text === flag.setter)
  )
    return undefined;
  return {
    field: {
      state: field,
      statement: field.statement,
      value: field.value.text,
      setter: source.state.setter.text,
    },
    flag,
  };
}

/** A local disclosure and, when contiguous, the independent bound output and buttons beside it. */
export function localDisclosure(
  component: Component,
  sides: Sides,
  subtree: ClientSubtree | undefined,
): LocalDisclosure | undefined {
  if (
    subtree?.kind !== 'siblings' ||
    subtree.textProps !== undefined ||
    sides.slots.length > 0 ||
    sides.sites.length > 0
  )
    return undefined;
  const states = disclosureStates(component, sides);
  if (states === undefined) return undefined;
  const children = subtree.children.filter((child) => isRenderedChild(child));
  const guard = children.findIndex((child) => isJsxExpression(child));
  const button = children[guard - 1];
  const panel = children[guard];
  if (
    button === undefined ||
    panel === undefined ||
    !isJsxElement(button) ||
    !isJsxExpression(panel) ||
    !stateButton(button, states.flag, true) ||
    !literalPanel(panel, states.flag.value)
  )
    return undefined;
  const retained = children.filter((child) => child !== button && child !== panel);
  if (!counter(retained, states.field)) return undefined;
  const disclosure = { statement: states.flag.statement, button, panel };
  const before = guard === children.length - 1;
  if (!before && guard !== 1) return disclosure;
  const { state, value, setter } = states.field;
  if (sides.browser.types.has(value) || sides.browser.types.has(setter)) return disclosure;
  const name = privateClientName(component, 'BoundCounter');
  return name === undefined ? disclosure : { ...disclosure, counter: { state, name, before } };
}
