import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isIdentifier,
  isSpreadAssignment,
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
  capturedSourceObjects,
  replacesCapturedSlot,
  writtenObjectName,
} from './framed-captured-objects.ts';
import { definitelyBefore, framedHeldValues } from './framed-held-members.ts';
import {
  framedHeldVariable,
  framedMemberWritesOf,
  framedVariableWritesOf,
  type MemberWrite,
} from './framed-member-writes.ts';
import { constantOrigin } from './framed-sources.ts';
import { framedPossibleBranch, loopBody } from './framed-writes.ts';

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
  const objects = cachedObjects(name, path, site.capture);
  const writes = orderedWrites(binding).filter((write) => reachesSavedPath(write, path, site));
  const relation = (write: Write) =>
    receiverRelation(write, binding, objects, { path, capture: site.capture });
  const detached = new Map<Node, Write>();
  let prefixChanged = false;
  const values: Change[] = [];
  const foreign: Change[] = [];
  let replaces = false;
  for (const write of writes) {
    const on = relation(write);
    if (on === 'separate') continue;
    if (write.path.length <= site.prefix) {
      markReplacement(detached, write, objects, on === 'same');
      prefixChanged = true;
      continue;
    }
    if (isDetached(detached, write.node)) continue;
    const data = replacesCapturedSlot(objects(site.prefix), {
      ...write,
      path: write.path.slice(site.prefix),
    });
    if (!prefixChanged && data && on === 'same' && definiteWrite(write, site.read)) {
      values.length = 0;
      replaces = true;
    }
    const group = executionOwner(write.node) === executionOwner(site.read) ? values : foreign;
    group.push({ value: write.value, length: write.path.length });
  }
  return { values: [...values, ...foreign], replaces };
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
  site: { readonly capture: Node; readonly path: readonly string[] },
): 'same' | 'separate' | 'possible' {
  if (write.path.length === 0) return 'same';
  const root = writtenObjectName(write.node);
  if (root === undefined) return 'possible';
  if (frameBindingOf(root)?.binding === binding) return 'same';
  if (executionOwner(root) !== executionOwner(site.capture)) return 'possible';
  const depth = write.path.length - 1;
  const original = objects(depth);
  const written = writtenReceiverObjects(root, site.path.slice(0, depth));
  if (disjoint(original, written)) return 'separate';
  return original.length === 1 && written.length === 1 && original[0] === written[0]
    ? 'same'
    : 'possible';
}

/** A shallow copy selects fields on the spread operand at the copy, before a holder is rebound. */
function writtenReceiverObjects(root: Identifier, keys: readonly string[]): readonly Expression[] {
  const known = capturedObjects(root, keys, root);
  if (known.length > 0 || keys.length === 0) return known;
  const held = framedHeldValues(root, keys, root);
  if (held === undefined) return [];
  const candidates = held.initial === undefined ? held.held : [...held.held, held.initial];
  const source = candidates[0];
  if (
    source === undefined ||
    !isObjectLiteralExpression(source.value) ||
    source.keys.length === 0 ||
    source.value.properties.length !== 1
  )
    return [];
  if (
    candidates.some((entry) => {
      return (
        entry.value !== source.value ||
        entry.keys.length !== source.keys.length ||
        entry.keys.some((key, index) => source.keys[index] !== key)
      );
    })
  )
    return [];
  const [spread] = source.value.properties;
  if (spread === undefined || !isSpreadAssignment(spread)) return [];
  const operand = unwrapped(spread.expression);
  if (!isIdentifier(operand) || repeatedCopy(operand)) return [];
  const before = framedHeldValues(operand, source.keys, operand);
  if (before === undefined) return [];
  const entries = before.initial === undefined ? before.held : [...before.held, before.initial];
  return capturedSourceObjects(
    entries.filter((entry) => entry.value !== source.value),
    operand,
  );
}

/** A previous loop pass can already have installed a copy from this same expression. */
function repeatedCopy(operand: Identifier): boolean {
  const owner = executionOwner(operand);
  for (let at: Node = operand; at !== owner && !isSourceFile(at); at = at.parent)
    if (loopBody(at) !== undefined) return true;
  return false;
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
  if (!same) {
    detached.clear();
    return;
  }
  const depth = write.path.length;
  if (
    depth > 0 &&
    !replacesCapturedSlot(objects(depth - 1), { ...write, path: write.path.slice(-1) })
  ) {
    detached.clear();
    return;
  }
  const value = unwrapped(write.value);
  const origin = constantOrigin(value);
  const other =
    origin !== undefined &&
    (isObjectLiteralExpression(origin) || isArrayLiteralExpression(origin)) &&
    disjoint(objects(depth), [origin]);
  if (!other && !isObjectLiteralExpression(value) && !isArrayLiteralExpression(value)) {
    detached.clear();
    return;
  }
  detached.set(write.node.parent.parent, write);
}

/** Two complete sets of fresh allocation sites with no object in common. */
function disjoint(left: readonly Expression[], right: readonly Expression[]): boolean {
  return left.length > 0 && right.length > 0 && left.every((value) => !right.includes(value));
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
