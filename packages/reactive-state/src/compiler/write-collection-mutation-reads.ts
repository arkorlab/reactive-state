import { type CallExpression, type Expression, type Identifier, type Node } from 'typescript/ast';

import { isAnswering } from './answers.ts';
import { metadataDefaults } from './input-defaults.ts';
import { type CallFrame, framesKey } from './write-call-frames.ts';
import {
  type CollectionHelper,
  collectionHelperActuals,
  forwardedNativeArray,
  helperFrame,
} from './write-collection-helpers.ts';
import type { UntracedValue } from './write-untraced-arguments.ts';

export interface IndexedWrite {
  readonly order: number;
  readonly values: readonly Expression[];
  readonly mutator?: CallExpression;
}

export interface MutationIndex {
  readonly aliases: ReadonlyMap<Node, readonly Node[]>;
  readonly writes: ReadonlyMap<Node, readonly IndexedWrite[]>;
  readonly helpers: ReadonlyMap<Node, readonly CollectionHelper[]>;
}

interface MutationRead {
  readonly bound: Identifier;
  readonly scope: Node;
  readonly frames: CallFrame | undefined;
}

type SeenScopes = Map<Node, Set<Node>>;

interface ObservedMutations {
  follows(helper: CollectionHelper, scope: Node, frames: CallFrame | undefined): boolean;
  values(
    write: IndexedWrite,
    scope: Node,
    nativeArray: (receiver: Expression) => boolean,
    frames: CallFrame | undefined,
  ): readonly Expression[];
}

export interface MutationTrace {
  readonly indexOf: (scope: Node) => MutationIndex;
  readonly outer: CallFrame | undefined;
  readonly exact: Map<string, SeenScopes>;
  readonly counts: Map<Identifier, number>;
  readonly fallback: SeenScopes;
  readonly helpersOfFrames: Map<CallFrame, CollectionHelper>;
  readonly framedActuals: Set<CallFrame>;
  readonly defaults: Set<Node>;
  readonly observed?: ObservedMutations;
}

// Each receiver gets a few path-sensitive contexts. Further visits collect possible
// writes and actuals over the lexical graph, whose size does not depend on call paths.
const EXACT_CONTEXT_LIMIT = 4;

export function mutationTrace(
  indexOf: (scope: Node) => MutationIndex,
  outer: CallFrame | undefined,
  observed?: ObservedMutations,
): MutationTrace {
  return {
    indexOf,
    outer,
    exact: new Map(),
    counts: new Map(),
    fallback: new Map(),
    helpersOfFrames: new Map(),
    framedActuals: new Set(),
    defaults: new Set(),
    ...(observed !== undefined && { observed }),
  };
}

export function framedValues(values: readonly Expression[], frames?: CallFrame): UntracedValue[] {
  return values.map((value) => ({ value, frames }));
}

/** One visit per reachable alias in the current lexical scope and invocation. */
function mutationRoots(
  bound: Identifier,
  index: MutationIndex,
  seen: Set<Node>,
): { readonly writes: ReadonlySet<IndexedWrite>; readonly helpers: ReadonlySet<CollectionHelper> } {
  const writes = new Set<IndexedWrite>();
  const helpers = new Set<CollectionHelper>();
  const pending: Node[] = [bound];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each)) continue;
    seen.add(each);
    const own = index.writes.get(each);
    const forwarded = index.helpers.get(each);
    const derived = index.aliases.get(each);
    if (own !== undefined) for (const write of own) writes.add(write);
    if (forwarded !== undefined) for (const helper of forwarded) helpers.add(helper);
    if (derived !== undefined) pending.push(...derived);
  }
  return { writes, helpers };
}

function seenIn(scope: Node, scopes: SeenScopes): Set<Node> {
  let seen = scopes.get(scope);
  if (seen === undefined) {
    seen = new Set();
    scopes.set(scope, seen);
  }
  return seen;
}

function exactScopes(frames: CallFrame | undefined, trace: MutationTrace): SeenScopes {
  const chain = JSON.stringify(framesKey(frames));
  let scopes = trace.exact.get(chain);
  if (scopes === undefined) {
    scopes = new Map();
    trace.exact.set(chain, scopes);
  }
  return scopes;
}

