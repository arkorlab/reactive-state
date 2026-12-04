import {
  type CallExpression,
  type Expression,
  isBinaryExpression,
  isCallExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isTaggedTemplateExpression,
  isTypeNode,
  isVariableDeclaration,
  isVariableStatement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { isPatternTarget } from './local-write-paths.ts';
import { readsBinding } from './scope.ts';
import { containedContext, heldByCall, originQuery } from './write-call-returns.ts';
import type { HeldImport } from './write-import-origins.ts';
import { memberName } from './write-member-names.ts';
import { nativePairArguments } from './write-prototype-arguments.ts';

/** Native prototype installation returns the original target, separately from inherited members. */

type Scene = Parameters<typeof containedContext>[0];
type Hold = (value: Expression, path: readonly string[], scene: Scene) => readonly HeldImport[];
const SETTERS: ReadonlySet<string> = new Set(['Object.setPrototypeOf']);
const CLOSED = new WeakMap<CallExpression, Map<string, boolean>>();

/** The target keeps its identity; whole or selected queries retain possible inherited members. */
export function heldByPrototypeResult(
  call: CallExpression,
  path: readonly string[],
  scene: Scene,
  held: Hold,
): readonly HeldImport[] | undefined {
  const given = nativePairArguments(call, SETTERS);
  if (given === undefined) return undefined;
  const [target, prototype] = given;
  const followed = scene.get(call);
  const stopped =
    followed?.has(originQuery(path, scene)) === true ||
    followed?.has(originQuery([], scene)) === true;
  const prior = heldByCall(call, path, scene, held);
  if (stopped || target === undefined) return prior;
  const by = scene.get(call)?.has(originQuery([], scene)) === true ? [] : path;
  const own = held(target, by, scene);
  if (
    prototype === undefined ||
    framedQuietPrimitive(target) ||
    directlyCopied(call) ||
    shadowsPrototype(call, target, by[0])
  )
    return [...prior, ...own];
  return [...prior, ...own, ...held(prototype, by, containedContext(scene))];
}

/** Erased expression wrappers retain the original use of this returned target. */
function resultUse(original: Expression): Expression {
  let value: Expression = original;
  while (isExpression(value.parent) && unwrapped(value.parent) === original) value = value.parent;
  return value;
}

/** A direct literal spread copies only the target's own fields, never the installed prototype. */
function directlyCopied(call: CallExpression): boolean {
  return isSpreadAssignment(resultUse(call).parent);
}

/** Only closed fresh literal data proves that a selected own field hides inherited candidates. */
function shadowsPrototype(
  call: CallExpression,
  target: Expression,
  key: string | undefined,
): boolean {
  if (key === undefined) return false;
  const value = unwrapped(target);
  if (!isObjectLiteralExpression(value)) return false;
  const data = value.properties.every((property) => {
    return (
      !isPrototypeEntry(property) &&
      (isPropertyAssignment(property) || isShorthandPropertyAssignment(property)) &&
      memberName(property.name) !== undefined
    );
  });
  if (
    !data ||
    !value.properties.some(
      (property) => !isSpreadAssignment(property) && memberName(property.name) === key,
    )
  )
    return false;
  const known = CLOSED.get(call)?.get(key);
  if (known !== undefined) return known;
  const closed = closedResult(call, key);
  const entries = CLOSED.get(call) ?? new Map<string, boolean>();
  entries.set(key, closed);
  CLOSED.set(call, entries);
  return closed;
}

/** A direct read or one unexposed const result retains its original selected data slot. */
function closedResult(call: CallExpression, key: string): boolean {
  const value = resultUse(call);
  if (selectedRead(value, key)) return true;
  const declaration = value.parent;
  if (
    !isVariableDeclaration(declaration) ||
    declaration.initializer !== value ||
    !isIdentifier(declaration.name)
  )
    return false;
  const statement = declaration.parent.parent;
  if (
    !isVariableStatement(statement) ||
    !/^const\b/u.test(statement.declarationList.getText(statement.getSourceFile())) ||
    statement.modifiers?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) === true
  )
    return false;
  const pending: Node[] = [call.getSourceFile()];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (
      isIdentifier(node) &&
      node !== declaration.name &&
      readsBinding(node) &&
      frameDeclarationOf(node) === declaration &&
      !selectedRead(node, key)
    )
      return false;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

/** Selecting the own value is harmless; replacing, deleting or updating that shell slot is not. */
function selectedRead(value: Node, key: string): boolean {
  const member = value.parent;
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    member.expression !== value ||
    frameMemberName(member) !== key
  )
    return false;
  const use = resultUse(member);
  const operation = use.parent;
  return !(
    isDeleteExpression(operation) ||
    (isCallExpression(operation) && operation.expression === use) ||
    (isTaggedTemplateExpression(operation) && operation.tag === use) ||
    isPatternTarget(use) ||
    (isPrefixUnaryExpression(operation) &&
      (operation.operator === SyntaxKind.PlusPlusToken ||
        operation.operator === SyntaxKind.MinusMinusToken)) ||
    isPostfixUnaryExpression(operation) ||
    (isBinaryExpression(operation) &&
      unwrapped(operation.left) === member &&
      operation.operatorToken.kind >= SyntaxKind.FirstAssignment &&
      operation.operatorToken.kind <= SyntaxKind.LastAssignment)
  );
}
