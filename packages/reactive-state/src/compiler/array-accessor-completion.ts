import {
  type BreakOrContinueStatement,
  type CatchClause,
  type CaseOrDefaultClause,
  type DoStatement,
  type Expression,
  type IfStatement,
  isArrayLiteralExpression,
  isArrowFunction,
  isBlock,
  isBreakOrContinueStatement,
  isBreakStatement,
  isCaseBlock,
  isCaseClause,
  isComputedPropertyName,
  isDefaultClause,
  isDoStatement,
  isEmptyStatement,
  isExpressionStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isIfStatement,
  isLabeledStatement,
  isLiteralExpression,
  isMethodDeclaration,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  isSourceFile,
  isStringLiteral,
  isSwitchStatement,
  isThrowStatement,
  isTryStatement,
  isVariableDeclaration,
  isVariableStatement,
  isVoidExpression,
  isWhileStatement,
  type Node,
  type ObjectLiteralExpression,
  type Statement,
  type SwitchStatement,
  SyntaxKind,
  type TryStatement,
} from 'typescript/ast';

import { isSignedNumber, unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { isConstant } from './constant-statements.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedCondition } from './framed-sources.ts';
import { jumpTarget, loopBody } from './framed-writes.ts';
import { constantValue } from './numbers.ts';

interface Completion {
  readonly normal: boolean;
  readonly returnsValue: boolean;
  readonly returnsBare: boolean;
  readonly throws: boolean;
  readonly breaks: ReadonlySet<Node>;
  readonly continues: ReadonlySet<Node>;
}
export type AccessorVisit = (child: Node, certain: boolean, afterPossibleThrow?: boolean) => void;
const NO_JUMPS: ReadonlySet<Node> = new Set();
const NORMAL: Completion = {
  normal: true,
  returnsValue: false,
  returnsBare: false,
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
  const root = unwrapped(expression);
  if (!isArrayLiteralExpression(root) && !isObjectLiteralExpression(root))
    return !quietLiteralLeaf(root);
  const pending: Expression[] = [root];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const value = unwrapped(each);
    if (quietLiteralLeaf(value)) continue;
    if (isArrayLiteralExpression(value)) {
      for (const element of value.elements) pending.push(element);
    } else if (!isObjectLiteralExpression(value) || !literalFields(value, pending)) return true;
  }
  return false;
}

function quietLiteralLeaf(value: Expression): boolean {
  return (
    isLiteralExpression(value) ||
    isSignedNumber(value) ||
    isArrowFunction(value) ||
    isFunctionExpression(value) ||
    isOmittedExpression(value) ||
    value.kind === SyntaxKind.NullKeyword ||
    value.kind === SyntaxKind.TrueKeyword ||
    value.kind === SyntaxKind.FalseKeyword
  );
}

/** A plain record evaluates its value initializers. Its methods and accessors remain deferred. */
function literalFields(record: ObjectLiteralExpression, pending: Expression[]): boolean {
  for (const property of record.properties) {
    if (isSpreadAssignment(property) || isComputedPropertyName(property.name)) return false;
    if (isPropertyAssignment(property)) pending.push(property.initializer);
    else if (
      !isMethodDeclaration(property) &&
      !isGetAccessorDeclaration(property) &&
      !isSetAccessorDeclaration(property)
    )
      return false;
  }
  return true;
}

