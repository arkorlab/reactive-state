import {
  isAwaitExpression,
  isBinaryExpression,
  isBlock,
  isExpression,
  isExpressionStatement,
  isForOfStatement,
  isIfStatement,
  isReturnStatement,
  isThrowStatement,
  isVariableStatement,
  type Expression,
  type IfStatement,
  type Node,
  type VariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { isSignedNumber, unwrapped } from './bounded.ts';
import { framedCondition } from './framed-sources.ts';
import { isPrimitiveNonObjectLeaf } from './primitive-assign-sources.ts';

interface Prefix {
  readonly roots: readonly Node[];
  /** A suspension or exit prevents the following work from running synchronously. */
  readonly suspends: boolean;
}

/** Straight-line work stops at a return, throw, or definite first suspension. */
export function immediateBody(body: Node, possible: 'possible'): readonly Node[];
export function immediateBody(body: Node): readonly Node[] | undefined;
export function immediateBody(body: Node, possible?: 'possible'): readonly Node[] | undefined {
  return bodyPrefix(body, possible)?.roots;
}

function bodyPrefix(body: Node, possible: 'possible' | undefined): Prefix | undefined {
  if (!isBlock(body)) return beforeAwait(body, possible);
  const roots: Node[] = [];
  for (const statement of body.statements) {
    const prefix = beforeAwait(statement, possible);
    if (prefix === undefined) return undefined;
    roots.push(...prefix.roots);
    if (prefix.suspends) return { roots, suspends: true };
  }
  return { roots, suspends: false };
}

/** A branch continues immediately when any reachable arm can continue. */
function possibleBranches(node: IfStatement): Prefix {
  const condition = expressionPrefix(node.expression, 'possible');
  if (condition.suspends) return condition;
  const known = framedCondition(node.expression);
  const arms: Prefix[] = [];
  if (known !== false) arms.push(possibleArm(node.thenStatement));
  if (known !== true) arms.push(possibleArm(node.elseStatement));
  return {
    roots: [...condition.roots, ...arms.flatMap((arm) => arm.roots)],
    suspends: arms.every((arm) => arm.suspends),
  };
}

function possibleArm(node: Node | undefined): Prefix {
  return node === undefined
    ? { roots: [], suspends: false }
    : (beforeAwait(node, 'possible') ?? { roots: [node], suspends: false });
}

/** A possible publication retains opaque work without using it as a proof of suspension. */
function beforeAwait(node: Node, possible: 'possible' | undefined): Prefix | undefined {
  if (possible !== undefined) {
    if (isBlock(node)) return bodyPrefix(node, possible);
    if (isIfStatement(node)) return possibleBranches(node);
  }
  const exits = isReturnStatement(node) || isThrowStatement(node);
  // The strict reader keeps iterator acquisition and the first call to next in its effect check.
  if (possible !== undefined && isForOfStatement(node) && node.awaitModifier !== undefined) {
    return { roots: expressionPrefix(node.expression, possible).roots, suspends: true };
  }
  if (!hasAwait(node)) {
    return { roots: [node], suspends: exits };
  }
  if (isVariableStatement(node))
    return declarationPrefix(node.declarationList.declarations, possible);
  const expression = exits || isExpressionStatement(node) ? node.expression : node;
  if (expression !== undefined && isExpression(expression)) {
    const prefix = expressionPrefix(expression, possible);
    if (prefix === undefined || prefix.suspends) return prefix;
  }
  return possible === undefined ? undefined : { roots: [node], suspends: exits };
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
  let awaited: Expression | undefined;
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const expression = unwrapped(next);
    if (isAwaitExpression(expression)) {
      awaited = expression.expression;
      pending.length = 0;
      pending.push(awaited);
    } else if (
      isBinaryExpression(expression) &&
      expression.operatorToken.kind === SyntaxKind.CommaToken
    ) {
      if (next === awaited) awaited = expression.right;
      pending.push(expression.right, expression.left);
    } else {
      // Await reads a possible then getter synchronously after the operand is evaluated.
      if (
        possible === undefined &&
        (hasAwait(expression) ||
          (next === awaited &&
            !isSignedNumber(expression) &&
            !isPrimitiveNonObjectLeaf(expression)))
      )
        return undefined;
      roots.push(next);
    }
  }
  return { roots, suspends: awaited !== undefined };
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
