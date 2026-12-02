import {
  type BinaryExpression,
  type Expression,
  isBinaryExpression,
  isBlock,
  isCaseBlock,
  isCatchClause,
  isConditionalExpression,
  isConstructorDeclaration,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isIfStatement,
  isLiteralExpression,
  isObjectLiteralExpression,
  isArrayLiteralExpression,
  isReturnStatement,
  isSetAccessorDeclaration,
  isSourceFile,
  isThrowStatement,
  isVoidExpression,
  isWhileStatement,
  type Node,
  type Statement,
  SyntaxKind,
} from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { constantOrigin, framedCondition } from './framed-sources.ts';
import { definedExpressions } from './held-class-methods.ts';

type Visit = (child: Node, certain: boolean) => void;
type Flow = 'continues' | 'possible' | 'stops';
const FLOW = new WeakMap<Statement, Flow>();

/** An early exit inside a block or conditional can also make its following statements optional. */
function statementFlow(node: Statement): Flow {
  const cached = FLOW.get(node);
  if (cached !== undefined) return cached;
  let flow: Flow = 'continues';
  if (isReturnStatement(node) || isThrowStatement(node)) flow = 'stops';
  else if (isBlock(node)) flow = precedingFlow(node.statements);
  else if (isIfStatement(node)) {
    const condition = framedCondition(node.expression);
    const yes = condition === false ? 'continues' : statementFlow(node.thenStatement);
    const no =
      condition === true || node.elseStatement === undefined
        ? 'continues'
        : statementFlow(node.elseStatement);
    if (condition === true) flow = yes;
    else if (condition === false || yes === no) flow = no;
    else flow = 'possible';
  }
  FLOW.set(node, flow);
  return flow;
}

function precedingFlow(statements: readonly Statement[], visit?: Visit): Flow {
  let flow: Flow = 'continues';
  for (const statement of statements) {
    visit?.(statement, flow === 'continues');
    const next = statementFlow(statement);
    if (next === 'stops') return next;
    if (next === 'possible') flow = next;
  }
  return flow;
}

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

/** Loop bodies and switch or catch clauses may never execute when their enclosing node runs. */
function certainChild(node: Node, child: Node): boolean {
  if (isForOfStatement(node) || isForInStatement(node)) return child === node.expression;
  if (isForStatement(node)) {
    const { initializer, condition } = node;
    return (
      (initializer !== undefined && child === initializer) ||
      (condition !== undefined && child === condition)
    );
  }
  return !isCaseBlock(node) && !isCatchClause(child);
}

/** Only evaluated children contribute installations. Possible paths carry incomplete execution. */
export function accessorExecutionChildren(node: Node, visit: Visit): void {
  if (isAnswering(node) || isConstructorDeclaration(node) || isSetAccessorDeclaration(node)) {
    for (const definition of definedExpressions(node)) visit(definition, true);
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
  if (isBlock(node) || isSourceFile(node)) {
    precedingFlow(node.statements, visit);
    return;
  }
  node.forEachChild((child) => {
    visit(child, certainChild(node, child));
  });
}
