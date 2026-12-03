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
import { repeatedFrameRead } from './framed-writes.ts';
import { useOf } from './uses.ts';
import { statementSequencePoint } from './write-property-deletions.ts';

/** An earlier operand cannot see a later effect unless this instance survives another pass. */
export function observationPrecedesWrite(read: Node, write: Node, lifetime: Node): boolean {
  if (read === write) return false;
  const point = statementSequencePoint(read);
  const change = statementSequencePoint(write);
  if (point === undefined || change?.statement !== point.statement) return false;
  if (point.owner !== change.owner || executionOwner(lifetime) !== point.owner) return false;
  if (!operandPrecedes(read, write, point.statement)) return false;
  return !repeatedFrameRead(write, read, useOf(lifetime).parent, point.owner);
}

function operandPrecedes(read: Node, write: Node, statement: Node): boolean {
  if (write.pos <= read.pos && read.end <= write.end)
    return isCallExpression(write) || isNewExpression(write) || assignmentOperation(write);
  if (read.end > write.pos) return false;
  const before = new Map<Node, Node>();
  for (let child = read; child !== statement; child = child.parent) before.set(child.parent, child);
  for (let child = write; child !== statement; child = child.parent) {
    const left = before.get(child.parent);
    if (left !== undefined) return orderedOperands(child.parent, left);
  }
  return false;
}

function assignmentOperation(node: Node): boolean {
  if (!isBinaryExpression(node)) return false;
  const { kind } = node.operatorToken;
  return kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment;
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
