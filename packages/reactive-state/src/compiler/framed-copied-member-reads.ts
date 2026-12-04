import {
  type Expression,
  type Identifier,
  isSpreadAssignment,
  isCallExpression,
  type Node,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
  isVariableDeclaration,
  isBinaryExpression,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { definiteBefore } from './framed-map-order.ts';
import {
  framedHeldVariable,
  framedMemberWritesOf,
  framedVariableWritesOf,
  type MemberWrite,
} from './framed-member-writes.ts';

/** A source whose own field values are copied here. */
export function shallowCopySource(source: Expression): boolean {
  const { parent } = source;
  return (
    isSpreadAssignment(parent) ||
    (isCallExpression(parent) &&
      parent.arguments[0] !== source &&
      globalPathOf(parent.expression)?.join('.') === 'Object.assign')
  );
}

export interface CopiedMemberRead {
  readonly beforeCopy: (write: Node) => boolean;
  readonly allows: (write: MemberWrite, definite: boolean) => boolean;
}

/** A shallow copy captures the first field. Writes beneath it still reach the same reference
 * until the source installs a different object. After a possible replacement they are only possible. */
export function copiedMemberRead(
  copy: Identifier,
  keys: readonly string[],
  point: Node,
): CopiedMemberRead | undefined {
  const selected = frameBindingOf(copy);
  if (selected === undefined || !isVariableDeclaration(selected.binding)) return undefined;
  const holder = framedHeldVariable(selected.binding);
  const owner = executionOwner(copy);
  const beforeCopy = (write: Node): boolean =>
    executionOwner(write) !== owner || write.pos < copy.end;
  const file = copy.getSourceFile();
  let possible = Infinity;
  let definite = Infinity;
  const replacements = [
    ...framedVariableWritesOf(file, holder),
    ...framedMemberWritesOf(file, holder).filter(
      (write) => write.path.length === 1 && write.path[0]?.includes(keys[0] ?? '') !== false,
    ),
  ];
  for (const replacement of replacements) {
    const { node, value } = replacement;
    if (beforeCopy(node) || node.pos >= point.end || !framedPossibleBranch(node)) continue;
    possible = Math.min(possible, node.pos);
    const result = unwrapped(value);
    const exact = !('path' in replacement) || replacement.path[0]?.length === 1;
    if (
      exact &&
      isBinaryExpression(node) &&
      node.operatorToken.kind === SyntaxKind.EqualsToken &&
      (isObjectLiteralExpression(result) || isArrayLiteralExpression(result)) &&
      definiteBefore(node, point, owner)
    )
      definite = Math.min(definite, node.pos);
  }
  return {
    beforeCopy,
    allows(write, certain) {
      if (write.path.length <= 1) return beforeCopy(write.node);
      if (executionOwner(write.node) !== owner) return !certain;
      return write.node.pos < (certain ? possible : definite);
    },
  };
}
