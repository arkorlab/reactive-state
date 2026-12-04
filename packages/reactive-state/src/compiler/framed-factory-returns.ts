import {
  type Block,
  type Expression,
  isBlock,
  isExpressionStatement,
  isFunctionDeclaration,
  isIfStatement,
  isInterfaceDeclaration,
  isReturnStatement,
  isTypeAliasDeclaration,
  isVariableStatement,
  type Node,
  type Statement,
  type VariableStatement,
} from 'typescript/ast';

import { framedCondition } from './framed-sources.ts';

/** Reachable synchronous returns within written if branches, without evaluating application effects. */
export function framedFactoryReturns(
  body: Block,
  constant: (statement: VariableStatement) => boolean,
  statementEffects = false,
  through?: Node,
): readonly Expression[] | undefined {
  const flow: FactoryFlow = {
    constant,
    statementEffects,
    through,
    pending: [body.statements],
    seen: new Set(),
    values: [],
  };
  for (
    let statements = flow.pending.pop();
    statements !== undefined;
    statements = flow.pending.pop()
  ) {
    if (!collectStatements(statements, flow)) return undefined;
  }
  return flow.values;
}

interface FactoryFlow {
  readonly statementEffects: boolean;
  readonly through: Node | undefined;
  readonly constant: (statement: VariableStatement) => boolean;
  readonly pending: (readonly Statement[])[];
  readonly seen: Set<Statement>;
  readonly values: Expression[];
}

/** Each statement and its one syntactic continuation are processed once, retaining early returns. */
function collectStatements(statements: readonly Statement[], flow: FactoryFlow): boolean {
  for (const [index, statement] of statements.entries()) {
    if (flow.seen.has(statement)) break;
    flow.seen.add(statement);
    if (isReturnStatement(statement)) {
      if (statement.expression !== undefined) flow.values.push(statement.expression);
      break;
    }
    if (isBlock(statement) || isIfStatement(statement)) {
      const rest = statements.slice(index + 1);
      flow.pending.push(
        ...branchStatements(statement, flow.through).map((branch) => [...branch, ...rest]),
      );
      break;
    }
    if (
      !(flow.statementEffects && isExpressionStatement(statement)) &&
      !transparentStatement(statement, flow.constant)
    )
      return false;
  }
  return true;
}

/** Each possible if branch continues at the same suffix; known conditions exclude the other branch. */
function branchStatements(
  statement: Statement,
  through: Node | undefined,
): readonly (readonly Statement[])[] {
  if (isBlock(statement)) return [statement.statements];
  if (!isIfStatement(statement)) return [];
  if (through !== undefined) {
    for (const arm of [statement.thenStatement, statement.elseStatement])
      if (arm !== undefined && arm.pos <= through.pos && through.end <= arm.end) return [[arm]];
  }
  const condition = framedCondition(statement.expression);
  const branches =
    condition === undefined
      ? [statement.thenStatement, statement.elseStatement]
      : [condition ? statement.thenStatement : statement.elseStatement];
  return branches.map((branch) => (branch === undefined ? [] : [branch]));
}

/** The declarations already allowed in a flat factory remain transparent between its returns. */
function transparentStatement(
  statement: Statement,
  constant: (statement: VariableStatement) => boolean,
): boolean {
  return (
    isFunctionDeclaration(statement) ||
    isTypeAliasDeclaration(statement) ||
    isInterfaceDeclaration(statement) ||
    (isVariableStatement(statement) && constant(statement))
  );
}
