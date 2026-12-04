import {
  type Block,
  type CallExpression,
  type Expression,
  isCallExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isSpreadElement,
  isVariableStatement,
  isYieldExpression,
  type Node,
  type Statement,
  SyntaxKind,
  type YieldExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { functionSources } from './cross-functions.ts';
import { readsBinding } from './scope.ts';

const MAX_PREFIX_NODES = 4096;

/** A known first yield of a leading generator spread supplies the bind receiver. */
export function generatorReaderReceivers(binding: CallExpression): readonly Expression[] {
  const [argument] = binding.arguments;
  if (argument === undefined || !isSpreadElement(argument)) return [];
  const spread = unwrapped(argument.expression);
  if (!isCallExpression(spread)) return [];
  return functionSources(spread.expression).functions.flatMap((candidate) => {
    if (
      (!isFunctionDeclaration(candidate) &&
        !isFunctionExpression(candidate) &&
        !isMethodDeclaration(candidate)) ||
      candidate.asteriskToken === undefined ||
      candidate.parameters.length > 0 ||
      candidate.body === undefined ||
      candidate.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true
    )
      return [];
    const receiver = firstDirectYield(candidate.body, spread.arguments.length > 0);
    return receiver === undefined ? [] : [receiver];
  });
}

/** Stop before a yield if evaluating it can depend on an earlier yield or unmodeled inputs. */
function firstDirectYield(body: Block, hasInputs: boolean): Expression | undefined {
  let remaining = MAX_PREFIX_NODES;
  for (const statement of body.statements) {
    if (!isExpressionStatement(statement) && !isVariableStatement(statement)) return undefined;
    const direct = directYield(statement);
    if (
      direct !== undefined &&
      (direct.asteriskToken !== undefined || direct.expression === undefined)
    )
      return undefined;
    const yielded = direct?.expression;
    remaining = prefixBudget(yielded ?? statement, hasInputs, remaining);
    if (remaining < 0) return undefined;
    if (yielded !== undefined) return yielded;
  }
  return undefined;
}

/** A stand-alone yield expression may supply a known receiver. */
function directYield(statement: Statement): YieldExpression | undefined {
  if (!isExpressionStatement(statement)) return undefined;
  const value = unwrapped(statement.expression);
  return isYieldExpression(value) ? value : undefined;
}

/** Charge the prefix before and within the yielded operand to a shared finite work budget. */
function prefixBudget(value: Node, hasInputs: boolean, remaining: number): number {
  const pending = [value];
  let budget = remaining;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    budget -= 1;
    if (budget < 0 || makesYieldUnknown(node, hasInputs)) return -1;
    const available = budget;
    const exhausted = node.forEachChild((child) => {
      if (pending.length >= available) return true;
      pending.push(child);
      return false;
    });
    if (exhausted === true) return -1;
  }
  return budget;
}

/** Earlier yields or reads of unmapped actual arguments leave the receiver unknown. */
function makesYieldUnknown(node: Node, hasInputs: boolean): boolean {
  return (
    isYieldExpression(node) ||
    (hasInputs && isIdentifier(node) && node.text === 'arguments' && readsBinding(node))
  );
}
