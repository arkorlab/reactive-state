import {
  type BinaryExpression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isNewExpression,
  isObjectLiteralExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { framedOpposingBranches } from './framed-branches.ts';
import { repeatedFrameRead, repeatingBodies } from './framed-writes.ts';
import { useOf } from './uses.ts';
import { statementSequencePoint } from './write-property-deletions.ts';

/** An earlier operand cannot see a later effect unless this instance survives another pass. */
export function observationPrecedesWrite(
  read: Node,
  write: Node,
  lifetime: Node,
  target?: Node,
): boolean {
  if (read === write) return false;
  const point = statementSequencePoint(read);
  const change = statementSequencePoint(write);
  if (point === undefined || change?.statement !== point.statement) return false;
  if (point.owner !== change.owner || executionOwner(lifetime) !== point.owner) return false;
  if (!operandPrecedes(read, write, point.statement, target)) return false;
  return !repeatedFrameRead(write, read, useOf(lifetime).parent, point.owner);
}

/** Opposite arms can meet only on another invocation or a loop pass retaining the receiver. */
export function exclusiveObservation(read: Node, write: Node, lifetime: Node): boolean {
  const owner = executionOwner(read);
  if (executionOwner(write) !== owner || executionOwner(lifetime) !== owner) return false;
  return (
    framedOpposingBranches(write, read, owner) &&
    repeatingBodies(write, read, lifetime, owner).every((body) => contains(body, lifetime))
  );
}

function operandPrecedes(read: Node, write: Node, statement: Node, target?: Node): boolean {
  if (contains(write, read)) {
    if (assignmentOperation(write)) return readsBeforeAssignment(read, write, target);
    return isCallExpression(write) || isNewExpression(write);
  }
  if (read.end > write.pos) return false;
  const before = new Map<Node, Node>();
  for (let child = read; child !== statement; child = child.parent) before.set(child.parent, child);
  for (let child = write; child !== statement; child = child.parent) {
    const left = before.get(child.parent);
    if (left !== undefined) return orderedOperands(child.parent, left);
  }
  return false;
}

function contains(parent: Node, child: Node): boolean {
  return parent.pos <= child.pos && child.end <= parent.end;
}

function assignmentOperation(node: Node): node is BinaryExpression {
  if (!isBinaryExpression(node)) return false;
  const { kind } = node.operatorToken;
  return kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment;
}

/** The right side runs first. Each pattern target runs after its own enclosing defaults. */
function readsBeforeAssignment(read: Node, write: BinaryExpression, target?: Node): boolean {
  const pattern = unwrapped(write.left);
  if (!isArrayLiteralExpression(pattern) && !isObjectLiteralExpression(pattern)) return true;
  if (contains(write.right, read)) return true;
  if (target === undefined || !contains(pattern, target)) return false;
  if (read.end <= target.pos || contains(target, read)) return true;
  for (let at = target; at !== pattern && contains(pattern, at); at = at.parent) {
    if (
      isBinaryExpression(at) &&
      at.operatorToken.kind === SyntaxKind.EqualsToken &&
      contains(at.left, target) &&
      contains(at.right, read)
    )
      return true;
  }
  return false;
}

/** Only parents that evaluate these operands in written order establish a same-statement prefix. */
function orderedOperands(parent: Node, left: Node): boolean {
  if (isConditionalExpression(parent)) return Object.is(parent.condition, left);
  if (isBinaryExpression(parent)) return orderedBinary(parent);
  return (
    isArrayLiteralExpression(parent) ||
    isObjectLiteralExpression(parent) ||
    isCallExpression(parent) ||
    isNewExpression(parent)
  );
}

function orderedBinary(parent: BinaryExpression): boolean {
  if (parent.operatorToken.kind !== SyntaxKind.EqualsToken) return true;
  const target = unwrapped(parent.left);
  return !isObjectLiteralExpression(target) && !isArrayLiteralExpression(target);
}
