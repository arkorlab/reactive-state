import {
  type BinaryExpression,
  type Expression,
  type CallExpression,
  type Identifier,
  type Node,
  type VariableDeclaration,
  type ArrayLiteralExpression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isForOfStatement,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isVariableDeclaration,
  isSourceFile,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { destructuredFirst } from './destructuring-order.ts';
import { emptyArrayFill } from './framed-array-fill-ranges.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { arrayIdentity, isRootLiteral } from './framed-array-identity.ts';
import { framedLogicalElementSkipped } from './framed-array-logical-writes.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { borrowedArrayMutation } from './framed-array-mutators.ts';
import { arrayPatternSources } from './framed-array-pattern-writes.ts';
import type { AssignedFrameSource } from './framed-assignment-patterns.ts';
import { frameBindingOf, frameMemberName, type FrameBinding } from './framed-bindings.ts';
import { unreferencedLocalFunction } from './framed-function-references.ts';
import { UnfollowableError } from './framed-getter-writes.ts';
import { knownUsesOnly } from './framed-known-mentions.ts';
import type { Subject } from './framed-known-uses.ts';
import {
  invokedTargets,
  type MutatorInvocation,
  mutatorInvocation,
  returnedTargets,
  soleTarget,
} from './framed-mutator-calls.ts';
import { possibleKey } from './framed-mutator-keys.ts';
import { holdsLists } from './framed-nested-lists.ts';
import { madeWithin } from './framed-recursion.ts';
import { framedCondition } from './framed-sources.ts';
import { framedConsumedArguments } from './framed-text-arguments.ts';
import { framedPossibleBranch, repeatedFrameRead } from './framed-writes.ts';
import { nativeSpliceArguments } from './native-call-arguments.ts';
import { constantValue } from './numbers.ts';
import { isTypeOnly } from './scope.ts';

const REORDERS = new Set(['reverse', 'sort']);

export interface WrittenArrayElement extends AssignedFrameSource {
  readonly array?: boolean;
}

/** What was written for each array expression, read and index, found once: a walk of the file each. */
const WRITTEN = new WeakMap<
  Expression,
  WeakMap<Node, Map<number | undefined, readonly WrittenArrayElement[]>>
>();

/**
 * Source-written element assignments and insertion arguments for one lexical literal-array
 * identity. It does not return where a native object mutator may write the array, whose
 * descriptors and sources nothing here reads: it throws `UnfollowableError`, so that no reader of
 * the elements takes the array for one it followed (`arrayWritesUnfollowed` says so first).
 */
export function writtenArrayElements(
  value: Expression,
  read: Node,
  index?: number,
): readonly WrittenArrayElement[] {
  const byRead =
    WRITTEN.get(value) ??
    new WeakMap<Node, Map<number | undefined, readonly WrittenArrayElement[]>>();
  WRITTEN.set(value, byRead);
  const byIndex = byRead.get(read) ?? new Map<number | undefined, readonly WrittenArrayElement[]>();
  byRead.set(read, byIndex);
  const known = byIndex.get(index);
  if (known !== undefined) return known;
  const found = collectWrittenElements(value, read, index);
  byIndex.set(index, found);
  return found;
}

/** The element assignments and insertion arguments that may run before the read, in one walk of the file. */
function collectWrittenElements(
  value: Expression,
  read: Node,
  index: number | undefined,
): readonly WrittenArrayElement[] {
  const root = literalArrayBinding(value);
  if (root === undefined) return [];
  const candidates = arrayCandidatesBefore(root, read);
  const selected =
    index !== undefined && index >= 0 && candidates.every((node) => !positionsMove(node, root))
      ? index
      : undefined;
  return candidates.flatMap((node) => {
    return [
      ...elementSources(node, root, selected),
      ...arrayPatternSources(node, (target) => {
        return (
          isElementAccessExpression(target) &&
          literalArrayBinding(target.expression) === root &&
          possibleIndex(target.argumentExpression, selected)
        );
      }),
    ];
  });
}

/** A node a read may be preceded by, with the execution owner it runs in. */
interface PriorNode<Kind extends Node = Node> {
  readonly node: Kind;
  readonly writer: Node;
}

function priorOf(node: Node): PriorNode {
  return { node, writer: executionOwner(node) };
}

/**
 * The nodes of a file that any read may be preceded by, in the order a walk of it meets them, found
 * once for the file: those outside type-only syntax and outside an arm a written condition rules out.
 * Which of them run before one read is asked of each read; the walk is not repeated for it.
 */
const PRIOR_NODES = new WeakMap<SourceFile, readonly PriorNode[]>();

/** The file's prior nodes, from the one walk of it. */
function priorNodes(file: SourceFile): readonly PriorNode[] {
  const known = PRIOR_NODES.get(file);
  if (known !== undefined) return known;
  const found: PriorNode[] = [];
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (!isSourceFile(node) && framedPossibleBranch(node)) found.push(priorOf(node));
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  PRIOR_NODES.set(file, found);
  return found;
}

/** The calls among a file's prior nodes, found once for the file. */
const PRIOR_CALLS = new WeakMap<SourceFile, readonly PriorNode<CallExpression>[]>();

function priorCalls(file: SourceFile): readonly PriorNode<CallExpression>[] {
  const known = PRIOR_CALLS.get(file);
  if (known !== undefined) return known;
  const found = priorNodes(file).filter((prior): prior is PriorNode<CallExpression> =>
    isCallExpression(prior.node),
  );
  PRIOR_CALLS.set(file, found);
  return found;
}

/**
 * The native object mutator a call is, or none (`null`), found once for each call, when some read
 * first asks: working it out follows the call's spread arguments, a walk of the file for each list,
 * and a call that no read is preceded by is never asked about.
 */
const INVOCATIONS = new WeakMap<CallExpression, MutatorInvocation | null>();

function invocationOf(call: CallExpression): MutatorInvocation | undefined {
  let known = INVOCATIONS.get(call);
  if (known === undefined) {
    known = mutatorInvocation(call) ?? null;
    INVOCATIONS.set(call, known);
  }
  return known ?? undefined;
}

/** The nodes that may run before the read and may write the array: the program's, as its branches allow. */
export function arrayCandidatesBefore(root: FrameBinding, read: Node): readonly Node[] {
  const owner = executionOwner(read);
  const candidates: Node[] = [];
  for (const prior of priorNodes(read.getSourceFile())) {
    if (possibleBefore(prior, read, owner, root)) candidates.push(prior.node);
  }
  return candidates;
}

/**
 * Whether every mention of the array that may run before the read is a use the compile knows. The
 * mention the read selects from, where it is given, hands the array on only after it has read.
 */
function arrayUsesKnown(
  root: VariableDeclaration,
  {
    read,
    owner,
    receiver,
    subject,
  }: {
    readonly read: Node;
    readonly owner: Node;
    readonly receiver?: Expression;
    readonly subject: Subject;
  },
): boolean {
  return knownUsesOnly(root, subject, (name) => {
    return (
      (receiver === undefined || unwrapped(receiver) !== name) &&
      possibleBefore(priorOf(name), read, owner, root) &&
      framedPossibleBranch(name)
    );
  });
}

/**
 * Whether the compile does not follow every write to the array a read names: a mention of it, or of a
 * name that stands for it, that may run before the read and is no use the compile knows, or a native
 * object mutator of it (`Object.assign`, `Object.defineProperty`, `Object.defineProperties`),
 * whatever it is handed, or a name of the chain the read goes by that is written as a whole
 * elsewhere, which may hold another array than the one it was given. Such an array holds what the
 * compile cannot show, and the read is refused, as is the read of an array a parameter holds the
 * default literal of. Where the elements of the array may be lists (`scalar` tells those that are
 * not), every use that hands an element out is refused as well: a write through the copy or the
 * callback's parameter is a write to the list the array holds.
 */
export function arrayWritesUnfollowed(
  value: Expression,
  read: Node,
  scalar?: (element: Expression, keys: readonly string[]) => boolean,
): boolean {
  const root = literalArrayBinding(value);
  if (root === undefined) return false;
  // A parameter holds the array it is called with, and the literal of its default only where none is
  // given: what is written to it in the function is not every write to it.
  if (!isVariableDeclaration(root)) return true;
  if (arrayIdentity(value) === undefined) return true;
  const owner = executionOwner(read);
  // Only a call of a native object mutator can be one that writes the array so; a call known to be
  // none is passed over, and one that may not run before the read is not worked out.
  const mutated = priorCalls(read.getSourceFile()).some((prior) => {
    return (
      INVOCATIONS.get(prior.node) !== null &&
      possibleBefore(prior, read, owner, root) &&
      mutatesRoot(prior.node, root)
    );
  });
  if (mutated) return true;
  const lists =
    scalar !== undefined &&
    holdsLists(value, {
      scalar,
      literal: arrayLiteralOf,
      written: (each) => writtenOrList(each, read),
    });
  const subject = lists ? 'carrier' : 'array';
  return !arrayUsesKnown(root, { read, owner, receiver: value, subject });
}

/** What is written to an array, or, where the writes are not followed, a list it may hold. */
function writtenOrList(array: Expression, read: Node): readonly WrittenArrayElement[] {
  try {
    return writtenArrayElements(array, read);
  } catch (error) {
    if (error instanceof UnfollowableError) return [{ value: array, keys: [], array: true }];
    throw error;
  }
}

/** Whether a node is a call of a native object mutator whose target may be the array. */
function mutatesRoot(node: Node, root: FrameBinding): boolean {
  const invoked = isCallExpression(node) ? invocationOf(node) : undefined;
  return invoked !== undefined && invokedTargets(invoked).some((each) => isRootArray(each, root));
}

const ELEMENT_WRITES = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** Whether a native in-place reorder can have run before this original read or copy. */
export function writtenArrayReordered(
  value: Expression,
  read: Node,
  native: (call: CallExpression) => boolean,
): boolean {
  const root = literalArrayBinding(value);
  if (root === undefined) return false;
  return arrayCandidatesBefore(root, read).some(
    (node) => isCallExpression(node) && positionsMove(node, root, REORDERS) && native(node),
  );
}

/**
 * Same-owner prefixes constrain writes, including those the read or copy evaluates in its own
 * receiver, key or arguments before it reads; other referenced execution owners remain possible.
 */
function possibleBefore(
  { node, writer }: PriorNode,
  read: Node,
  owner: Node,
  root: FrameBinding,
): boolean {
  return writer === owner
    ? (node.pos < read.pos && !writesAfterOperands(node, read, root, owner)) ||
        evaluatedWithin(node, read) ||
        destructuredFirst(node, read) ||
        repeatedFrameRead(node, read, root, owner)
    : !unreferencedLocalFunction(writer, owner);
}

/**
 * Whether a write that holds the read among its operands runs after it: the operands of a call or an
 * assignment run before the write the call or the assignment makes, as `a.push(String(a), error)`
 * reads the array as it was. A function that is run again, or a loop, brings an earlier pass's write
 * back to the read, so the array must be one each run makes, and the loop not repeat it.
 */
function writesAfterOperands(node: Node, read: Node, root: FrameBinding, owner: Node): boolean {
  const holds = node !== read && node.pos <= read.pos && read.end <= node.end;
  return (
    holds &&
    madeWithin(root, owner) &&
    evaluatesBeforeWriting(node, read) &&
    !repeatedFrameRead(node, read, root, owner)
  );
}

/** Whether a node, a call, an assignment or a loop head, makes its write only after the part the read lies in. */
function evaluatesBeforeWriting(node: Node, read: Node): boolean {
  if (isCallExpression(node)) return true;
  if (isForOfStatement(node)) return within(read, node.expression);
  if (!isBinaryExpression(node) || !ELEMENT_WRITES.has(node.operatorToken.kind)) return false;
  const target = unwrapped(node.left);
  const pattern = isArrayLiteralExpression(target) || isObjectLiteralExpression(target);
  return !pattern || within(read, node.right);
}

/** Whether a node lies within another. */
function within(node: Node, container: Node): boolean {
  return node.pos >= container.pos && node.end <= container.end;
}

/** A write the read evaluates first, unless a written left operand short-circuits past it. */
function evaluatedWithin(node: Node, read: Node): boolean {
  if (node === read || node.end > read.end) return false;
  for (let at = node; !isSourceFile(at); at = at.parent) {
    const { parent } = at;
    if (parent === read) return true;
    if (isBinaryExpression(parent) && parent.right === at && shortCircuits(parent)) return false;
  }
  return false;
}

/** Whether a written left side keeps a logical operator from evaluating its right operand. */
function shortCircuits(node: BinaryExpression): boolean {
  const condition = framedCondition(node.left);
  const kind = node.operatorToken.kind;
  return (
    (kind === SyntaxKind.AmpersandAmpersandToken && condition === false) ||
    (kind === SyntaxKind.BarBarToken && condition === true)
  );
}

/**
 * Only indexed assignment positions and the insertion arguments of native array mutators become
 * elements. A native object mutator of the array is not read: it throws `UnfollowableError`.
 */
export function elementSources(
  node: Node,
  root: FrameBinding,
  index: number | undefined,
): readonly WrittenArrayElement[] {
  if (isBinaryExpression(node) && ELEMENT_WRITES.has(node.operatorToken.kind)) {
    const target = unwrapped(node.left);
    if (
      !isElementAccessExpression(target) ||
      literalArrayBinding(target.expression) !== root ||
      !possibleIndex(target.argumentExpression, index)
    )
      return [];
    return framedLogicalElementSkipped(node, root, (value) => literalArrayBinding(value) === root)
      ? []
      : [{ value: node.right, keys: [] }];
  }
  if (!isCallExpression(node)) return [];
  if (invocationOf(node) !== undefined) {
    // What a native object mutator installs depends on its descriptors, sources and getters, none of
    // which is read: the array is one the compile does not follow.
    if (mutatesRoot(node, root)) throw new UnfollowableError();
    return [];
  }
  const borrowed = borrowedElements(node, root);
  if (borrowed !== undefined) return borrowed;
  const member = unwrapped(node.expression);
  if (
    (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) ||
    !mayBeArrayOf(member.expression, root) ||
    sourceArrayFunction(member)
  )
    return [];
  const method = frameMemberName(member);
  if (
    method === 'fill' &&
    emptyArrayFill(node.arguments, {
      receiver: member.expression,
      root,
      call: node,
      borrowed: false,
      identity: literalArrayBinding,
    })
  )
    return [];
  const inserted = insertedArguments(method, node.arguments, node);
  return inserted.map((value) => ({ value, keys: [] }));
}

/**
 * Native insertion positions exclude splice's start/delete count and fill's range arguments; a
 * written argument before the first spread keeps its position, later ones may be inserted. Fill
 * writes its first runtime argument, which a spread may supply or leave to a later one.
 */
function insertedArguments(
  method: string | undefined,
  given: readonly Expression[],
  call: CallExpression,
): readonly Expression[] {
  if (method !== 'push' && method !== 'unshift' && method !== 'splice' && method !== 'fill')
    return [];
  if (method === 'fill') return framedConsumedArguments(call, given, 1);
  return method === 'splice' ? nativeSpliceArguments(given) : given;
}

const REMOVALS = new Set(['pop', 'shift', 'splice']);
const MOVING = new Set(['copyWithin', 'reverse', 'shift', 'sort', 'splice', 'unshift']);

/** Whether an expression is the array a binding holds: its name, or the literal it was initialized with. */
export function isRootArray(expression: Expression, root: FrameBinding): boolean {
  return literalArrayBinding(expression) === root || isRootLiteral(expression, root);
}

/**
 * Whether the array a method is called on may be this one: the name of it, or any of the arrays the
 * expression stands for, a condition, a comma, a logical operand, an assignment, a call that
 * returns what it was called on.
 */
export function mayBeArrayOf(receiver: Expression, root: FrameBinding): boolean {
  return returnedTargets(receiver).some((each) => isRootArray(each, root));
}

/** A possible position-moving mutator leaves every assigned numeric entry reachable. */
export function positionsMove(node: Node, root: FrameBinding, methods = MOVING): boolean {
  if (!isCallExpression(node)) return false;
  const movement = arrayMovement(node, methods);
  return movement !== undefined && mayBeArrayOf(movement.receiver, root);
}

interface ArrayMovement {
  readonly call: CallExpression;
  readonly removes: boolean;
}
const INDEX_CHANGES = new Set([...MOVING, 'pop']);

/** Native movements and removals that may precede an unknown-index read. */
export function priorArrayMovements(
  holder: Identifier,
  selected: (receiver: Expression) => boolean,
): readonly ArrayMovement[] {
  const binding = frameBindingOf(holder);
  if (binding === undefined) return [];
  const result: ArrayMovement[] = [];
  for (const node of arrayCandidatesBefore(binding.binding, holder)) {
    if (!isCallExpression(node)) continue;
    const movement = arrayMovement(node, INDEX_CHANGES);
    if (movement !== undefined && selected(movement.receiver))
      result.push({ call: node, removes: REMOVALS.has(movement.method) });
  }
  return result;
}

function arrayMovement(
  node: CallExpression,
  methods: ReadonlySet<string>,
): { readonly method: string; readonly receiver: Expression } | undefined {
  const borrowed = borrowedArrayMutation(node);
  if (borrowed !== undefined) return methods.has(borrowed.method) ? borrowed : undefined;
  const member = unwrapped(node.expression);
  if (!isPropertyAccessExpression(member) && !isElementAccessExpression(member)) return undefined;
  const method = frameMemberName(member);
  return method !== undefined && methods.has(method) && !sourceArrayFunction(member)
    ? { receiver: member.expression, method }
    : undefined;
}

/**
 * Unknown computed positions may be numeric; known non-index own names are not joined elements, and
 * neither is an integer past the greatest array index, which names an ordinary property.
 */
function possibleIndex(key: Expression, index: number | undefined): boolean {
  const value = constantValue(unwrapped(key));
  if (value === undefined) return true;
  return (typeof value === 'number' || typeof value === 'string') && possibleKey(value, index);
}

/** The array literal an array expression is, or stands for through the names that only hold it. */
function arrayLiteralOf(value: Expression): ArrayLiteralExpression | undefined {
  const each = unwrapped(value);
  if (isArrayLiteralExpression(each)) return each;
  const root = literalArrayBinding(value);
  const initial = root?.initializer === undefined ? undefined : unwrapped(root.initializer);
  return initial !== undefined && isArrayLiteralExpression(initial) ? initial : undefined;
}

/** A written literal array behind lexical whole-value aliases, excluding destructured projections. */
export function literalArrayBinding(node: Expression): FrameBinding | undefined {
  let value = unwrapped(node);
  let root: FrameBinding | undefined;
  const seen = new Set<FrameBinding>();
  while (isIdentifier(value)) {
    const selected = frameBindingOf(value);
    if (selected === undefined || selected.keys.length > 0 || seen.has(selected.binding))
      return undefined;
    root = selected.binding;
    seen.add(root);
    if (root.initializer === undefined) return undefined;
    value = soleTarget(unwrapped(root.initializer));
  }
  return isArrayLiteralExpression(value) ? root : undefined;
}

/** Borrowed insertion calls bypass receiver-owned mutators and retain opaque apply lists as arrays. */
function borrowedElements(
  node: CallExpression,
  root: FrameBinding,
): readonly WrittenArrayElement[] | undefined {
  const borrowed = borrowedArrayMutation(node);
  if (borrowed === undefined) return undefined;
  if (!mayBeArrayOf(borrowed.receiver, root)) return [];
  if (
    borrowed.method === 'fill' &&
    emptyArrayFill(borrowed.given, {
      receiver: borrowed.receiver,
      root,
      call: node,
      borrowed: true,
      identity: literalArrayBinding,
    })
  )
    return [];
  const values = insertedArguments(borrowed.method, borrowed.given, node);
  const possibleArray = ['fill', 'push', 'splice', 'unshift'].includes(borrowed.method)
    ? borrowed.unknownList
    : undefined;
  return [
    ...values.map((value) => ({ value, keys: [] })),
    ...(possibleArray === undefined ? [] : [{ value: possibleArray, keys: [], array: true }]),
  ];
}
