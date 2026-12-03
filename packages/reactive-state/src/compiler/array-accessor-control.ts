import {
  type BinaryExpression,
  type Expression,
  isBinaryExpression,
  isBlock,
  isCaseBlock,
  isCaseClause,
  isCatchClause,
  isCallExpression,
  isElementAccessExpression,
  isConditionalExpression,
  isDefaultClause,
  isDoStatement,
  isConstructorDeclaration,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isIdentifier,
  isIfStatement,
  isLiteralExpression,
  isObjectLiteralExpression,
  isArrayLiteralExpression,
  isNewExpression,
  isNonNullExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isSwitchStatement,
  isTryStatement,
  isVariableDeclarationList,
  isVoidExpression,
  isWhileStatement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import {
  accessorCatchChildren,
  accessorDoChildren,
  accessorExpressionMayThrow,
  type AccessorVisit,
  accessorStatements,
  accessorSwitchChildren,
  accessorTryChildren,
} from './array-accessor-completion.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { constantOrigin, framedCondition } from './framed-sources.ts';
import { definedExpressions } from './held-class-methods.ts';

/** A known condition selects its arm. Either possible arm of an unknown condition can be skipped. */
function branches(
  condition: Expression,
  yes: Node,
  no: Node | undefined,
  visit: AccessorVisit,
): void {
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

/** Commas evaluate both operands in order. Logical operators may skip the right operand. */
function binaryChildren(node: BinaryExpression, visit: AccessorVisit): boolean {
  const kind = node.operatorToken.kind;
  if (kind === SyntaxKind.CommaToken) {
    visit(node.left, true);
    visit(node.right, true, accessorExpressionMayThrow(node.left));
    return true;
  }
  const test = LOGICAL.get(kind);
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
function chainChildren(node: Node, visit: AccessorVisit): boolean {
  if (!chainLink(node)) return false;
  visit(node.expression, true);
  const reach = accessorChainReach(node);
  if (reach === 'never') return true;
  const certain = reach === 'always';
  if (isCallExpression(node)) {
    visitInOrder(node.arguments, visit, accessorExpressionMayThrow, certain);
    return true;
  }
  node.forEachChild((child) => {
    if (child !== node.expression) visit(child, certain);
  });
  return true;
}

/** Later operands can be skipped by a throw during an earlier evaluated operand. */
function visitInOrder<T extends Node>(
  children: readonly T[],
  visit: AccessorVisit,
  mayThrow: (child: T) => boolean,
  certain = true,
): void {
  let afterPossibleThrow = false;
  for (const child of children) {
    visit(child, certain, afterPossibleThrow);
    afterPossibleThrow ||= mayThrow(child);
  }
}

/** Arguments, array elements and declarators evaluate in source order. */
function orderedChildren(node: Node, visit: AccessorVisit): boolean {
  if (isNewExpression(node)) {
    visit(node.expression, true);
    if (node.arguments !== undefined)
      visitInOrder(node.arguments, visit, accessorExpressionMayThrow);
    return true;
  }
  if (isArrayLiteralExpression(node)) {
    visitInOrder(
      node.elements,
      visit,
      (element) => !isOmittedExpression(element) && accessorExpressionMayThrow(element),
    );
    return true;
  }
  if (isVariableDeclarationList(node)) {
    visitInOrder(
      node.declarations,
      visit,
      ({ name, initializer }) => !isIdentifier(name) || accessorExpressionMayThrow(initializer),
    );
    return true;
  }
  return false;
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
export function accessorExecutionChildren(node: Node, visit: AccessorVisit): void {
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
  if (isBinaryExpression(node) && binaryChildren(node, visit)) return;
  if (chainChildren(node, visit) || orderedChildren(node, visit)) return;
  if (isTryStatement(node)) {
    accessorTryChildren(node, visit);
    return;
  }
  if (isCatchClause(node)) {
    accessorCatchChildren(node, visit);
    return;
  }
  if (isSwitchStatement(node)) {
    accessorSwitchChildren(node, visit);
    return;
  }
  if (isBlock(node) || isSourceFile(node) || isCaseClause(node) || isDefaultClause(node)) {
    accessorStatements(node.statements, false, visit);
    return;
  }
  node.forEachChild((child) => {
    visit(child, certainChild(node, child));
  });
}
