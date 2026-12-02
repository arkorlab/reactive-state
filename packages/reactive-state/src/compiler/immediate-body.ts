import {
  isAwaitExpression,
  isBlock,
  isExpressionStatement,
  isReturnStatement,
  isThrowStatement,
  type Node,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';

/** Straight-line callback work stops at a return, throw, or first standalone await. */
export function immediateBody(body: Node): Node[] | undefined {
  if (!isBlock(body)) {
    return beforeAwait(body);
  }
  const roots: Node[] = [];
  for (const statement of body.statements) {
    const prefix = beforeAwait(statement);
    if (prefix === undefined) {
      return undefined;
    }
    roots.push(...prefix);
    if (hasAwait(statement) || isReturnStatement(statement) || isThrowStatement(statement)) {
      break;
    }
  }
  return roots;
}

/** A standalone await evaluates its operand before suspending; compound awaits remain unproven. */
function beforeAwait(node: Node): Node[] | undefined {
  if (!hasAwait(node)) {
    return [node];
  }
  const expression =
    isExpressionStatement(node) || isReturnStatement(node) ? node.expression : node;
  return expression !== undefined && isAwaitExpression(expression)
    ? [expression.expression]
    : undefined;
}

/** Await in another function's code does not suspend the callback being inspected. */
function hasAwait(root: Node): boolean {
  const visit = (node: Node): boolean => {
    if (isAwaitExpression(node)) {
      return true;
    }
    return (
      !isAnswering(node) && node.forEachChild((child) => (visit(child) ? true : undefined)) === true
    );
  };
  return visit(root);
}
