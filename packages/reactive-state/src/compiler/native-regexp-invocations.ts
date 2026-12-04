import {
  type CallExpression,
  type Expression,
  type Identifier,
  type Node,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isExportAssignment,
  isExportSpecifier,
  isExpression,
  isIdentifier,
  isImportClause,
  isImportSpecifier,
  isNamespaceImport,
  isNewExpression,
  isParameterDeclaration,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isSourceFile,
  isVariableDeclaration,
  isVariableDeclarationList,
  SyntaxKind,
  isAssignmentOperator,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import {
  importedNativePath,
  nativeRegExpMethod,
  receiverInvocations,
} from './cross-native-callables.ts';
import type { WriteReading } from './cross-writes.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { isTypeOnly, readsBinding } from './scope.ts';

interface Target {
  readonly receiver: Expression;
  readonly method: string;
  readonly capture: boolean;
}
const DISPATCH_OWNERS = new Set([
  'Function',
  'Function.prototype',
  'Reflect',
  'RegExp',
  'RegExp.prototype',
]);

/** Existing fixed receiver frames keep their original receiver expressions and invocation nodes. */
export function nativeRegExpTargets(
  call: CallExpression,
  reading: WriteReading,
): readonly Target[] {
  const found: Target[] = [];
  for (const invoked of receiverInvocations(call, reading)) {
    const method = nativeRegExpMethod(invoked.source, reading);
    if (method !== undefined && invoked.receiver !== undefined)
      found.push({ receiver: invoked.receiver, method, capture: false });
  }
  const callee = unwrapped(call.expression);
  if (!isMember(callee) || frameMemberName(callee) !== 'bind') return found;
  const method = nativeRegExpMethod(callee.expression, reading);
  if (method === undefined) return found;
  const prefix = framedArgumentPrefix(call, call.arguments, 1);
  const receiver = prefix.values[0];
  if (receiver !== undefined && !prefix.unknown && (prefix.alternatives?.length ?? 0) === 0)
    found.push({ receiver, method, capture: true });
  return found;
}

/** A protocol callable used beyond closed aliases and native forwarding keeps its dispatch opaque. */
export function exposedRegExpMethod(node: Node, reading: WriteReading): string | undefined {
  if (!runtimeExpression(node)) return undefined;
  const nativePath =
    importedNativePath(node, reading) ?? nativeCallableSource(node).path?.join('.');
  const owner = nativePath !== undefined && DISPATCH_OWNERS.has(nativePath);
  const method = nativeRegExpMethod(node, reading) ?? (owner ? '*' : undefined);
  if (method === undefined) return undefined;
  const use = expressionUse(node);
  if (closedWiring(use, nativePath)) return undefined;
  if (isMember(use.parent) && use.parent.expression === use.at)
    return memberWritten(use.parent) ? method : undefined;
  if (reflectedTarget(use, reading)) return undefined;
  if (
    use.parent.kind === SyntaxKind.VoidExpression ||
    use.parent.kind === SyntaxKind.ExpressionStatement ||
    use.parent.kind === SyntaxKind.TypeOfExpression
  )
    return undefined;
  return '*';
}

/** Original runtime expressions exclude declaration wiring and every enclosing erased type node. */
function runtimeExpression(node: Node): node is Expression {
  if (!isExpression(node) || (isIdentifier(node) && !readsBinding(node))) return false;
  if (isIdentifier(node) && declarationWiring(node)) return false;
  for (let at: Node = node; !isSourceFile(at); at = at.parent) if (isTypeOnly(at)) return false;
  return true;
}

interface ExpressionUse {
  readonly at: Expression;
  readonly parent: Node;
}

/** useOf retains an expression or climbs only expression wrappers, preserving original node identity. */
function expressionUse(expression: Expression): ExpressionUse {
  return useOf(expression) as ExpressionUse;
}

/** Export wiring, native construction and whole constant aliases do not expose the original value. */
function closedWiring(use: ExpressionUse, nativePath: string | undefined): boolean {
  const { at, parent } = use;
  if (isExportAssignment(parent) || isExportSpecifier(parent)) return true;
  if (
    nativePath === 'RegExp' &&
    (isCallExpression(parent) || isNewExpression(parent)) &&
    parent.expression === at
  )
    return true;
  return (
    isVariableDeclaration(parent) &&
    parent.initializer === at &&
    isIdentifier(parent.name) &&
    isVariableDeclarationList(parent.parent) &&
    /^const\b/u.test(parent.parent.getText(parent.getSourceFile()))
  );
}

/** Reflect.apply consumes the exact original native source as its first actual argument. */
function reflectedTarget(use: ExpressionUse, reading: WriteReading): boolean {
  const { at, parent } = use;
  if (!isCallExpression(parent) || parent.arguments[0] !== at) return false;
  const path =
    importedNativePath(parent.expression, reading) ??
    nativeCallableSource(parent.expression).path?.join('.');
  return path === 'Reflect.apply';
}

/** Declared and imported binding names wire values without reading or exposing those values. */
function declarationWiring(name: Identifier): boolean {
  const parent = name.parent;
  if (isImportClause(parent) || isImportSpecifier(parent) || isNamespaceImport(parent)) return true;
  return (
    (isVariableDeclaration(parent) || isParameterDeclaration(parent) || isBindingElement(parent)) &&
    parent.name === name
  );
}

/** Member reads do not replace a native caller; source writes, deletion and numeric updates can. */
function memberWritten(member: Expression): boolean {
  const { at, parent } = expressionUse(member);
  if (
    isBinaryExpression(parent) &&
    isAssignmentOperator(parent.operatorToken.kind) &&
    parent.left === at
  )
    return true;
  if (isDeleteExpression(parent)) return true;
  return (
    (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) &&
    (parent.operator === SyntaxKind.PlusPlusToken || parent.operator === SyntaxKind.MinusMinusToken)
  );
}

/** Source member syntax preserves its original evaluated receiver, without a synthetic wrapper. */
function isMember(node: Node): node is Expression & { readonly expression: Expression } {
  return isPropertyAccessExpression(node) || isElementAccessExpression(node);
}
