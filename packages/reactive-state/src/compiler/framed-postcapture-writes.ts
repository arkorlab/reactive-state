import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isObjectLiteralExpression,
  isSourceFile,
  isVariableDeclaration,
  type Node,
  type VariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { frameBindingOf } from './framed-bindings.ts';
import {
  capturedObjects,
  replacesCapturedSlot,
  writtenObjectName,
} from './framed-captured-objects.ts';
import { definitelyBefore } from './framed-held-members.ts';
import {
  framedHeldVariable,
  framedMemberWritesOf,
  framedVariableWritesOf,
  type MemberWrite,
} from './framed-member-writes.ts';
import { constantOrigin } from './framed-sources.ts';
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
type Write = Pick<MemberWrite, 'node' | 'path' | 'value' | 'reopened' | 'definedValues'>;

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
  const objects = cachedObjects(name, path, site.capture);
  const writes = orderedWrites(binding).filter((write) => reachesSavedPath(write, path, site));
  const relation = (write: Write) =>
    receiverRelation(write, binding, objects, { path, capture: site.capture, prefix: site.prefix });
  const detached = new Map<Node, Write>();
  let prefixChanged = false;
  const values: Change[] = [];
  const foreign: Change[] = [];
  let replaces = false;
  for (const write of writes) {
    const on = relation(write);
    if (on === 'separate') continue;
    if (write.path.length <= site.prefix) {
      markReplacement(detached, write, objects, on !== 'possible');
      prefixChanged = true;
      continue;
    }
    if (isDetached(detached, write, path)) continue;
    if (
      on !== 'possible' &&
      (!prefixChanged || on === 'same') &&
      definiteWrite(write, site.read) &&
      replacesAtWrite(write, path, site.prefix, objects)
    ) {
      values.length = 0;
      replaces = true;
    }
    const group = executionOwner(write.node) === executionOwner(site.read) ? values : foreign;
    group.push({ value: write.value, length: write.path.length });
  }
  return { values: [...values, ...foreign], replaces };
}

/** Use the receiver's current descendant when an earlier write can have replaced a nested object. */
function replacesAtWrite(
  write: Write,
  path: readonly string[],
  prefix: number,
  objects: (depth: number) => readonly Expression[],
): boolean {
  const root = writtenObjectName(write.node);
  const depth = write.path.length - 1;
  if (root !== undefined && depth > prefix)
    return replacesCapturedSlot(capturedObjects(root, path.slice(0, depth), root), {
      ...write,
      path: write.path.slice(-1),
    });
  return replacesCapturedSlot(objects(prefix), { ...write, path: write.path.slice(prefix) });
}

/** Read allocations once at each depth of this particular captured path. */
function cachedObjects(
  name: Identifier,
  path: readonly string[],
  capture: Node,
): (depth: number) => readonly Expression[] {
  const captured = new Map<number, readonly Expression[]>();
  return (depth) => {
    const cached = captured.get(depth);
    if (cached !== undefined) return cached;
    const found = capturedObjects(name, path.slice(0, depth), capture);
    captured.set(depth, found);
    return found;
  };
}

/** Variable assignments and member writes share the same lexical statement order. */
function orderedWrites(binding: VariableDeclaration): readonly Write[] {
  const file = binding.getSourceFile();
  const holder = framedHeldVariable(binding);
  const candidates: Write[] = [...framedMemberWritesOf(file, holder)];
  for (const write of framedVariableWritesOf(file, binding))
    candidates.push({ ...write, path: [], reopened: false });
  return candidates.toSorted((left, right) => left.node.pos - right.node.pos);
}

