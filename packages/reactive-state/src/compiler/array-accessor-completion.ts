import {
  type BreakOrContinueStatement,
  type DoStatement,
  type Expression,
  type IfStatement,
  isBlock,
  isBreakOrContinueStatement,
  isBreakStatement,
  isCaseClause,
  isDoStatement,
  isEmptyStatement,
  isForStatement,
  isFunctionDeclaration,
  isIfStatement,
  isLabeledStatement,
  isLiteralExpression,
  isReturnStatement,
  isSwitchStatement,
  isThrowStatement,
  isTryStatement,
  isWhileStatement,
  type Node,
  type Statement,
  type SwitchStatement,
  SyntaxKind,
  type TryStatement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedCondition } from './framed-sources.ts';
import { jumpTarget, loopBody } from './framed-writes.ts';

interface Completion {
  readonly normal: boolean;
  readonly returns: boolean;
  readonly throws: boolean;
  readonly breaks: ReadonlySet<Node>;
  readonly continues: ReadonlySet<Node>;
}
type Visit = (child: Node, certain: boolean) => void;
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
function canThrow(expression: Expression | undefined): boolean {
  if (expression === undefined) return false;
  const value = unwrapped(expression);
  return (
    !isLiteralExpression(value) &&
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
  return protectedCode && taken === undefined && canThrow(node.expression)
    ? alternatives(flow, THROWN)
    : flow;
}

/** A normal finally preserves pending exits. An abrupt finally replaces them. */
function tryFlow(node: TryStatement, protectedCode: boolean): Completion {
  const { catchClause, finallyBlock, tryBlock } = node;
  let flow = statementFlow(tryBlock, protectedCode || catchClause !== undefined);
  if (catchClause !== undefined && flow.throws) {
    flow = alternatives(
      { ...flow, throws: false },
      statementFlow(catchClause.block, protectedCode),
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
  if (isDoStatement(loop)) return reachesTest && canThrow(loop.expression);
  if (isWhileStatement(loop)) return canThrow(loop.expression);
  if (!isForStatement(loop)) return true;
  return (
    loop.initializer !== undefined ||
    canThrow(loop.condition) ||
    (reachesTest && canThrow(loop.incrementor))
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

/** Each possible case entry can fall through into the suffix following that case. */
function switchFlow(node: SwitchStatement, protectedCode: boolean): Completion {
  let entries = ABRUPT;
  let suffix = NORMAL;
  let hasDefault = false;
  let testsThrow = canThrow(node.expression);
  for (const clause of node.caseBlock.clauses.toReversed()) {
    if (isCaseClause(clause)) testsThrow ||= canThrow(clause.expression);
    else hasDefault = true;
    const flow = accessorStatements(clause.statements, protectedCode);
    suffix = flow.normal ? { ...alternatives(flow, suffix), normal: suffix.normal } : flow;
    entries = alternatives(entries, suffix);
  }
  const combined = hasDefault ? entries : alternatives(entries, NORMAL);
  const boundary = consumeBreak(combined, node);
  return { ...boundary, throws: boundary.throws || (protectedCode && testsThrow) };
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
    return { ...ABRUPT, returns: true, throws: protectedCode && canThrow(node.expression) };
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
  return protectedCode && !isEmptyStatement(node) && !isFunctionDeclaration(node)
    ? { ...NORMAL, throws: true }
    : NORMAL;
}

/** Visit only statement prefixes that can run and propagate every accumulated exit. */
export function accessorStatements(
  statements: readonly Statement[],
  protectedCode: boolean,
  visit?: Visit,
): Completion {
  let normal = true;
  let returns = false;
  let throws = false;
  const breaks = new Set<Node>();
  const continues = new Set<Node>();
  for (const statement of statements) {
    visit?.(statement, !returns && !throws && breaks.size === 0 && continues.size === 0);
    const next = statementFlow(statement, protectedCode);
    normal = next.normal;
    returns ||= next.returns;
    throws ||= next.throws;
    for (const each of next.breaks) breaks.add(each);
    for (const each of next.continues) continues.add(each);
    if (!normal) break;
  }
  return { normal, returns, throws, breaks, continues };
}

/** A do test follows normal body completion and continues to this loop. */
export function accessorDoChildren(node: DoStatement, visit: Visit): void {
  visit(node.statement, true);
  const flow = statementFlow(node.statement, false);
  if (!reachesLoopTest(flow, node)) return;
  const certain =
    !flow.returns &&
    !flow.throws &&
    flow.breaks.size === 0 &&
    withoutJump(flow.continues, node).size === 0;
  visit(node.expression, certain);
}

/** A handler can execute only on a throwing path. The finalizer runs for every completion. */
export function accessorTryChildren(node: TryStatement, visit: Visit): void {
  visit(node.tryBlock, true);
  if (node.catchClause !== undefined) {
    const flow = statementFlow(node.tryBlock, true);
    if (flow.throws)
      visit(
        node.catchClause,
        !flow.normal && !flow.returns && flow.breaks.size === 0 && flow.continues.size === 0,
      );
  }
  if (node.finallyBlock !== undefined) visit(node.finallyBlock, true);
}