function appendWrites(
  writes: ReadonlySet<IndexedWrite>,
  { scope, frames }: Pick<MutationRead, 'scope' | 'frames'>,
  trace: MutationTrace,
  values: UntracedValue[],
): void {
  const ordered = [...writes].toSorted((left, right) => left.order - right.order);
  const nativeArray = (receiver: Expression): boolean =>
    forwardedNativeArray(receiver, frames, trace.helpersOfFrames);
  for (const write of ordered) {
    const selected = trace.observed?.values(write, scope, nativeArray, frames) ?? write.values;
    values.push(...framedValues(selected, frames));
  }
}

/** Keep live outer helper actuals for writes which capture a binding from an enclosing helper. */
function appendOuterActuals(
  frames: CallFrame | undefined,
  trace: MutationTrace,
  values: UntracedValue[],
): void {
  for (let active = frames; active !== undefined; active = active.outer) {
    const helper = trace.helpersOfFrames.get(active);
    if (helper === undefined || trace.framedActuals.has(active)) break;
    trace.framedActuals.add(active);
    values.push(...framedValues(collectionHelperActuals(helper.call), active.outer));
    appendDefaults(helper.fn, trace, values);
  }
}

function appendDefaults(scope: Node, trace: MutationTrace, values: UntracedValue[]): void {
  if (trace.defaults.has(scope) || !isAnswering(scope)) return;
  trace.defaults.add(scope);
  const defaults = metadataDefaults(scope, new Map(), { unknownFrom: 0 });
  values.push(...framedValues(defaults, trace.outer));
}

/** Union all writes, helper arguments and defaults still reachable from a cutoff receiver. */
function appendRemaining(
  helper: CollectionHelper,
  trace: MutationTrace,
  values: UntracedValue[],
): void {
  const pending = [helper];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const seen = seenIn(next.fn, trace.fallback);
    if (seen.has(next.formal)) continue;
    appendDefaults(next.fn, trace, values);
    const roots = mutationRoots(next.formal, trace.indexOf(next.fn), seen);
    appendWrites(roots.writes, { scope: next.fn, frames: trace.outer }, trace, values);
    for (const nested of roots.helpers) {
      if (trace.observed?.follows(nested, next.fn, undefined) === false) continue;
      values.push(...framedValues(collectionHelperActuals(nested.call), trace.outer));
      pending.push(nested);
    }
  }
}

function followHelper(
  helper: CollectionHelper,
  frames: CallFrame | undefined,
  trace: MutationTrace,
  reading: { readonly pending: MutationRead[]; readonly values: UntracedValue[] },
): void {
  const count = trace.counts.get(helper.formal) ?? 0;
  const inner = count < EXACT_CONTEXT_LIMIT ? helperFrame(helper, frames) : undefined;
  if (inner !== undefined) {
    trace.counts.set(helper.formal, count + 1);
    trace.helpersOfFrames.set(inner, helper);
    reading.pending.push({ bound: helper.formal, scope: helper.fn, frames: inner });
    return;
  }
  reading.values.push(...framedValues(collectionHelperActuals(helper.call), frames));
  appendOuterActuals(frames, trace, reading.values);
  appendRemaining(helper, trace, reading.values);
}

/** Follow the collection's own writes, folding repeated contexts over lexical receiver bindings. */
export function mutationInputs(
  read: MutationRead,
  traced: MutationTrace,
): readonly UntracedValue[] {
  const pending = [read];
  const values: UntracedValue[] = [];
  const reading = { pending, values };
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { bound, scope, frames } = next;
    const seen = seenIn(scope, exactScopes(frames, traced));
    if (seen.has(bound)) continue;
    const roots = mutationRoots(bound, traced.indexOf(scope), seen);
    appendWrites(roots.writes, next, traced, values);
    for (const helper of roots.helpers)
      if (traced.observed?.follows(helper, scope, frames) !== false)
        followHelper(helper, frames, traced, reading);
  }
  return values;
}