/** Compare the receiver of the particular member write, which a shallow copy can still share. */
function receiverRelation(
  write: Write,
  binding: VariableDeclaration,
  objects: (depth: number) => readonly Expression[],
  site: Pick<Capture, 'capture' | 'prefix'> & { readonly path: readonly string[] },
): 'binding' | 'same' | 'separate' | 'possible' {
  if (write.path.length === 0) return 'binding';
  const root = writtenObjectName(write.node);
  if (root === undefined) return 'possible';
  if (frameBindingOf(root)?.binding === binding) return 'binding';
  if (executionOwner(root) !== executionOwner(site.capture)) return 'possible';
  const depth = write.path.length - 1;
  if (
    depth > site.prefix &&
    sameAllocation(
      objects(site.prefix),
      capturedObjects(root, site.path.slice(0, site.prefix), root),
    )
  )
    return 'same';
  const original = objects(depth);
  const written = capturedObjects(root, site.path.slice(0, depth), root);
  if (disjoint(original, written)) return 'separate';
  return sameAllocation(original, written) ? 'same' : 'possible';
}

/** Both source sets name one and the same allocation. */
function sameAllocation(left: readonly Expression[], right: readonly Expression[]): boolean {
  return left.length === 1 && right.length === 1 && left[0] === right[0];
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
function markReplacement(
  detached: Map<Node, Write>,
  write: Write,
  objects: (depth: number) => readonly Expression[],
  same: boolean,
): void {
  const { definedValues } = write;
  if (definedValues !== undefined && write.value !== definedValues[0]) return;
  const depth = write.path.length;
  const replaces =
    same &&
    (depth === 0 ||
      replacesCapturedSlot(objects(depth - 1), { ...write, path: write.path.slice(-1) }));
  if (
    replaces &&
    (definedValues ?? [write.value]).every((value) => separateAllocation(value, objects(depth)))
  ) {
    detached.set(write.node.parent.parent, write);
  } else {
    detached.clear();
  }
}

/** An inline literal is fresh, and an immutable alias can identify a separate allocation. */
function separateAllocation(source: Expression, captured: readonly Expression[]): boolean {
  const value = unwrapped(source);
  if (isObjectLiteralExpression(value) || isArrayLiteralExpression(value)) return true;
  const origin = constantOrigin(value);
  return (
    origin !== undefined &&
    (isObjectLiteralExpression(origin) || isArrayLiteralExpression(origin)) &&
    disjoint(captured, [origin])
  );
}

/** Two complete sets of fresh allocation sites with no object in common. */
function disjoint(left: readonly Expression[], right: readonly Expression[]): boolean {
  return left.length > 0 && right.length > 0 && left.every((value) => !right.includes(value));
}

/** A replacement in one conditional arm does not detach the saved object in its sibling. */
function isDetached(
  detached: ReadonlyMap<Node, Write>,
  write: Write,
  path: readonly string[],
): boolean {
  if (detached.size === 0) return false;
  const point = write.node;
  for (let at: Node = point; ; at = at.parent) {
    const cut = detached.get(at);
    if (cut !== undefined && definiteWrite(cut, point) && throughReplacement(cut, write, path))
      return true;
    if (isSourceFile(at)) return false;
  }
}

/** Rebinding one variable leaves its saved aliases intact. Replacing a field changes all aliases to its owner. */
function throughReplacement(cut: Write, write: Write, path: readonly string[]): boolean {
  const replaced = writtenObjectName(cut.node);
  const current = writtenObjectName(write.node);
  if (replaced === undefined || current === undefined) return false;
  const binding = frameBindingOf(replaced)?.binding;
  if (binding !== undefined && binding === frameBindingOf(current)?.binding) return true;
  if (cut.path.length === 0) return false;
  const parent = path.slice(0, cut.path.length - 1);
  return sameAllocation(
    capturedObjects(replaced, parent, replaced),
    capturedObjects(current, parent, current),
  );
}

/** Only an unconditional assignment or indexed native write of a known path is definitive. */
function definiteWrite(write: Write, point: Node): boolean {
  return (
    !write.reopened &&
    write.path.every((options) => options?.length === 1) &&
    (isCallExpression(write.node) ||
      (isBinaryExpression(write.node) &&
        write.node.operatorToken.kind === SyntaxKind.EqualsToken)) &&
    definitelyBefore(write.node, point)
  );
}
