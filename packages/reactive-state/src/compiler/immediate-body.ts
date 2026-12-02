import {
  isAwaitExpression,
  isBinaryExpression,
  isBlock,
  isExpression,
  isExpressionStatement,
  isForOfStatement,
  isReturnStatement,
  isThrowStatement,
  isVariableStatement,
  type Expression,
  type Node,
  type VariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';

interface Prefix {
  readonly roots: readonly Node[];
  readonly suspends: boolean;
}

/** Straight-line work stops at a return, throw, or definite first suspension. */
export function immediateBody(body: Node, possible: 'possible'): readonly Node[];
export function immediateBody(body: Node): readonly Node[] | undefined;
export function immediateBody(body: Node, possible?: 'possible'): readonly Node[] | undefined {
  if (!isBlock(body)) {
    return beforeAwait(body, possible)?.roots;
  }
  const roots: Node[] = [];
  for (const statement of body.statements) {
    const prefix = beforeAwait(statement, possible);
    if (prefix === undefined) {
      return undefined;
    }
    roots.push(...prefix.roots);
    if (prefix.suspends || isReturnStatement(statement) || isThrowStatement(statement)) {
      break;
    }
  }
  return roots;
}

/** A possible publication retains opaque work without using it as a proof of suspension. */
function beforeAwait(node: Node, possible: 'possible' | undefined): Prefix | undefined {
  // The strict reader keeps iterator acquisition and the first call to next in its effect check.
  if (possible !== undefined && isForOfStatement(node) && node.awaitModifier !== undefined) {
    return { roots: expressionPrefix(node.expression, possible).roots, suspends: true };
  }
  if (!hasAwait(node)) {
    return { roots: [node], suspends: false };
  }
  if (isVariableStatement(node))
    return declarationPrefix(node.declarationList.declarations, possible);
  const expression =
    isExpressionStatement(node) || isReturnStatement(node) || isThrowStatement(node)
      ? node.expression
      : node;
  if (expression !== undefined && isExpression(expression)) {
    const prefix = expressionPrefix(expression, possible);
    if (prefix === undefined || prefix.suspends) return prefix;
  }
  return possible === undefined ? undefined : { roots: [node], suspends: false };
}

/** Declarators run left to right and bind their patterns after evaluating their initializers. */
function declarationPrefix(
  declarations: readonly VariableDeclaration[],
  possible: 'possible' | undefined,
): Prefix | undefined {
  const roots: Node[] = [];
  for (const declaration of declarations) {
    const { initializer, name } = declaration;
    if (initializer !== undefined) {
      const prefix = expressionPrefix(initializer, possible);
      if (prefix === undefined) return undefined;
      if (prefix.suspends) return { roots: [...roots, ...prefix.roots], suspends: true };
    }
    if (possible === undefined && hasAwait(name)) return undefined;
    roots.push(declaration);
  }
  return { roots, suspends: false };
}

/** Comma operands run in order. An await drops the pending suffix but still evaluates its operand. */
function expressionPrefix(root: Expression, possible: 'possible'): Prefix;
function expressionPrefix(root: Expression, possible: 'possible' | undefined): Prefix | undefined;
function expressionPrefix(root: Expression, possible: 'possible' | undefined): Prefix | undefined {
  const roots: Expression[] = [];
  const pending = [root];
  let suspends = false;
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const expression = unwrapped(next);
    if (isAwaitExpression(expression)) {
      suspends = true;
      pending.length = 0;
      pending.push(expression.expression);
    } else if (
      isBinaryExpression(expression) &&
      expression.operatorToken.kind === SyntaxKind.CommaToken
    ) {
      pending.push(expression.right, expression.left);
    } else {
      if (possible === undefined && hasAwait(expression)) return undefined;
      roots.push(next);
    }
  }
  return { roots, suspends };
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
