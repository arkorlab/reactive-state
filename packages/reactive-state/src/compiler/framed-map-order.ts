/**
 * Whether a write runs before a read the same function makes, on every path to it: a statement of
 * the read's own execution owner, reached through blocks and the arms a source-proven condition
 * selects. Split from `framed-map-mutations.ts` for its length.
 */
import {
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isNewExpression,
  isObjectLiteralExpression,
  NodeFlags,
  isPropertyAssignment,
  SyntaxKind,
  isBlock,
  isExpressionStatement,
  isIfStatement,
  type Node,
} from 'typescript/ast';

import { executionOwner } from './framed-array-mutations.ts';
import { framedCondition } from './framed-sources.ts';
import { useOf } from './uses.ts';

/** The same lexical owner and source-proven selected if arms establish an executed prefix. */
export function definiteBefore(node: Node, read: Node, owner: Node): boolean {
  if (executionOwner(node) !== owner || node.end > read.pos || !isExpressionStatement(node.parent))
    return false;
  let within: Node = node.parent;
  for (;;) {
    const parent = within.parent;
    if (parent === owner) return true;
    if (isBlock(parent)) {
      within = parent;
      continue;
    }
    if (!isIfStatement(parent)) return false;
    const condition = framedCondition(parent.expression);
    if (condition === undefined) return false;
    const chosen: Node | undefined = condition ? parent.thenStatement : parent.elseStatement;
    if (within !== chosen) return false;
    within = parent;
  }
}

/** An unconditional operand takes effect whenever its containing expression statement completes. */
export function enclosingEagerExpression(node: Node): Node {
  for (let use = useOf(node); ; use = useOf(use.parent)) {
    const { parent, at } = use;
    if (
      isBinaryExpression(parent) &&
      (parent.operatorToken.kind === SyntaxKind.CommaToken ||
        (parent.operatorToken.kind === SyntaxKind.EqualsToken && Object.is(parent.right, at)))
    )
      continue;
    if (
      isPropertyAssignment(parent) ||
      isObjectLiteralExpression(parent) ||
      isArrayLiteralExpression(parent) ||
      isNewExpression(parent) ||
      // eslint-disable-next-line no-bitwise -- A call can inherit short-circuiting from its callee.
      (isCallExpression(parent) && (parent.flags & NodeFlags.OptionalChain) === 0)
    )
      continue;
    return at;
  }
}
