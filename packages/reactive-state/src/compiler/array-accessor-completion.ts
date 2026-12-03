import {
  type Expression,
  type IfStatement,
  isBlock,
  isEmptyStatement,
  isFunctionDeclaration,
  isIfStatement,
  isLiteralExpression,
  isReturnStatement,
  isThrowStatement,
  isTryStatement,
  type Node,
  type Statement,
  SyntaxKind,
  type TryStatement,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedCondition } from './framed-sources.ts';

interface Completion {
  readonly normal: boolean;
  readonly returns: boolean;
  readonly throws: boolean;
}
type Visit = (child: Node, certain: boolean) => void;
const NORMAL: Completion = { normal: true, returns: false, throws: false };
const THROWN: Completion = { normal: false, returns: false, throws: true };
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

/** A normal finally preserves pending returns and throws. An abrupt finally replaces them. */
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
  return {
    normal: flow.normal,
    returns: flow.returns || final.returns,
    throws: flow.throws || final.throws,
  };
}

/** Keep throws distinct from returns so only the throwing paths enter a handler. */
function statementFlow(node: Statement, protectedCode: boolean): Completion {
  const cache = protectedCode ? PROTECTED_FLOW : FLOW;
  const cached = cache.get(node);
  if (cached !== undefined) return cached;
  let flow: Completion = NORMAL;
  if (isReturnStatement(node))
    flow = { normal: false, returns: true, throws: protectedCode && canThrow(node.expression) };
  else if (isThrowStatement(node)) flow = THROWN;
  else if (isBlock(node)) flow = accessorStatements(node.statements, protectedCode);
  else if (isIfStatement(node)) flow = conditionalFlow(node, protectedCode);
  else if (isTryStatement(node)) flow = tryFlow(node, protectedCode);
  else if (protectedCode && !isEmptyStatement(node) && !isFunctionDeclaration(node))
    flow = { ...NORMAL, throws: true };
  cache.set(node, flow);
  return flow;
}

/** Visit only statement prefixes that can run and propagate every accumulated exit. */
export function accessorStatements(
  statements: readonly Statement[],
  protectedCode: boolean,
  visit?: Visit,
): Completion {
  let flow = NORMAL;
  for (const statement of statements) {
    visit?.(statement, !flow.returns && !flow.throws);
    const next = statementFlow(statement, protectedCode);
    flow = {
      normal: next.normal,
      returns: flow.returns || next.returns,
      throws: flow.throws || next.throws,
    };
    if (!next.normal) break;
  }
  return flow;
}

/** A handler can execute only on a throwing path. The finalizer runs for every completion. */
export function accessorTryChildren(node: TryStatement, visit: Visit): void {
  visit(node.tryBlock, true);
  if (node.catchClause !== undefined) {
    const flow = statementFlow(node.tryBlock, true);
    if (flow.throws) visit(node.catchClause, !flow.normal && !flow.returns);
  }
  if (node.finallyBlock !== undefined) visit(node.finallyBlock, true);
}
