import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isObjectLiteralExpression,
  isSourceFile,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { definitelyBefore } from './framed-held-members.ts';
import {
  framedHeldVariable,
  framedMemberWritesOf,
  framedVariableWritesOf,
  type MemberWrite,
} from './framed-member-writes.ts';
import { framedPossibleBranch } from './framed-writes.ts';

interface Capture {
  readonly capture: Node;
  readonly read: Node;
  readonly prefix: number;
}
interface Change {
  readonly value: Expression;
  readonly length: number;
}
interface CapturedWrites {
  readonly values: readonly Change[];
  readonly replaces: boolean;
}
type Write = Pick<MemberWrite, 'node' | 'path' | 'value' | 'reopened'>;

/** Writes below a saved object's path can reach it until an earlier assignment replaces that object. */
export function writesToCapturedPath(
  name: Identifier,
  path: readonly string[],
  site: Capture,
): CapturedWrites {
  const selected = frameBindingOf(name);
  if (selected === undefined || !isVariableDeclaration(selected.binding))
    return { values: [], replaces: false };
  const binding = selected.binding;
  const file = binding.getSourceFile();
  const holder = framedHeldVariable(binding);
  const candidates: Write[] = [...framedMemberWritesOf(file, holder)];
  for (const write of framedVariableWritesOf(file, binding))
    candidates.push({ ...write, path: [], reopened: false });
  const writes = candidates.toSorted((left, right) => left.node.pos - right.node.pos);
  const detached = new Map<Node, Write>();
  let prefixChanged = false;
  const values: Change[] = [];
  let replaces = false;
  for (const write of writes) {
    if (!reachesSavedPath(write, path, site)) continue;
    if (write.path.length <= site.prefix) {
      markReplacement(detached, write);
      prefixChanged = true;
      continue;
    }
    if (isDetached(detached, write.node)) continue;
    if (!prefixChanged && definiteWrite(write, site.read)) {
      values.length = 0;
      replaces = true;
    }
    values.push({ value: write.value, length: write.path.length });
  }
  return { values, replaces };
}

/** Keep writes between the capture and read, including possible writes in another execution owner. */
function reachesSavedPath(write: Write, path: readonly string[], site: Capture): boolean {
  if (!framedPossibleBranch(write.node) || write.path.length > path.length) return false;
  const owner = executionOwner(write.node);
  if (owner === executionOwner(site.capture) && write.node.pos < site.capture.end) return false;
  if (owner === executionOwner(site.read) && write.node.pos >= site.read.end) return false;
  return write.path.every((options, index) => options?.includes(path[index] ?? '') !== false);
}

/** A fresh replacement detaches the former identity in its block. A possible reattachment clears that proof. */
function markReplacement(detached: Map<Node, Write>, write: Write): void {
  const value = unwrapped(write.value);
  if (!isObjectLiteralExpression(value) && !isArrayLiteralExpression(value)) {
    detached.clear();
    return;
  }
  detached.set(write.node.parent.parent, write);
}

/** A replacement in one conditional arm does not detach the saved object in its sibling. */
function isDetached(detached: ReadonlyMap<Node, Write>, point: Node): boolean {
  if (detached.size === 0) return false;
  for (let at: Node = point; ; at = at.parent) {
    const cut = detached.get(at);
    if (cut !== undefined && definiteWrite(cut, point)) return true;
    if (isSourceFile(at)) return false;
  }
}

/** Only an unconditional plain assignment to a fully known path can replace all earlier values. */
function definiteWrite(write: Write, point: Node): boolean {
  return (
    !write.reopened &&
    write.path.every((options) => options?.length === 1) &&
    isBinaryExpression(write.node) &&
    write.node.operatorToken.kind === SyntaxKind.EqualsToken &&
    definitelyBefore(write.node, point)
  );
}
