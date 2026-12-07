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
  capturedSourceObjects,
  replacesCapturedSlot,
  writtenObjectName,
} from './framed-captured-objects.ts';
import { framedDescriptorChoices } from './framed-descriptor-entries.ts';
import { definitelyBefore } from './framed-held-members.ts';
import {
  framedHeldVariable,
  framedMemberWritesOf,
  framedVariableWritesOf,
  type MemberWrite,
} from './framed-member-writes.ts';
import { constantOrigin } from './framed-sources.ts';
import { framedPossibleBranch, repeatedFrameRead } from './framed-writes.ts';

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

interface DescendantChange {
  readonly write: Write;
  readonly data: boolean;
  readonly atDepth: Map<number, readonly Expression[]>;
}

/** Writes below a saved object's path can reach it until an earlier assignment replaces that object. */
export function writesToCapturedPath(
  name: Identifier,
  path: readonly string[],
  site: Capture,
): CapturedWrites {
  const selected = frameBindingOf(name);
  if (selected === undefined || !isVariableDeclaration(selected.binding))
    return { values: [], replaces: false };
  return selectedWrites(selected.binding, path, site, cachedObjects(name, path, site.capture));
}

/** Visit indexed writes in evaluation order, preserving the receiver at each replacement. */
function selectedWrites(
  binding: VariableDeclaration,
  path: readonly string[],
  site: Capture,
  objects: (depth: number) => readonly Expression[],
): CapturedWrites {
  const reached = { ...site, binding };
  const writes = orderedWrites(binding).filter((write) => reachesSavedPath(write, path, reached));
  const changes: DescendantChange[] = [];
  const compared = { ...site, path, changes };
  const detached = new Map<Node, Write>();
  const savedPath = path.slice(0, site.prefix);
  const restoring = reattachingOwners(
    writes,
    (write) => receiverRelation(write, binding, objects, compared),
    { prefix: site.prefix, objects, savedPath },
  );
  let prefixChanged = false;
  const values: Change[] = [];
  const foreign: Change[] = [];
  let replaces = false;
  for (const write of writes) {
    const on = receiverRelation(write, binding, objects, compared);
    if (on === 'separate') continue;
    if (write.path.length <= site.prefix) {
      markReplacement(detached, write, objects, { same: on !== 'possible', savedPath, restoring });
      prefixChanged = true;
      continue;
    }
    if (isDetached(detached, write, path)) continue;
    const data =
      onSavedReceiver(on, prefixChanged) && replacesAtWrite(write, path, site.prefix, objects);
    if (write.path.length < path.length) changes.push({ write, data, atDepth: new Map() });
    if (data && definiteWrite(write, site.read)) {
      values.length = 0;
      replaces = true;
    }
    const group = executionOwner(write.node) === executionOwner(site.read) ? values : foreign;
    group.push({ value: write.value, length: write.path.length });
  }
  return { values: [...values, ...foreign], replaces };
}

/** A direct name identifies its saved receiver only until that name or its saved prefix changes. */
function onSavedReceiver(
  relation: ReturnType<typeof receiverRelation>,
  prefixChanged: boolean,
): boolean {
  return relation === 'same' || (relation === 'binding' && !prefixChanged);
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
  site: Pick<Capture, 'capture' | 'prefix'> & {
    readonly path: readonly string[];
    readonly changes: readonly DescendantChange[];
  },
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
  const original = currentDescendants(objects(depth), depth, site, write.node);
  const written = capturedObjects(root, site.path.slice(0, depth), root);
  if (disjoint(original, written)) return 'separate';
  return sameAllocation(original, written) ? 'same' : 'possible';
}

/** Writes through the saved object can change which of its descendants a different holder still shares. */
function currentDescendants(
  original: readonly Expression[],
  depth: number,
  site: { readonly path: readonly string[]; readonly changes: readonly DescendantChange[] },
  point: Node,
): readonly Expression[] {
  const possible = new Set<Expression>();
  for (let index = site.changes.length - 1; index >= 0; index -= 1) {
    const change = site.changes[index];
    if (change === undefined || change.write.path.length > depth) continue;
    const next = descendantAllocations(change, depth, site.path);
    if (next.length === 0) return [];
    for (const object of next) possible.add(object);
    if (change.data && definiteWrite(change.write, point)) return [...possible];
  }
  if (original.length === 0) return [];
  for (const object of original) possible.add(object);
  return [...possible];
}

