import {
  type Expression,
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isConditionalExpression,
  isFunctionExpression,
  isIdentifier,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxSelfClosingElement,
  isJsxText,
  isReturnStatement,
  isStringLiteral,
  isVariableStatement,
  type JsxAttributeLike,
  type JsxChild,
  SyntaxKind,
  type VariableDeclaration,
} from 'typescript/ast';

import type { Component, HookCall } from './analyze.ts';
import { unwrapped } from './bounded.ts';
import { isReactUseState } from './browser-only.ts';
import { isIntrinsicTag } from './jsx.ts';
import { canOmit, inertValue } from './omitted-work.ts';
import type { Sides } from './sides.ts';

/** The owner creates these values and JSX; React renders a child component on its own fiber. */
function renderValue(expression: Expression): boolean {
  const value = unwrapped(expression);
  if (isJsxElement(value) || isJsxSelfClosingElement(value) || isJsxFragment(value)) {
    return renderChild(value);
  }
  if (isConditionalExpression(value)) {
    return [value.condition, value.whenTrue, value.whenFalse].every((part) => renderValue(part));
  }
  if (
    isBinaryExpression(value) &&
    value.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken
  ) {
    return renderValue(value.left) && renderValue(value.right);
  }
  return inertValue(value);
}

/** React may coerce a computed key, and spreading props may run application getters. */
export function renderAttribute(attribute: JsxAttributeLike): boolean {
  if (!isJsxAttribute(attribute) || !isIdentifier(attribute.name)) return false;
  const { initializer } = attribute;
  if (initializer === undefined || isStringLiteral(initializer)) return true;
  return attribute.name.text !== 'key' && isJsxExpression(initializer) && renderChild(initializer);
}

export function renderChild(child: JsxChild): boolean {
  if (isJsxText(child)) return true;
  if (isJsxExpression(child)) {
    return (
      child.dotDotDotToken === undefined &&
      (child.expression === undefined || renderValue(child.expression))
    );
  }
  if (isJsxFragment(child)) return child.children.every((node) => renderChild(node));
  const tag = isJsxElement(child) ? child.openingElement : child;
  return (
    isIdentifier(tag.tagName) &&
    (isIntrinsicTag(tag.tagName.text) || inertValue(tag.tagName)) &&
    tag.attributes.properties.every((attribute) => renderAttribute(attribute)) &&
    (isJsxSelfClosingElement(child) || child.children.every((node) => renderChild(node)))
  );
}

/** React calls a function initial value; an authority state value is data. */
function stateInput(expression: Expression, data?: ReadonlySet<string>): boolean {
  const value = unwrapped(expression);
  if (isIdentifier(value)) return data?.has(value.text) === true && inertValue(value);
  return !isArrowFunction(value) && !isFunctionExpression(value) && inertValue(value);
}

/** Ordinary constants and React's own unconditional useState, with a plain tuple binding. */
function browserConstant(
  declaration: VariableDeclaration,
  data: ReadonlySet<string>,
  scalarButton: boolean,
): boolean {
  const { initializer, name } = declaration;
  if (initializer === undefined) return false;
  if (!isCallExpression(initializer) || !isReactUseState(initializer.expression)) {
    return isIdentifier(name) && renderValue(initializer);
  }
  const [initial, ...others] = initializer.arguments;
  return (
    others.length === 0 &&
    // The single-button graph accepts an identifier seed only for a scalar prop or its const alias.
    (initial === undefined ||
      (scalarButton && isIdentifier(initial)) ||
      stateInput(initial, data)) &&
    (isIdentifier(name) ||
      (isArrayBindingPattern(name) &&
        name.elements.every((element) => {
          return (
            isBindingElement(element) &&
            element.name !== undefined &&
            isIdentifier(element.name) &&
            element.initializer === undefined &&
            element.dotDotDotToken === undefined
          );
        })))
  );
}

/** A compiled hook with just framework states, inert constants and a literal tuple return. */
function stateHook({ call, hook }: HookCall): boolean {
  if (hook.declaration.parameters.some((param) => param.initializer !== undefined)) return false;
  if (!call.arguments.every((arg, i) => hook.feeds.has(i) || inertValue(arg))) return false;
  const states = new Set(hook.states.map((state) => state.statement));
  return (
    hook.states.every(
      (state) =>
        state.kind === 'state' && (hook.fed.has(state.value.text) || stateInput(state.input)),
    ) &&
    hook.declaration.body?.statements.every((statement) => {
      if (isReturnStatement(statement)) {
        const value =
          statement.expression === undefined ? undefined : unwrapped(statement.expression);
        return value !== undefined && isArrayLiteralExpression(value) && inertValue(value);
      }
      return isVariableStatement(statement) && (states.has(statement) || canOmit(statement));
    }) === true
  );
}

/** Moving a fixed child beside its owner must preserve application hooks' commit order. */
export function stateOnlyOwner(
  component: Component,
  sides: Sides,
  children: readonly JsxChild[],
  scalarButton: boolean,
): boolean {
  const data = new Set(
    sides.evaluated.flatMap(({ state }) => (state.kind === 'state' ? [state.value.text] : [])),
  );
  return (
    component.states.every((state) => {
      return state.kind === 'state'
        ? data.has(state.value.text) || stateInput(state.input, data)
        : stateHook(state);
    }) &&
    component.constants.every((statement) => {
      return (
        sides.dropped.has(statement) ||
        statement.declarationList.declarations.every((declaration) =>
          browserConstant(declaration, data, scalarButton),
        )
      );
    }) &&
    children.every((child) => renderChild(child))
  );
}
