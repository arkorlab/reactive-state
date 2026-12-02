import {
  type BinaryExpression,
  type Block,
  type Expression,
  type FunctionDeclaration,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBlock,
  isCallExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isIdentifier,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type VariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf, useOf } from './code-globals.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import {
  frameBindingOf,
  frameDeclarationOf,
  frameMemberName,
  type FrameBinding,
} from './framed-bindings.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { middlewareLiteralCollection } from './middleware-literal-containers.ts';
import { selectedValue } from './middleware-selections.ts';
import { bindingIdentifiers, readsBinding } from './scope.ts';
import { assignedTo } from './write-declarations.ts';

/** Positive selected replacements never turn an unsupported receiver into an absent collection. */
export type LiteralReplacement = { readonly value: Expression } | { readonly removed: true };

interface Query {
  readonly literal: Expression;
  readonly aliases: ReadonlySet<FrameBinding>;
  readonly keys: readonly string[];
  readonly point: Expression;
  readonly body: Block;
}
interface Replacement {
  readonly write: BinaryExpression;
  readonly result: LiteralReplacement;
}

const PROTOTYPE_OWNERS = new Set([
  'Array',
  'Function',
  'global',
  'globalThis',
  'Object',
  'Reflect',
  'self',
  'window',
]);

/** The complete queried value at its original read, or a positively removed dense own slot. */
export function middlewareLiteralReplacement(
  expression: Expression,
): LiteralReplacement | undefined {
  const projected = middlewareLiteralCollection(expression);
  if (projected !== undefined) return { value: projected.value };
  const query = originalQuery(expression);
  if (query === undefined || !nativePrototypesClosed(query.point)) return undefined;
  const replacements = priorReplacements(query);
  if (replacements.length !== 1) return undefined;
  const replacement = replacements[0];
  if (
    replacement === undefined ||
    argumentArrayExposed(query.point, query.aliases, (name) => writesOnly(name, replacement.write))
  )
    return undefined;
  return replacement.result;
}

/** Whole aliases preserve wrapper identity; crossing a selected initializer preserves that capture point. */
function originalQuery(expression: Expression): Query | undefined {
  let value = unwrapped(expression);
  let point = expression;
  const keys: string[] = [];
  const aliases = new Set<FrameBinding>();
  const seen = new Set<Node>();
  for (;;) {
    if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
      const key = frameMemberName(value);
      if (key === undefined) return undefined;
      keys.unshift(key);
      point = value;
      aliases.clear();
      value = unwrapped(value.expression);
      continue;
    }
    if (!isIdentifier(value)) break;
    const binding = queryBinding(value, seen);
    if (binding === undefined) return undefined;
    seen.add(binding);
    aliases.add(binding);
    value = unwrapped(binding.initializer);
  }
  const owner = executionOwner(point);
  if (
    keys.length === 0 ||
    !isAnswering(owner) ||
    owner.body === undefined ||
    !isBlock(owner.body) ||
    executionOwner(value) !== owner ||
    !ownLiteralField(value, keys[0])
  )
    return undefined;
  return { literal: value, aliases, keys, point, body: owner.body };
}

/** The original whole-constant checks run in the same order before an alias is recorded. */
function queryBinding(
  name: Identifier,
  seen: ReadonlySet<Node>,
): (VariableDeclaration & { readonly initializer: Expression }) | undefined {
  const selected = frameBindingOf(name);
  const binding = selected?.binding;
  if (
    binding === undefined ||
    selected?.keys.length !== 0 ||
    seen.has(binding) ||
    !isVariableDeclaration(binding) ||
    !isIdentifier(binding.name) ||
    !isVariableDeclarationList(binding.parent) ||
    binding.initializer === undefined ||
    !/^const\b/u.test(binding.parent.getText(binding.getSourceFile()))
  )
    return undefined;
  return binding as VariableDeclaration & { readonly initializer: Expression };
}

/** Dense literal slots and explicit own data fields introduce no selected getter or setter. */
function ownLiteralField(value: Expression, key: string | undefined): boolean {
  if (key === undefined) return false;
  if (isArrayLiteralExpression(value)) {
    const index = Number(key);
    return (
      Number.isSafeInteger(index) &&
      index >= 0 &&
      String(index) === key &&
      index < value.elements.length &&
      !value.elements.some((each) => isSpreadElement(each) || isOmittedExpression(each))
    );
  }
  if (!isObjectLiteralExpression(value)) return false;
  let found = false;
  for (const property of value.properties) {
    if (
      (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) ||
      !isIdentifier(property.name) ||
      property.name.text === '__proto__'
    )
      return false;
    found ||= property.name.text === key;
  }
  return found;
}

