import {
  isArrayLiteralExpression,
  isAssignmentOperator,
  isBinaryExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isObjectLiteralExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { useOf } from './code-globals.ts';

/**
 * Whether `child` stands in `parent` as a part of what an assignment pattern may take apart: an
 * element of an array, a member of an object, a spread or a rest. Not a shorthand's default, `{ a =
 * value }`: a member read there is the default's value, which the pattern reads.
 */
function patternPart(parent: Node, child: Node): boolean {
  if (isPropertyAssignment(parent)) return parent.initializer === child;
  if (isShorthandPropertyAssignment(parent)) return parent.name === child;
  return (
    isArrayLiteralExpression(parent) ||
    isObjectLiteralExpression(parent) ||
    isSpreadElement(parent) ||
    isSpreadAssignment(parent)
  );
}

/** Whether `node` is written where its parent stands, or stands no further where it is not. */
function writtenStep(node: Node, parent: Node): boolean | undefined {
  if (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent))
    return (
      parent.operator === SyntaxKind.PlusPlusToken || parent.operator === SyntaxKind.MinusMinusToken
    );
  if (isForInStatement(parent) || isForOfStatement(parent)) return parent.initializer === node;
  if (isDeleteExpression(parent)) return true;
  return patternPart(parent, node) ? undefined : false;
}

/**
 * Whether `access` is written where it stands: assigned — the target on the left of an assignment,
 * a pattern's default's or one an object or an array written as a value holds alike — counted,
 * deleted, or an element, a member, a spread or a rest of a pattern that is itself a target: the
 * left of an assignment, or a loop's head, nested alike. Never a default's value.
 */
export function written(access: Node): boolean {
  let node: Node = access;
  for (;;) {
    const { at, parent } = useOf(node);
    if (isBinaryExpression(parent))
      return parent.left === at && isAssignmentOperator(parent.operatorToken.kind);
    const step = writtenStep(at, parent);
    if (step !== undefined) return step;
    node = parent;
  }
}

/**
 * Whether the members read on from `member`, `member.a.b`, end where they are written (`written`):
 * no call between, which answers another value.
 */
export function chainWritten(member: Node): boolean {
  let node = member;
  for (;;) {
    const { at, parent } = useOf(node);
    if (
      (!isPropertyAccessExpression(parent) && !isElementAccessExpression(parent)) ||
      parent.expression !== at
    )
      return written(node);
    node = parent;
  }
}
