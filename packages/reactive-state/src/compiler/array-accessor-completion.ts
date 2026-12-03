import {
  type BreakOrContinueStatement,
  type CatchClause,
  type DoStatement,
  type Expression,
  type IfStatement,
  isArrayLiteralExpression,
  isArrowFunction,
  isBlock,
  isBreakOrContinueStatement,
  isBreakStatement,
  isCaseClause,
  isDoStatement,
  isEmptyStatement,
  isExpressionStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isIfStatement,
  isLabeledStatement,
  isLiteralExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isReturnStatement,
  isStringLiteral,
  isSwitchStatement,
  isThrowStatement,
  isTryStatement,
  isVariableStatement,
  isVoidExpression,
  isWhileStatement,
  type Node,
  type Statement,
  type SwitchStatement,
  SyntaxKind,
  type TryStatement,
} from 'typescript/ast';

import { isSignedNumber, unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { framedCondition } from './framed-sources.ts';
import { jumpTarget, loopBody } from './framed-writes.ts';
import { constantValue } from './numbers.ts';
import { isConstant } from './statements.ts';

interface Completion {
  readonly normal: boolean;
  readonly returns: boolean;
  readonly throws: boolean;
  readonly breaks: ReadonlySet<Node>;
  readonly continues: ReadonlySet<Node>;
}
export type AccessorVisit = (child: Node, certain: boolean, afterPossibleThrow?: boolean) => void;
const NO_JUMPS: ReadonlySet<Node> = new Set();
const NORMAL: Completion = {
  normal: true,
  returns: false,
  throws: false,
  breaks: NO_JUMPS,
  continues: NO_JUMPS,
};
const ABRUPT: Completion = { ...NORMAL, normal: false };
const THROWN: Completion = { ...ABRUPT, throws: true };
const FLOW = new WeakMap<Statement, Completion>();
const PROTECTED_FLOW = new WeakMap<Statement, Completion>();

/** Exceptions during an opaque expression's evaluation can transfer control to a catch clause. */
export function accessorExpressionMayThrow(expression: Expression | undefined): boolean {
  if (expression === undefined) return false;
  const value = unwrapped(expression);
  return (
    !isLiteralExpression(value) &&
    !isSignedNumber(value) &&
    !isArrowFunction(value) &&
    !isFunctionExpression(value) &&
    !(isArrayLiteralExpression(value) && value.elements.length === 0) &&
    !(isObjectLiteralExpression(value) && value.properties.length === 0) &&
    value.kind !== SyntaxKind.NullKeyword &&
    value.kind !== SyntaxKind.TrueKeyword &&
    value.kind !== SyntaxKind.FalseKeyword
  );
}

function alternatives(left: Completion, right: Completion): Completion {
  return {
    normal: left.normal || right.normal,
    returns: left.returns || right.returns,
    throws: left.throws || right.throws,
    breaks: combinedJumps(left.breaks, right.breaks),
    continues: combinedJumps(left.continues, right.continues),
  };
}

function combinedJumps(left: ReadonlySet<Node>, right: ReadonlySet<Node>): ReadonlySet<Node> {
  if (left.size === 0) return right;
  if (right.size === 0) return left;
  const combined = new Set(left);
  for (const target of right) combined.add(target);
  return combined;
}

function withoutJump(jumps: ReadonlySet<Node>, target: Node): ReadonlySet<Node> {
  if (!jumps.has(target)) return jumps;
  const remaining = new Set(jumps);
  remaining.delete(target);
  return remaining;
}

function consumeBreak(flow: Completion, target: Node): Completion {
  return {
    ...flow,
    normal: flow.normal || flow.breaks.has(target),
    breaks: withoutJump(flow.breaks, target),
  };
}

function conditionalFlow(node: IfStatement, protectedCode: boolean): Completion {
  const taken = framedCondition(node.expression);
  const yes = taken === false ? NORMAL : statementFlow(node.thenStatement, protectedCode);
  const no =
    taken === true || node.elseStatement === undefined
      ? NORMAL
      : statementFlow(node.elseStatement, protectedCode);
  let flow = no;
  if (taken === true) flow = yes;
  else if (taken === undefined) flow = alternatives(yes, no);
  return protectedCode && taken === undefined && accessorExpressionMayThrow(node.expression)
    ? alternatives(flow, THROWN)
    : flow;
}

/** A destructuring catch binding can fail before the catch block starts. */
export function catchBindingMayThrow({ variableDeclaration }: CatchClause): boolean {
  return variableDeclaration !== undefined && !isIdentifier(variableDeclaration.name);
}

/** A single quiet nullish throw cannot initialize either kind of catch pattern. */
function catchBindingAlwaysFails(node: TryStatement, handler: CatchClause): boolean {
  if (!catchBindingMayThrow(handler) || node.tryBlock.statements.length !== 1) return false;
  const [statement] = node.tryBlock.statements;
  if (statement === undefined || !isThrowStatement(statement)) return false;
  const value = unwrapped(statement.expression);
  return (
    value.kind === SyntaxKind.NullKeyword ||
    (isVoidExpression(value) && !accessorExpressionMayThrow(value.expression)) ||
    (isIdentifier(value) && globalPathOf(value)?.join('.') === 'undefined')
  );
}

/** A normal finally preserves pending exits. An abrupt finally replaces them. */
function tryFlow(node: TryStatement, protectedCode: boolean): Completion {
  const { catchClause, finallyBlock, tryBlock } = node;
  let flow = statementFlow(tryBlock, protectedCode || catchClause !== undefined);
  if (catchClause !== undefined && flow.throws && !catchBindingAlwaysFails(node, catchClause)) {
    const caught = statementFlow(catchClause.block, protectedCode);
    flow = alternatives(
      { ...flow, throws: false },
      { ...caught, throws: caught.throws || (protectedCode && catchBindingMayThrow(catchClause)) },
    );
  }
  if (finallyBlock === undefined) return flow;
  const final = statementFlow(finallyBlock, protectedCode);
  if (!final.normal) return final;
  return { ...alternatives(flow, final), normal: flow.normal };
}

/** A labeled continue reenters its loop, even when several labels wrap that loop. */
function jumpFlow(jump: BreakOrContinueStatement): Completion {
  let target = jumpTarget(jump) ?? jump;
  if (isBreakStatement(jump)) return { ...ABRUPT, breaks: new Set([target]) };
  while (isLabeledStatement(target)) target = target.statement;
  return { ...ABRUPT, continues: new Set([target]) };
}

function reachesLoopTest(flow: Completion, loop: Node): boolean {
  return flow.normal || flow.continues.has(loop);
}

function loopCondition(loop: Statement): boolean | undefined {
  if (isDoStatement(loop) || isWhileStatement(loop)) return framedCondition(loop.expression);
  if (!isForStatement(loop)) return undefined;
  return loop.condition === undefined ? true : framedCondition(loop.condition);
}

function loopHeaderThrows(loop: Statement, reachesTest: boolean): boolean {
  if (isDoStatement(loop)) return reachesTest && accessorExpressionMayThrow(loop.expression);
  if (isWhileStatement(loop)) return accessorExpressionMayThrow(loop.expression);
  if (!isForStatement(loop)) return true;
  return (
    loop.initializer !== undefined ||
    accessorExpressionMayThrow(loop.condition) ||
    (reachesTest && accessorExpressionMayThrow(loop.incrementor))
  );
}

/** Break and continue are local only at the loop they target. */
function loopFlow(loop: Statement, body: Statement, protectedCode: boolean): Completion {
  const truth = loopCondition(loop);
  const canSkipBody = !isDoStatement(loop) && truth !== true;
  const flow = canSkipBody && truth === false ? NORMAL : statementFlow(body, protectedCode);
  const reachesTest = reachesLoopTest(flow, loop);
  return {
    ...flow,
    normal: flow.breaks.has(loop) || canSkipBody || (truth !== true && reachesTest),
    throws: flow.throws || (protectedCode && loopHeaderThrows(loop, reachesTest)),
    breaks: withoutJump(flow.breaks, loop),
    continues: withoutJump(flow.continues, loop),
  };
}

interface SwitchSelection {
  readonly selectors: readonly Expression[];
  readonly entries: ReadonlySet<Node>;
  readonly misses: boolean;
}

const SWITCH_SELECTIONS = new WeakMap<SwitchStatement, SwitchSelection>();

function switchLiteralKey(expression: Expression): string | undefined {
  const value = unwrapped(expression);
  if (value.kind === SyntaxKind.NullKeyword) return 'null';
  if (value.kind === SyntaxKind.TrueKeyword) return 'true';
  if (value.kind === SyntaxKind.FalseKeyword) return 'false';
  const literal =
    isNumericLiteral(value) ||
    isStringLiteral(value) ||
    isNoSubstitutionTemplateLiteral(value) ||
    isSignedNumber(value)
      ? constantValue(value)
      : undefined;
  return literal === undefined ? undefined : `${typeof literal}:${String(literal)}`;
}

/** Selector search stops at a definite match even when earlier cases could also match. */
function switchSelection(node: SwitchStatement): SwitchSelection {
  const known = SWITCH_SELECTIONS.get(node);
  if (known !== undefined) return known;
  const value = switchLiteralKey(node.expression);
  const selectors: Expression[] = [];
  const entries = new Set<Node>();
  let fallback: Node | undefined;
  let matched = false;
  for (const clause of node.caseBlock.clauses) {
    if (!isCaseClause(clause)) {
      fallback = clause;
      continue;
    }
    if (matched) continue;
    selectors.push(clause.expression);
    const compared = switchLiteralKey(clause.expression);
    matched = value !== undefined && value === compared;
    if (matched || value === undefined || compared === undefined) entries.add(clause);
  }
  if (!matched && fallback !== undefined) entries.add(fallback);
  const selection = { selectors, entries, misses: !matched && fallback === undefined };
  SWITCH_SELECTIONS.set(node, selection);
  return selection;
}

/** Each possible case entry can fall through into the suffix following that case. */
function switchFlow(node: SwitchStatement, protectedCode: boolean): Completion {
  const selection = switchSelection(node);
  let entries = selection.misses ? NORMAL : ABRUPT;
  let suffix = NORMAL;
  for (const clause of node.caseBlock.clauses.toReversed()) {
    const flow = accessorStatements(clause.statements, protectedCode);
    suffix = flow.normal ? { ...alternatives(flow, suffix), normal: suffix.normal } : flow;
    if (selection.entries.has(clause)) entries = alternatives(entries, suffix);
  }
  const boundary = consumeBreak(entries, node);
  const testsThrow =
    accessorExpressionMayThrow(node.expression) ||
    selection.selectors.some((each) => accessorExpressionMayThrow(each));
  return { ...boundary, throws: boundary.throws || (protectedCode && testsThrow) };
}

/** Falling through a clause enters its statements without testing its selector. */
export function accessorSwitchChildren(node: SwitchStatement, visit: AccessorVisit): void {
  visit(node.expression, true);
  const selection = switchSelection(node);
  for (const selector of selection.selectors) visit(selector, false);
  let fallingThrough = false;
  for (const clause of node.caseBlock.clauses) {
    if (!fallingThrough && !selection.entries.has(clause)) continue;
    visit(clause, false);
    fallingThrough = accessorStatements(clause.statements, false).normal;
  }
}

/** Keep throws distinct from other abrupt completions so only throws enter a handler. */
function statementFlow(node: Statement, protectedCode: boolean): Completion {
  const cache = protectedCode ? PROTECTED_FLOW : FLOW;
  const cached = cache.get(node);
  if (cached !== undefined) return cached;
  const flow = flowOf(node, protectedCode);
  cache.set(node, flow);
  return flow;
}

function flowOf(node: Statement, protectedCode: boolean): Completion {
  if (isReturnStatement(node))
    return {
      ...ABRUPT,
      returns: true,
      throws: protectedCode && accessorExpressionMayThrow(node.expression),
    };
  if (isThrowStatement(node)) return THROWN;
  if (isBreakOrContinueStatement(node)) return jumpFlow(node);
  if (isBlock(node)) return accessorStatements(node.statements, protectedCode);
  if (isIfStatement(node)) return conditionalFlow(node, protectedCode);
  if (isTryStatement(node)) return tryFlow(node, protectedCode);
  if (isSwitchStatement(node)) return switchFlow(node, protectedCode);
  if (isLabeledStatement(node))
    return consumeBreak(statementFlow(node.statement, protectedCode), node);
  const body = loopBody(node);
  if (body !== undefined) return loopFlow(node, body, protectedCode);
  return protectedCode && opaqueStatementThrows(node) ? { ...NORMAL, throws: true } : NORMAL;
}

/** Plain literal expressions and lexical bindings do not execute application code. */
function opaqueStatementThrows(node: Statement): boolean {
  if (isEmptyStatement(node) || isFunctionDeclaration(node)) return false;
  if (isExpressionStatement(node)) return accessorExpressionMayThrow(node.expression);
  if (!isVariableStatement(node) || !isConstant(node)) return true;
  return node.declarationList.declarations.some(
    ({ name, initializer }) => !isIdentifier(name) || accessorExpressionMayThrow(initializer),
  );
}

/** Visit only statement prefixes that can run and propagate every accumulated exit. */
export function accessorStatements(
  statements: readonly Statement[],
  protectedCode: boolean,
  visit?: AccessorVisit,
): Completion {
  let normal = true;
  let returns = false;
  let throws = false;
  let afterPossibleThrow = false;
  const breaks = new Set<Node>();
  const continues = new Set<Node>();
  for (const statement of statements) {
    visit?.(
      statement,
      !returns && !throws && breaks.size === 0 && continues.size === 0,
      afterPossibleThrow,
    );
    const next = statementFlow(statement, protectedCode);
    normal = next.normal;
    returns ||= next.returns;
    throws ||= next.throws;
    for (const each of next.breaks) breaks.add(each);
    for (const each of next.continues) continues.add(each);
    if (!normal) break;
    afterPossibleThrow ||= visit !== undefined && statementFlow(statement, true).throws;
  }
  return { normal, returns, throws, breaks, continues };
}

/** A do test follows normal body completion and continues to this loop. */
export function accessorDoChildren(node: DoStatement, visit: AccessorVisit): void {
  visit(node.statement, true);
  const flow = statementFlow(node.statement, false);
  if (!reachesLoopTest(flow, node)) return;
  const certain =
    !flow.returns &&
    !flow.throws &&
    flow.breaks.size === 0 &&
    withoutJump(flow.continues, node).size === 0;
  visit(node.expression, certain, statementFlow(node.statement, true).throws);
}

/** A failed catch binding can skip the selected handler's body. */
export function accessorCatchChildren(node: CatchClause, visit: AccessorVisit): void {
  if (node.variableDeclaration !== undefined) visit(node.variableDeclaration, true);
  visit(node.block, true, catchBindingMayThrow(node));
}

/** A normal catch or a finalizer that overrides a pending exception can resume the caller. */
export function accessorResumingHandler(node: TryStatement, fromTry: boolean): boolean {
  if (node.finallyBlock !== undefined) {
    const final = statementFlow(node.finallyBlock, true);
    if (final.returns || final.breaks.size > 0 || final.continues.size > 0) return true;
    if (!final.normal) return false;
  }
  if (!fromTry || node.catchClause === undefined || catchBindingAlwaysFails(node, node.catchClause))
    return false;
  const flow = statementFlow(node.catchClause.block, false);
  return flow.normal || flow.returns || flow.breaks.size > 0 || flow.continues.size > 0;
}

/** A handler can execute only on a throwing path. The finalizer runs for every completion. */
export function accessorTryChildren(node: TryStatement, visit: AccessorVisit): void {
  visit(node.tryBlock, true);
  if (node.catchClause !== undefined && !catchBindingAlwaysFails(node, node.catchClause)) {
    const flow = statementFlow(node.tryBlock, true);
    if (flow.throws)
      visit(
        node.catchClause,
        !flow.normal && !flow.returns && flow.breaks.size === 0 && flow.continues.size === 0,
      );
  }
  if (node.finallyBlock !== undefined) visit(node.finallyBlock, true);
}