/** Only one completed direct zero-length write or closed one-assignment helper adds this proof. */
function priorReplacements(query: Query): readonly Replacement[] {
  const found: Replacement[] = [];
  for (const statement of query.body.statements) {
    if (statement.end > query.point.pos || !isExpressionStatement(statement)) continue;
    const value = unwrapped(statement.expression);
    if (isBinaryExpression(value)) {
      if (
        isArrayLiteralExpression(query.literal) &&
        targetField(value, query) === 'length' &&
        unwrapped(value.right).kind === SyntaxKind.NumericLiteral &&
        unwrapped(value.right).getText() === '0'
      )
        found.push({ write: value, result: { removed: true } });
      continue;
    }
    const write = closedHelperWrite(value, query);
    if (write === undefined) continue;
    const selected = selectedValue(write.right, query.keys.slice(1));
    if (selected !== undefined) found.push({ write, result: { value: selected } });
  }
  return found;
}

/** A source-local direct zero-argument synchronous helper performs exactly its original data assignment. */
function closedHelperWrite(value: Expression, query: Query): BinaryExpression | undefined {
  if (!isCallExpression(value) || value.arguments.length > 0) return undefined;
  const called = unwrapped(value.expression);
  if (!isIdentifier(called)) return undefined;
  const fn = frameDeclarationOf(called);
  if (!closedHelperDeclaration(fn, query)) return undefined;
  const statement = fn.body.statements[0];
  if (statement === undefined || !isExpressionStatement(statement)) return undefined;
  const write = unwrapped(statement.expression);
  if (!isBinaryExpression(write) || targetField(write, query) !== query.keys[0]) return undefined;
  const source = unwrapped(write.right);
  return (isObjectLiteralExpression(source) || isArrayLiteralExpression(source)) &&
    framedQuietData(source)
    ? write
    : undefined;
}

/** A direct helper retains the same synchronous shape, body and unchanged unique binding checks. */
function closedHelperDeclaration(
  fn: Node | undefined,
  query: Query,
): fn is FunctionDeclaration & { readonly body: Block } {
  if (
    fn === undefined ||
    !isFunctionDeclaration(fn) ||
    fn.parent !== query.body ||
    fn.asteriskToken !== undefined ||
    fn.parameters.length > 0 ||
    fn.modifiers?.some((each) => each.kind === SyntaxKind.AsyncKeyword) === true ||
    fn.body?.statements.length !== 1
  )
    return false;
  if (
    assignedTo(fn).length > 0 ||
    fn.name === undefined ||
    !uniqueHelperBinding(fn.name, query.body)
  )
    return false;
  return true;
}

/** The same owner has one runtime function declaration and no competing variable binding of its name. */
function uniqueHelperBinding(name: Identifier, body: Block): boolean {
  const owner = executionOwner(body);
  const pending: Node[] = [body];
  let declarations = 0;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (
      isFunctionDeclaration(node) &&
      executionOwner(node) === owner &&
      node.name?.text === name.text
    )
      declarations += 1;
    if (
      isVariableDeclaration(node) &&
      executionOwner(node) === owner &&
      bindingIdentifiers(node.name).some((bound) => bound.text === name.text)
    )
      return false;
    if (isAnswering(node)) continue;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return declarations === 1;
}

/** A plain direct assignment selects one field of this exact original wrapper binding. */
function targetField(write: BinaryExpression, query: Query): string | undefined {
  if (write.operatorToken.kind !== SyntaxKind.EqualsToken) return undefined;
  const target = unwrapped(write.left);
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return undefined;
  const receiver = unwrapped(target.expression);
  const selected = isIdentifier(receiver) ? frameBindingOf(receiver) : undefined;
  return selected?.keys.length === 0 && query.aliases.has(selected.binding)
    ? frameMemberName(target)
    : undefined;
}

/** Every other earlier or captured wrapper use keeps the existing conservative attribution. */
function writesOnly(name: Identifier, write: BinaryExpression): boolean {
  const member = useOf(name).parent;
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return false;
  const use = useOf(member);
  return use.parent === write && write.left === use.at;
}

/** Source-written native prototype changes or exposure keep dense-slot absence unproven. */
function nativePrototypesClosed(point: Expression): boolean {
  const pending: Node[] = [point.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (
      (isPropertyAccessExpression(node) || isElementAccessExpression(node)) &&
      ['__proto__', 'constructor', 'prototype', undefined].includes(frameMemberName(node))
    )
      return false;
    if (
      isIdentifier(node) &&
      readsBinding(node) &&
      PROTOTYPE_OWNERS.has(globalPathOf(node)?.[0] ?? '')
    )
      return false;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}
