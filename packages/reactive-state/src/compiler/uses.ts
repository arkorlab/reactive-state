import {
  type Expression,
  isArrayLiteralExpression,
  isAsExpression,
  isAssignmentOperator,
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

/** Where a node stands: what it is used as, and what is taken apart by a pattern. */

/**
 * Where `node` is used: past what wraps it alike — parentheses, a cast, `!` — what it stands in
 * (`parent`), as `at`.
 */
export function useOf(node: Node): { readonly at: Node; readonly parent: Node } {
  let at = node;
  while (
    isParenthesizedExpression(at.parent) ||
    isAsExpression(at.parent) ||
    isSatisfiesExpression(at.parent) ||
    isNonNullExpression(at.parent) ||
    isTypeAssertion(at.parent)
  ) {
    at = at.parent;
  }
  return { at, parent: at.parent };
}

/**
 * What `node` holds within what wraps it alike, the way in of `useOf`: the two step over the same, an
 * assertion in angle brackets too, so that a write of `(<any>recent.last)` is one of `recent`.
 */
export function insideOf(node: Expression): Expression {
  let within = node;
  while (
    isParenthesizedExpression(within) ||
    isAsExpression(within) ||
    isSatisfiesExpression(within) ||
    isNonNullExpression(within) ||
    isTypeAssertion(within)
  ) {
    within = within.expression;
  }
  return within;
}

/**
 * Whether `literal`, an object written, is a pattern: what an assignment takes apart, `({ eval:
 * run } = globalThis)` — within another, a default's target too — or a loop.
 */
export function isTakenApart(literal: Node): boolean {
  let at = literal;
  for (;;) {
    const { parent } = at;
    if (isBinaryExpression(parent) && parent.operatorToken.kind === SyntaxKind.EqualsToken) {
      return parent.left === at;
    }
    if (isForOfStatement(parent) || isForInStatement(parent)) {
      return parent.initializer === at;
    }
    if (!holdsPart(parent)) {
      return false;
    }
    at = parent;
  }
}

/** Whether `node` may hold a part of a pattern: parentheses, an array or an object, an entry, a spread. */
function holdsPart(node: Node): boolean {
  return (
    isParenthesizedExpression(node) ||
    isArrayLiteralExpression(node) ||
    isObjectLiteralExpression(node) ||
    isPropertyAssignment(node) ||
    isShorthandPropertyAssignment(node) ||
    isSpreadElement(node) ||
    isSpreadAssignment(node)
  );
}

/** Whether `node` stands where a part of a pattern does, in what may be one: none of a default's. */
function standsInPart(node: Node): boolean {
  const { parent } = node;
  if (isPropertyAssignment(parent)) {
    return parent.initializer === node;
  }
  return isShorthandPropertyAssignment(parent) ? parent.name === node : holdsPart(parent);
}

/**
 * Whether `node` is written into where it stands: given a value by an assignment or a loop, itself
 * or by a pattern, counted by `++` or `--`, or deleted.
 */
export function isTarget(node: Node): boolean {
  let at = node;
  while (standsInPart(at)) {
    at = at.parent;
  }
  const { parent } = at;
  if (isBinaryExpression(parent)) {
    return parent.left === at && isAssignmentOperator(parent.operatorToken.kind);
  }
  if (isForOfStatement(parent) || isForInStatement(parent)) {
    return parent.initializer === at;
  }
  if (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) {
    const { operator } = parent;
    return operator === SyntaxKind.PlusPlusToken || operator === SyntaxKind.MinusMinusToken;
  }
  return isDeleteExpression(parent);
}
