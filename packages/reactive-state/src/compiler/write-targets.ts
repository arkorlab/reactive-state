/**
 * How the code writes a value where it stands: whole, as an assignment's, a destructuring's or a
 * loop's target, or by an operator that reads it first.
 */

import {
  type Expression,
  isArrayLiteralExpression,
  isAsExpression,
  isBinaryExpression,
  isDeleteExpression,
  isForInStatement,
  isForOfStatement,
  isNonNullExpression,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTypeAssertion,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

/** Assignments that write their target without reading it as an operand: plain and logical. */
const PLAIN: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/**
 * How the code writes a value where it stands: by a plain or a logical assignment, or as a
 * destructuring's or a loop's target (`plain`); by an operator that reads it first, an update or
 * `delete` (`operator`); none where it only reads it.
 */
export function writeOf(value: Expression): 'operator' | 'plain' | undefined {
  let at: Node = value;
  for (let parent = patternOf(at); parent !== undefined; parent = patternOf(at)) at = parent;
  const { parent } = at;
  if (isBinaryExpression(parent) && parent.left === at) {
    const kind = parent.operatorToken.kind;
    if (PLAIN.has(kind)) return 'plain';
    return kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment
      ? 'operator'
      : undefined;
  }
  if (
    (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) &&
    (parent.operator === SyntaxKind.PlusPlusToken || parent.operator === SyntaxKind.MinusMinusToken)
  )
    return 'operator';
  if (isDeleteExpression(parent)) return 'operator';
  return (isForOfStatement(parent) || isForInStatement(parent)) && parent.initializer === at
    ? 'plain'
    : undefined;
}

/** The wrapper or the destructuring part around a value, none of another parent. */
function patternOf(value: Node): Node | undefined {
  const { parent } = value;
  if (
    isParenthesizedExpression(parent) ||
    isNonNullExpression(parent) ||
    isAsExpression(parent) ||
    isSatisfiesExpression(parent) ||
    isTypeAssertion(parent) ||
    isArrayLiteralExpression(parent) ||
    isObjectLiteralExpression(parent) ||
    isSpreadElement(parent) ||
    isSpreadAssignment(parent)
  )
    return parent;
  if (isShorthandPropertyAssignment(parent) && parent.name === value) return parent;
  return isPropertyAssignment(parent) && parent.initializer === value ? parent : undefined;
}
