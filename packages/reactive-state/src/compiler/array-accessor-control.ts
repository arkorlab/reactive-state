import {
  type BinaryExpression,
  type Expression,
  isBinaryExpression,
  isBlock,
  isCaseBlock,
  isCaseClause,
  isCallExpression,
  isElementAccessExpression,
  isConditionalExpression,
  isDefaultClause,
  isDoStatement,
  isConstructorDeclaration,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isIfStatement,
  isLiteralExpression,
  isObjectLiteralExpression,
  isArrayLiteralExpression,
  isNonNullExpression,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isTryStatement,
  isVoidExpression,
  isWhileStatement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import {
  accessorDoChildren,
  accessorStatements,
  accessorTryChildren,
} from './array-accessor-completion.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { constantOrigin, framedCondition } from './framed-sources.ts';
import { definedExpressions } from './held-class-methods.ts';

type Visit = (child: Node, certain: boolean) => void;

/** A known condition selects its arm. Either possible arm of an unknown condition can be skipped. */
function branches(condition: Expression, yes: Node, no: Node | undefined, visit: Visit): void {
  visit(condition, true);
  const taken = framedCondition(condition);
  if (taken !== false) visit(yes, taken === true);
  if (no !== undefined && taken !== true) visit(no, taken === false);
}

const LOGICAL: ReadonlyMap<SyntaxKind, 'truthy' | 'falsy' | 'nullish'> = new Map([
  [SyntaxKind.AmpersandAmpersandEqualsToken, 'truthy'],
  [SyntaxKind.AmpersandAmpersandToken, 'truthy'],
  [SyntaxKind.BarBarEqualsToken, 'falsy'],
  [SyntaxKind.BarBarToken, 'falsy'],
  [SyntaxKind.QuestionQuestionEqualsToken, 'nullish'],
  [SyntaxKind.QuestionQuestionToken, 'nullish'],
]);

/** Short-circuit operators evaluate the left operand even when they skip the right operand. */
function logicalChildren(node: BinaryExpression, visit: Visit): boolean {
  const test = LOGICAL.get(node.operatorToken.kind);
  if (test === undefined) return false;
  let take: boolean | undefined;
  if (test === 'nullish') take = nullish(node.left);
  else {
    const truth = framedCondition(node.left);
    if (truth !== undefined) take = truth === (test === 'truthy');
  }
  visit(node.left, true);
  if (take !== false) visit(node.right, take === true);
  return true;
}

/** Written values determine which side of nullish coalescing is reachable. */
function nullish(left: Expression): boolean | undefined {
  const value = constantOrigin(left) ?? unwrapped(left);
  if (
    value.kind === SyntaxKind.NullKeyword ||
    isVoidExpression(value) ||
    globalPathOf(value)?.join('.') === 'undefined'
  )
    return true;
  if (
    isLiteralExpression(value) ||
    isArrayLiteralExpression(value) ||
    isObjectLiteralExpression(value) ||
    value.kind === SyntaxKind.TrueKeyword ||
    value.kind === SyntaxKind.FalseKeyword
  )
    return false;
  return undefined;
}

type Reach = 'always' | 'possible' | 'never';
const CHAINS = new WeakMap<Node, Reach>();

function chainLink(node: Node) {
  return (
    isCallExpression(node) ||
    isPropertyAccessExpression(node) ||
    isElementAccessExpression(node) ||
    isNonNullExpression(node)
  );
}

/** Parentheses end an optional chain. Each uninterrupted link shares earlier short-circuit decisions. */
export function accessorChainReach(node: Node): Reach {
  let at = node;
  const path = [];
  let reach: Reach = 'always';
  while (chainLink(at)) {
    const known = CHAINS.get(at);
    if (known !== undefined) {
      reach = known;
      break;
    }
    path.push(at);
    at = at.expression;
  }
  for (const step of path.toReversed()) {
    if (reach !== 'never' && !isNonNullExpression(step) && step.questionDotToken !== undefined) {
      const skip = nullish(step.expression);
      if (skip === true) reach = 'never';
      else if (skip === undefined) reach = 'possible';
    }
    CHAINS.set(step, reach);
  }
  return reach;
}

/** The receiver is evaluated before testing it; call arguments and element keys can be skipped. */
function chainChildren(node: Node, visit: Visit): boolean {
  if (!chainLink(node)) return false;
  visit(node.expression, true);
  const reach = accessorChainReach(node);
  if (reach !== 'never')
    node.forEachChild((child) => {
      if (child !== node.expression) visit(child, reach === 'always');
    });
  return true;
}

/** Loop bodies and switch clauses may never execute when their enclosing node runs. */
function certainChild(node: Node, child: Node): boolean {
  if (isForOfStatement(node) || isForInStatement(node)) return child === node.expression;
  if (isForStatement(node)) {
    const { initializer, condition } = node;
    return (
      (initializer !== undefined && child === initializer) ||
      (condition !== undefined && child === condition)
    );
  }
  return !isCaseBlock(node);
}

/** Only evaluated children contribute installations. Possible paths carry incomplete execution. */
export function accessorExecutionChildren(node: Node, visit: Visit): void {
  if (isAnswering(node) || isConstructorDeclaration(node) || isSetAccessorDeclaration(node)) {
    for (const definition of definedExpressions(node)) visit(definition, true);
    return;
  }
  if (isDoStatement(node)) {
    accessorDoChildren(node, visit);
    return;
  }
  if (isWhileStatement(node)) {
    branches(node.expression, node.statement, undefined, visit);
    return;
  }
  if (isIfStatement(node)) {
    branches(node.expression, node.thenStatement, node.elseStatement, visit);
    return;
  }
  if (isConditionalExpression(node)) {
    branches(node.condition, node.whenTrue, node.whenFalse, visit);
    return;
  }
  if (isBinaryExpression(node) && logicalChildren(node, visit)) return;
  if (chainChildren(node, visit)) return;
  if (isTryStatement(node)) {
    accessorTryChildren(node, visit);
    return;
  }
  if (isCaseClause(node)) visit(node.expression, true);
  if (isBlock(node) || isSourceFile(node) || isCaseClause(node) || isDefaultClause(node)) {
    accessorStatements(node.statements, false, visit);
    return;
  }
  node.forEachChild((child) => {
    visit(child, certainChild(node, child));
  });
}
