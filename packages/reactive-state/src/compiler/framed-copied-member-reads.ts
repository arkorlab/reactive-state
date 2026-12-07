import {
  type Expression,
  type Identifier,
  isSpreadAssignment,
  isCallExpression,
  type Node,
  isArrayLiteralExpression,
  isObjectLiteralExpression,
  isVariableDeclaration,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedOrdinaryObject, framedReplacesMember } from './framed-held-members.ts';
import { definiteBefore, enclosingEagerExpression } from './framed-map-order.ts';
import {
  framedHeldVariable,
  framedMemberWritesOf,
  framedVariableWritesOf,
  type MemberWrite,
  type VariableWrite,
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
  const members = framedMemberWritesOf(file, holder);
  const variables = framedVariableWritesOf(file, holder);
  const relevant = members.filter((write) => write.path[0]?.includes(keys[0] ?? '') !== false);
  const changes = [...variables, ...relevant].toSorted(
    (a, b) =>
      sharingPoint(a) - sharingPoint(b) || a.node.end - b.node.end || b.node.pos - a.node.pos,
  );
  const choices = copiedWrites(changes, { beforeCopy, holder, keys, point });
  return {
    beforeCopy,
    allows(write, certain) {
      if (write.path.length <= 1) return beforeCopy(write.node);
      if (executionOwner(write.node) !== owner) return !certain;
      const sharing = choices.get(write);
      return sharing !== 'detached' && (!certain || sharing !== 'uncertain');
    },
  };
}

interface CopyRead {
  readonly beforeCopy: (node: Node) => boolean;
  readonly holder: VariableDeclaration;
  readonly keys: readonly string[];
  readonly point: Node;
}

/** A nested write selects the object it will mutate while evaluating its receiver.
 * A replacement detaches that object only after evaluating its operands. */
function sharingPoint(write: MemberWrite | VariableWrite): number {
  return 'path' in write && write.path.length > 1 ? write.node.pos : write.node.end;
}

/** A later source may restore the copied object. Ordered entries of a single native call
 * affect the same reference in their source order, just like consecutive writes. */
function copiedWrites(changes: readonly (MemberWrite | VariableWrite)[], read: CopyRead) {
  const sharing = new Map<MemberWrite, 'detached' | 'uncertain'>();
  const owner = executionOwner(read.point);
  let state: 'detached' | 'uncertain' | undefined;
  for (const change of changes) {
    const { node } = change;
    if (read.beforeCopy(node) || node.pos >= read.point.end || !framedPossibleBranch(node))
      continue;
    if ('path' in change && change.path.length > 1) {
      if (state !== undefined) sharing.set(change, state);
    } else {
      const separate =
        freshReplacement(change, read) &&
        (state === 'detached' || definiteBefore(enclosingEagerExpression(node), read.point, owner));
      state = separate ? 'detached' : 'uncertain';
    }
  }
  return sharing;
}

/** The replacement must be a fresh value written to the selected field; a setter or a
 * later unread copy source can leave the original object in place. */
function freshReplacement(change: MemberWrite | VariableWrite, read: CopyRead): boolean {
  const result = unwrapped(change.value);
  if (!isObjectLiteralExpression(result) && !isArrayLiteralExpression(result)) return false;
  if (read.beforeCopy(result)) return false;
  if (!('path' in change)) return true;
  const { initializer } = read.holder;
  return (
    initializer !== undefined &&
    framedOrdinaryObject(initializer) &&
    framedReplacesMember(initializer, change, read.keys, [])
  );
}