/** Reuse each replacement's selected allocation across comparisons on this saved path. */
function descendantAllocations(
  change: DescendantChange,
  depth: number,
  path: readonly string[],
): readonly Expression[] {
  const cached = change.atDepth.get(depth);
  if (cached !== undefined) return cached;
  const { write } = change;
  const keys = path.slice(write.path.length, depth);
  const found = capturedSourceObjects([{ value: write.value, keys }], write.node);
  change.atDepth.set(depth, found);
  return found;
}

/** Both source sets name one and the same allocation. */
function sameAllocation(left: readonly Expression[], right: readonly Expression[]): boolean {
  return left.length === 1 && right.length === 1 && left[0] === right[0];
}

/**
 * Keep writes between the capture and read, including possible writes in another execution owner,
 * and a write below the read in a loop, which the next pass brings back to the read.
 */
function reachesSavedPath(
  write: Write,
  path: readonly string[],
  site: Capture & { readonly binding: VariableDeclaration },
): boolean {
  if (!framedPossibleBranch(write.node) || write.path.length > path.length) return false;
  const owner = executionOwner(write.node);
  if (owner === executionOwner(site.capture) && write.node.pos < site.capture.end) return false;
  if (
    owner === executionOwner(site.read) &&
    write.node.pos >= site.read.end &&
    !repeatedFrameRead(write.node, site.read, site.binding, owner)
  )
    return false;
  return write.path.every((options, index) => options?.includes(path[index] ?? '') !== false);
}

/** A helper can run between any two writes of another owner, so its possible reattachment holds for their whole order. */
function reattachingOwners(
  writes: readonly Write[],
  relation: (write: Write) => ReturnType<typeof receiverRelation>,
  site: {
    readonly prefix: number;
    readonly objects: (depth: number) => readonly Expression[];
    readonly savedPath: readonly string[];
  },
): ReadonlySet<Node> {
  const owners = new Set<Node>();
  for (const write of writes) {
    if (write.path.length > site.prefix || laterAlternative(write)) continue;
    const on = relation(write);
    if (on !== 'separate' && !detaches(write, site.objects, { ...site, same: on !== 'possible' }))
      owners.add(executionOwner(write.node));
  }
  return owners;
}

/** A fresh replacement detaches the former identity in its block. A possible reattachment clears that proof. */
function markReplacement(
  detached: Map<Node, Write>,
  write: Write,
  objects: (depth: number) => readonly Expression[],
  {
    restoring,
    ...options
  }: {
    readonly same: boolean;
    readonly savedPath: readonly string[];
    readonly restoring: ReadonlySet<Node>;
  },
): void {
  if (laterAlternative(write)) return;
  const owner = executionOwner(write.node);
  const same = options.same && [...restoring].every((each) => each === owner);
  if (detaches(write, objects, { ...options, same })) detached.set(write.node.parent.parent, write);
  else detached.clear();
}

/** A later descriptor alternative of one `Object.defineProperty` call, judged with its first. */
function laterAlternative({ definedValues, value }: Write): boolean {
  return definedValues !== undefined && value !== definedValues[0];
}

/** An own data replacement whose every alternative is a separate allocation down to the saved depth. */
function detaches(
  write: Write,
  objects: (depth: number) => readonly Expression[],
  { same, savedPath }: { readonly same: boolean; readonly savedPath: readonly string[] },
): boolean {
  const depth = write.path.length;
  return (
    same &&
    (depth === 0 ||
      replacesCapturedSlot(objects(depth - 1), { ...write, path: write.path.slice(-1) })) &&
    separateDescendants(
      write.definedValues ?? [write.value],
      savedPath.slice(depth),
      objects(savedPath.length),
    )
  );
}

/** Follow every own data alternative to the saved depth before establishing detachment. */
function separateDescendants(
  payloads: readonly Expression[],
  path: readonly string[],
  captured: readonly Expression[],
): boolean {
  let values = payloads;
  for (const key of path) {
    if (key === '__proto__') return false;
    const next: Expression[] = [];
    for (const value of values) {
      const choices = framedDescriptorChoices(value, key);
      if (choices === undefined || choices.absent) return false;
      next.push(...choices.values);
    }
    values = next;
  }
  return values.length > 0 && values.every((value) => separateAllocation(value, captured));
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