function alternatives(left: Completion, right: Completion): Completion {
  return {
    normal: left.normal || right.normal,
    returnsValue: left.returnsValue || right.returnsValue,
    returnsBare: left.returnsBare || right.returnsBare,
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
  return protectedCode && conditionMayThrow(node.expression) ? alternatives(flow, THROWN) : flow;
}

/** Knowing the result of a successful test does not establish that a captured name is initialized. */
function conditionMayThrow(expression: Expression): boolean {
  let value = unwrapped(expression);
  while (isPrefixUnaryExpression(value) && value.operator === SyntaxKind.ExclamationToken)
    value = unwrapped(value.operand);
  if (!isIdentifier(value)) return accessorExpressionMayThrow(value);
  const binding = frameDeclarationOf(value);
  if (binding === undefined || !isVariableDeclaration(binding) || binding.end > value.pos)
    return true;
  const statement = binding.parent.parent;
  return (
    !isVariableStatement(statement) ||
    (!isBlock(statement.parent) && !isSourceFile(statement.parent)) ||
    executionOwner(binding) !== executionOwner(value)
  );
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
  return finalized(tryBodyFlow(node, protectedCode), node.finallyBlock, protectedCode);
}

function tryBodyFlow(node: TryStatement, protectedCode: boolean): Completion {
  const { catchClause, tryBlock } = node;
  const flow = statementFlow(tryBlock, protectedCode || catchClause !== undefined);
  if (catchClause === undefined || !flow.throws || catchBindingAlwaysFails(node, catchClause))
    return flow;
  return alternatives({ ...flow, throws: false }, catchFlow(catchClause, protectedCode));
}

function hasCompletion(flow: Completion): boolean {
  return flow.normal || hasAbruptCompletion(flow);
}

function hasAbruptCompletion(flow: Completion): boolean {
  return accessorReturns(flow) || flow.throws || flow.breaks.size > 0 || flow.continues.size > 0;
}

/** Either kind of return exits a called body before its later operations. */
export function accessorReturns(flow: Completion): boolean {
  return flow.returnsBare || flow.returnsValue;
}

function catchFlow(catchClause: CatchClause, protectedCode: boolean): Completion {
  const flow = statementFlow(catchClause.block, protectedCode);
  return protectedCode && catchBindingMayThrow(catchClause) ? alternatives(flow, THROWN) : flow;
}

function finalized(
  flow: Completion,
  finallyBlock: TryStatement['finallyBlock'],
  protectedCode: boolean,
): Completion {
  if (finallyBlock === undefined || !hasCompletion(flow)) return flow;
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
  readonly testsThrow: boolean;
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
  const testsThrow =
    accessorExpressionMayThrow(node.expression) ||
    selectors.some((selector) => accessorExpressionMayThrow(selector));
  const selection = { selectors, entries, misses: !matched && fallback === undefined, testsThrow };
  SWITCH_SELECTIONS.set(node, selection);
  return selection;
}

/**
 * A later switch entry can jump over an earlier lexical declaration. Reaching the read by
 * falling through that declaration is safe when the selector admits no intervening entry.
 */
export function switchMaySkipBinding(declaration: CaseOrDefaultClause, read: Node): boolean {
  const block = declaration.parent;
  if (!isCaseBlock(block) || !isSwitchStatement(block.parent)) return true;
  let clause = read;
  while (clause.parent !== block) {
    if (isSourceFile(clause)) return true;
    clause = clause.parent;
  }
  if (!isCaseClause(clause) && !isDefaultClause(clause)) return true;
  if (isCaseClause(clause) && read.end <= clause.expression.end) return true;
  if (clause === declaration) return false;
  for (const entry of switchSelection(block.parent).entries)
    if (declaration.end <= entry.pos && entry.pos <= clause.pos) return true;
  return false;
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
  return { ...boundary, throws: boundary.throws || (protectedCode && selection.testsThrow) };
}

/** Falling through a clause enters its statements without testing its selector. */
export function accessorSwitchChildren(node: SwitchStatement, visit: AccessorVisit): void {
  visit(node.expression, true);
  const selection = switchSelection(node);
  for (const selector of selection.selectors) visit(selector, false);
  const definite = !selection.misses && !selection.testsThrow && selection.entries.size === 1;
  let fallingThrough = false;
  let certainFallthrough = false;
  for (const clause of node.caseBlock.clauses) {
    const entry = selection.entries.has(clause);
    if (!fallingThrough && !entry) continue;
    const certain: boolean = (entry && definite) || certainFallthrough;
    visit(clause, certain);
    const flow = accessorStatements(clause.statements, certain);
    fallingThrough = flow.normal;
    certainFallthrough = certain && flow.normal && !hasAbruptCompletion(flow);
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
      returnsValue: node.expression !== undefined,
      returnsBare: node.expression === undefined,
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
  let returnsValue = false;
  let returnsBare = false;
  let throws = false;
  let afterPossibleThrow = false;
  const breaks = new Set<Node>();
  const continues = new Set<Node>();
  for (const statement of statements) {
    visit?.(
      statement,
      !returnsValue && !returnsBare && !throws && breaks.size === 0 && continues.size === 0,
      afterPossibleThrow,
    );
    const next = statementFlow(statement, protectedCode);
    normal = next.normal;
    returnsValue ||= next.returnsValue;
    returnsBare ||= next.returnsBare;
    throws ||= next.throws;
    for (const each of next.breaks) breaks.add(each);
    for (const each of next.continues) continues.add(each);
    if (!normal) break;
    afterPossibleThrow ||= visit !== undefined && statementFlow(statement, true).throws;
  }
  return { normal, returnsValue, returnsBare, throws, breaks, continues };
}

/** A do test follows normal body completion and continues to this loop. */
export function accessorDoChildren(node: DoStatement, visit: AccessorVisit): void {
  visit(node.statement, true);
  const flow = statementFlow(node.statement, false);
  if (!reachesLoopTest(flow, node)) return;
  const certain =
    !accessorReturns(flow) &&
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

/** The possible completions of a thrown path, through its catch and finalizer. */
export function accessorHandlerFlow(node: TryStatement, fromTry: boolean): Completion {
  let flow = THROWN;
  const { catchClause, finallyBlock } = node;
  if (fromTry && catchClause !== undefined && !catchBindingAlwaysFails(node, catchClause)) {
    flow = catchFlow(catchClause, true);
  }
  return finalized(flow, finallyBlock, true);
}

/** A handler can execute only on a throwing path. The finalizer runs for every completion. */
export function accessorTryChildren(node: TryStatement, visit: AccessorVisit): void {
  visit(node.tryBlock, true);
  if (node.catchClause !== undefined && !catchBindingAlwaysFails(node, node.catchClause)) {
    const flow = statementFlow(node.tryBlock, true);
    if (flow.throws)
      visit(
        node.catchClause,
        !flow.normal &&
          !accessorReturns(flow) &&
          flow.breaks.size === 0 &&
          flow.continues.size === 0,
      );
  }
  if (node.finallyBlock !== undefined && hasCompletion(tryBodyFlow(node, true)))
    visit(node.finallyBlock, true);
}
