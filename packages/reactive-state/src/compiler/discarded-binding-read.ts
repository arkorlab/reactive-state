import {
  isAsExpression,
  isBinaryExpression,
  isExpressionStatement,
  isExpressionWithTypeArguments,
  isNonNullExpression,
  isParenthesizedExpression,
  isSatisfiesExpression,
  isTypeAssertion,
  isTypeOfExpression,
  isVoidExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

/** Whether a bare binding's value is discarded without a call, assignment or other value escape. */
export function discardedRead(node: Node): boolean {
  let value = node;
  for (;;) {
    const parent = value.parent;
    if (
      (isParenthesizedExpression(parent) ||
        isAsExpression(parent) ||
        isNonNullExpression(parent) ||
        isSatisfiesExpression(parent) ||
        isTypeAssertion(parent) ||
        isExpressionWithTypeArguments(parent)) &&
      parent.expression === value
    ) {
      value = parent;
      continue;
    }
    if (isBinaryExpression(parent) && parent.operatorToken.kind === SyntaxKind.CommaToken) {
      if (parent.left === value) return true;
      if (parent.right === value) {
        value = parent;
        continue;
      }
    }
    return (
      (isVoidExpression(parent) || isTypeOfExpression(parent) || isExpressionStatement(parent)) &&
      parent.expression === value
    );
  }
}
