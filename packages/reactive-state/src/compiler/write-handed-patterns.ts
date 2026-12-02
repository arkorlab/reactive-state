import {
  isArrayLiteralExpression,
  isBinaryExpression,
  isExpression,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isVariableDeclarationList,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { targetsOf } from './kept.ts';

/**
 * Where a pattern an assignment or a loop assigns into holds a slot of what a formal holds, the
 * assignment writes that slot (`write-handed-climb.ts`): `({ current: target.current } = value)`,
 * `[target.current] = values`, `for ({ current: target.current } of values)`. And which names a
 * loop's head assigns, which no assignment of the code shows (`loopAssigned`).
 */

/** The declarations of the names the head of a loop of each file assigns, read once. */
const LOOPED = new WeakMap<SourceFile, ReadonlySet<Node>>();

/** Whether `literal`, an array or an object the code writes, is a pattern an assignment or a loop assigns into. */
export function assignedPattern(literal: Node): boolean {
  let at = literal;
  for (;;) {
    const { parent } = at;
    const nested =
      isParenthesizedExpression(parent) ||
      isArrayLiteralExpression(parent) ||
      isObjectLiteralExpression(parent) ||
      isSpreadElement(parent) ||
      isSpreadAssignment(parent) ||
      (isPropertyAssignment(parent) && parent.initializer === at);
    if (!nested) break;
    at = parent;
  }
  const { parent } = at;
  if (isBinaryExpression(parent))
    return parent.operatorToken.kind === SyntaxKind.EqualsToken && parent.left === at;
  return (isForOfStatement(parent) || isForInStatement(parent)) && parent.initializer === at;
}

/** Whether `at`, where `parent` holds it, is a target of a pattern an assignment or a loop assigns into. */
export function patternTarget(parent: Node, at: Node): boolean {
  if (isArrayLiteralExpression(parent)) return assignedPattern(parent);
  const member =
    (isPropertyAssignment(parent) && parent.initializer === at) ||
    isSpreadAssignment(parent) ||
    (isSpreadElement(parent) && isArrayLiteralExpression(parent.parent));
  return member && assignedPattern(parent.parent);
}

/** The declarations of the names `node`, a loop of no declaration, assigns in its head, into `found`. */
function loopTargets(node: Node, found: Set<Node>): void {
  if (!isForOfStatement(node) && !isForInStatement(node)) return;
  if (isVariableDeclarationList(node.initializer)) return;
  for (const target of targetsOf(node.initializer)) {
    const at = isExpression(target) ? unwrapped(target) : target;
    const declared = isIdentifier(at) ? frameDeclarationOf(at) : undefined;
    if (declared !== undefined) found.add(declared);
  }
}

/**
 * Whether the head of a loop assigns the name `declaration` binds — `run` of `for (run of
 * handlers)`, a pattern's too — which then holds what the loop hands it.
 */
export function loopAssigned(declaration: Node): boolean {
  const source = declaration.getSourceFile();
  let looped = LOOPED.get(source);
  if (looped === undefined) {
    const found = new Set<Node>();
    const visit = (node: Node): void => {
      loopTargets(node, found);
      node.forEachChild(visit);
    };
    source.forEachChild(visit);
    looped = found;
    LOOPED.set(source, looped);
  }
  return looped.has(declaration);
}
