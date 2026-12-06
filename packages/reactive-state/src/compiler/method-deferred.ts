import {
  type Expression,
  isAsExpression,
  isAwaitExpression,
  isBinaryExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isMethodDeclaration,
  isNonNullExpression,
  isParenthesizedExpression,
  isSatisfiesExpression,
  isTypeAssertion,
  isVoidExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import type { Invocation } from './method-invocations.ts';

/** Calling a generator acquires an iterator; its body starts only when that iterator is resumed. */
export function deferredBody(node: Node, call: Invocation | undefined): Node | undefined {
  if (call === undefined || !discardedCall(call)) {
    return undefined;
  }
  if (
    (isMethodDeclaration(node) || isFunctionDeclaration(node) || isFunctionExpression(node)) &&
    node.asteriskToken !== undefined
  ) {
    return node.body;
  }
  return undefined;
}

/** A directly discarded iterator result cannot be resumed by its caller. */
function discardedCall(call: Invocation): boolean {
  let value: Expression = call;
  for (;;) {
    const { parent } = value;
    if (
      isParenthesizedExpression(parent) ||
      isAsExpression(parent) ||
      isNonNullExpression(parent) ||
      isSatisfiesExpression(parent) ||
      isTypeAssertion(parent) ||
      isAwaitExpression(parent)
    ) {
      value = parent;
      continue;
    }
    return (
      isExpressionStatement(parent) ||
      isVoidExpression(parent) ||
      (isBinaryExpression(parent) &&
        parent.operatorToken.kind === SyntaxKind.CommaToken &&
        parent.left === value)
    );
  }
}
