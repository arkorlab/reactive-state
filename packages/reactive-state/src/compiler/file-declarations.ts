import {
  type Expression,
  type VariableStatement,
  type ObjectLiteralExpression,
  type JsxElement,
  type JsxSelfClosingElement,
  type Identifier,
  type Statement,
  type Node,
  SyntaxKind,
  isArrayLiteralExpression,
  isArrowFunction,
  isFunctionDeclaration,
  isIdentifier,
  isInterfaceDeclaration,
  isJsxAttribute,
  isJsxElement,
  isJsxExpression,
  isJsxSelfClosingElement,
  isJsxText,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isTypeAliasDeclaration,
  isVariableStatement,
  isCallExpression,
  isPropertyAccessExpression,
  isExpressionStatement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { reactRenderHook } from './browser-only.ts';
import type { Fail } from './errors.ts';
import { DECLARED_BY_OUTPUTS } from './imports.ts';
import { isIntrinsicTag } from './jsx.ts';
import { freeReads } from './scope.ts';
import { isConstant } from './statements.ts';

/** A file binding has no component owner. Its initializer runs once per importing module. */
export interface FileDeclaration {
  readonly kind: 'file';
  readonly statement: Statement;
  readonly name: Identifier;
  readonly form: 'type' | 'async' | 'function' | 'constant';
  readonly reads: readonly Identifier[];
  readonly shape?: Shape;
}

export type Shape =
  | { readonly leaf: 'primitive' | 'element' }
  | { readonly items: readonly Shape[] }
  | { readonly fields: ReadonlyMap<string, Shape> };

const RESERVED = new Set([
  ...DECLARED_BY_OUTPUTS,
  'Error',
  'globalThis',
  'Object',
  'Parameters',
  'Pick',
  'Readonly',
  'Record',
  'undefined',
  'useReactiveState',
]);
const HOOK = /^use(?:[A-Z\d]|$)/u;
export function isHookName(name: string): boolean {
  return HOOK.test(name);
}
const PRIVATE =
  'Beside the default component declare a private type, interface, function or single named const.';
const STATIC =
  'A file constant holds static data or intrinsic JSX. Move computations into a helper or into the component.';

export function fileDeclaration(
  statement: Statement,
  prior: ReadonlyMap<string, FileDeclaration>,
  fail: Fail,
): FileDeclaration {
  const entry = declarationOf(statement, prior, fail);
  if (RESERVED.has(entry.name.text))
    fail('This file declaration would hide a name used by the generated module.', entry.name);
  if (entry.form === 'function' || entry.form === 'async') {
    if (HOOK.test(entry.name.text)) fail('Declare custom hooks in a separate module.', entry.name);
    checkHelper(statement, fail);
  }
  return { ...entry, kind: 'file', statement, reads: freeReads(statement) };
}

function declarationOf(
  statement: Statement,
  prior: ReadonlyMap<string, FileDeclaration>,
  fail: Fail,
): Omit<FileDeclaration, 'kind' | 'statement' | 'reads'> {
  if (
    !(
      isFunctionDeclaration(statement) ||
      isTypeAliasDeclaration(statement) ||
      isInterfaceDeclaration(statement) ||
      isVariableStatement(statement)
    )
  )
    return fail(PRIVATE, statement);
  if (statement.modifiers?.some((m) => m.kind !== SyntaxKind.AsyncKeyword) === true)
    return fail(PRIVATE, statement);
  if (isTypeAliasDeclaration(statement) || isInterfaceDeclaration(statement))
    return { name: statement.name, form: 'type' };
  if (isFunctionDeclaration(statement)) {
    if (!statement.name || !statement.body || statement.asteriskToken)
      return fail(PRIVATE, statement);
    return { name: statement.name, form: statement.modifiers?.length === 1 ? 'async' : 'function' };
  }
  return constantOf(statement, prior, fail);
}

function constantOf(
  statement: VariableStatement,
  prior: ReadonlyMap<string, FileDeclaration>,
  fail: Fail,
): Omit<FileDeclaration, 'kind' | 'statement' | 'reads'> {
  const [first, ...rest] = statement.declarationList.declarations;
  if (!isConstant(statement) || !first?.initializer || !isIdentifier(first.name) || rest.length > 0)
    return fail(PRIVATE, statement);
  const value = unwrapped(first.initializer);
  if (isArrowFunction(value)) {
    return {
      name: first.name,
      form:
        value.modifiers?.some((m) => m.kind === SyntaxKind.AsyncKeyword) === true
          ? 'async'
          : 'function',
    };
  }
  return { name: first.name, form: 'constant', shape: shapeOf(value, prior, fail) };
}

function checkHelper(node: Node, fail: Fail): void {
  if (isCallExpression(node)) {
    const target = unwrapped(node.expression);
    const name = isPropertyAccessExpression(target) ? target.name : target;
    if ((isIdentifier(name) && HOOK.test(name.text)) || reactRenderHook(target) !== undefined)
      fail('Call hooks at the top level of the component, outside file helpers.', node);
  }
  if (
    isExpressionStatement(node) &&
    isStringLiteral(node.expression) &&
    node.expression.text === 'use server'
  )
    fail('Declare server actions in their own module.', node);
  node.forEachChild((child) => {
    checkHelper(child, fail);
  });
}

/** Only earlier data may be referenced during initialization. A function's body runs later. */
function shapeOf(
  expression: Expression,
  prior: ReadonlyMap<string, FileDeclaration>,
  fail: Fail,
): Shape {
  const value = unwrapped(expression);
  const shape = (child: Expression): Shape => shapeOf(child, prior, fail);
  if (isIdentifier(value)) return prior.get(value.text)?.shape ?? fail(STATIC, value);
  if (literal(value)) return { leaf: 'primitive' };
  if (isArrayLiteralExpression(value))
    return { items: value.elements.map((child) => shape(child)) };
  if (isObjectLiteralExpression(value)) return recordShape(value, shape, fail);
  if (isJsxElement(value) || isJsxSelfClosingElement(value))
    return elementShape(value, shape, fail);
  return fail(STATIC, value);
}

function literal(value: Expression): boolean {
  return (
    isStringLiteral(value) ||
    isNoSubstitutionTemplateLiteral(value) ||
    isNumericLiteral(value) ||
    value.kind === SyntaxKind.TrueKeyword ||
    value.kind === SyntaxKind.FalseKeyword ||
    value.kind === SyntaxKind.NullKeyword ||
    (isPrefixUnaryExpression(value) &&
      (value.operator === SyntaxKind.MinusToken || value.operator === SyntaxKind.PlusToken) &&
      isNumericLiteral(value.operand))
  );
}

function recordShape(
  value: ObjectLiteralExpression,
  shape: (child: Expression) => Shape,
  fail: Fail,
): Shape {
  const fields = new Map<string, Shape>();
  for (const property of value.properties) {
    if (
      !(isPropertyAssignment(property) || isShorthandPropertyAssignment(property)) ||
      !(
        isIdentifier(property.name) ||
        isStringLiteral(property.name) ||
        isNumericLiteral(property.name)
      ) ||
      property.name.text === '__proto__' ||
      fields.has(property.name.text)
    )
      return fail(STATIC, property);
    if (isShorthandPropertyAssignment(property) && property.objectAssignmentInitializer)
      return fail(STATIC, property);
    fields.set(
      property.name.text,
      shape(isPropertyAssignment(property) ? property.initializer : property.name),
    );
  }
  return { fields };
}

function elementShape(
  value: JsxElement | JsxSelfClosingElement,
  shape: (child: Expression) => Shape,
  fail: Fail,
): Shape {
  const tag = isJsxElement(value) ? value.openingElement : value;
  if (!isIdentifier(tag.tagName) || !isIntrinsicTag(tag.tagName.text)) return fail(STATIC, tag);
  for (const attr of tag.attributes.properties) {
    if (!isJsxAttribute(attr)) return fail(STATIC, attr);
    const init = attr.initializer;
    if (
      init &&
      !isStringLiteral(init) &&
      !(isJsxExpression(init) && init.expression && isPrimitive(shape(init.expression)))
    )
      return fail(STATIC, init);
  }
  if (isJsxElement(value)) checkChildren(value, shape, fail);
  return { leaf: 'element' };
}
function isPrimitive(shape: Shape): boolean {
  return 'leaf' in shape && shape.leaf === 'primitive';
}
function checkChildren(value: JsxElement, shape: (child: Expression) => Shape, fail: Fail): void {
  for (const child of value.children) {
    if (isJsxText(child)) continue;
    const content = isJsxExpression(child) ? child.expression : child;
    if (content && !('leaf' in shape(content))) return fail(STATIC, child);
  }
}
