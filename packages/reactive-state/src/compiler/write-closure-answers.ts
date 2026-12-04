import {
  type CallExpression,
  type Expression,
  isBlock,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { answersLater, isAnswering, type Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { thisOwner } from './class-member-entries.ts';
import { borrowedArgumentAt } from './cross-call-arguments.ts';
import { borrowedCalleeOf } from './cross-calls.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedFactoryCall } from './framed-factory-calls.ts';
import { framedFactoryReturns } from './framed-factory-returns.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { alternativesOf } from './framed-mutator-getters.ts';
import { constantOrigin } from './framed-sources.ts';
import { framedCallSource, framedReturnArguments } from './framed-values.ts';
import { yieldedAnswers } from './generator-yields.ts';
import { answersOf } from './kept-code.ts';
import { type CallFrame, frameInto } from './write-call-frames.ts';
import { factoryCallFrame } from './write-factory-field-values.ts';
import type { Callees } from './write-handed-formals.ts';
import { handedSources, type Source } from './write-origin-values.ts';

interface ClosureCall {
  readonly call: CallExpression;
  readonly target: Expression;
  readonly receiverSlot?: number;
}

interface Target {
  readonly fn: Answering;
  readonly capture: CallFrame;
}
interface Targets {
  readonly known: readonly Target[];
  readonly unread: boolean;
  readonly captured: readonly Source[];
  readonly incomplete?: true;
}

const RECEIVERS = new WeakMap<CallFrame, readonly Source[]>();
const MAX_CLOSURE_TARGETS = 128;
const UNREAD = { sources: [], reached: 'formal' } as const;

/** Source closures retain their lexical receiver and the arguments of their creation and invocation. */
export function returnedClosureOrigins(
  at: Expression,
  context: Source,
  callees: Callees,
): { readonly sources: readonly Source[]; readonly reached: 'none' | 'formal' } | undefined {
  const outer = context.collectionFrame ?? undefined;
  if (at.kind === SyntaxKind.ThisKeyword) {
    const owner = thisOwner(at);
    const frame = owner === undefined ? undefined : frameInto(outer, owner);
    const receivers = frame === undefined ? undefined : RECEIVERS.get(frame);
    return receivers === undefined
      ? undefined
      : {
          sources: receivers.map((each) => ({ ...each, deep: each.deep || context.deep })),
          reached: 'none',
        };
  }
  if (!isCallExpression(at)) return undefined;
  const chain: ClosureCall[] = [];
  const seen = new Set<Node>();
  let action = closureCall(at);
  while (action !== undefined && !seen.has(action.call)) {
    seen.add(action.call);
    const creation = creationAt(action);
    if (creation === undefined || !isCallExpression(creation)) return undefined;
    chain.push(action);
    const source = framedCallSource(creation, frameDeclarationOf, true);
    if (source !== undefined) {
      const capture = capturedFactory(creation, source, outer);
      const values = framedReturnArguments(creation, source, frameDeclarationOf);
      return invokeChain(chain, returnedTargets(values, capture, callees), { context, callees });
    }
    action = closureCall(creation);
  }
  return undefined;
}

/** A variable can receive a closure in an assignment before the invocation reads it. */
function creationAt({ call, target }: ClosureCall): Expression | undefined {
  const constant = constantOrigin(target);
  const name = unwrapped(target);
  if (constant !== undefined || !isIdentifier(name)) return constant;
  const values = framedHeldValues(name, [], call);
  if (values === undefined) return undefined;
  const entries = values.initial === undefined ? values.held : [values.initial, ...values.held];
  const [one] = entries;
  return one !== undefined &&
    entries.every((each) => each.keys.length === 0 && each.value === one.value)
    ? constantOrigin(one.value)
    : undefined;
}

/** Only a native call or apply unwraps a member. Overrides keep the ordinary call resolution. */
function closureCall(call: CallExpression): ClosureCall | undefined {
  const expression = unwrapped(call.expression);
  const borrowed =
    isPropertyAccessExpression(expression) || isElementAccessExpression(expression)
      ? borrowedCalleeOf(call)
      : undefined;
  if (borrowed === undefined) return { call, target: expression };
  const [source] = borrowed.sources;
  return borrowed.sources.length === 1 && source?.keys.length === 0
    ? { call, target: source.value, receiverSlot: borrowed.receiverSlot }
    : undefined;
}

/** A closure stops at the factory's own this, including a receiver captured earlier by native bind. */
function capturedFactory(
  creation: CallExpression,
  source: NonNullable<ReturnType<typeof framedCallSource>>,
  outer: CallFrame | undefined,
): CallFrame {
  const frame = factoryCallFrame({ ...source, call: creation }, outer);
  const firstBind = source.bindings?.[0];
  const receiver =
    firstBind === undefined ? closureCall(creation) : { call: firstBind, receiverSlot: 0 };
  bindReceiver(frame, receiver, outer);
  return frame;
}

function bindReceiver(
  frame: CallFrame,
  action: Pick<ClosureCall, 'call' | 'receiverSlot'> | undefined,
  outer: CallFrame | undefined,
): void {
  const receivers =
    action?.receiverSlot === undefined ? [] : borrowedArgumentAt(action.call, action.receiverSlot);
  const collectionFrame = outer ?? null;
  RECEIVERS.set(
    frame,
    receivers.map(({ value: node, keys }) => ({ node, deep: keys.length > 0, collectionFrame })),
  );
}

/** Calling a returned function may itself produce the next closure in a curried call. */
function invokeChain(
  chain: ClosureCall[],
  initial: Targets,
  { context, callees }: { readonly context: Source; readonly callees: Callees },
): { readonly sources: readonly Source[]; readonly reached: 'none' | 'formal' } | undefined {
  // Conditional returns can branch at every application of a curried function.
  let remaining = MAX_CLOSURE_TARGETS;
  let targets = initial;
  const sources: Source[] = [];
  for (let action = chain.pop(); action !== undefined; action = chain.pop()) {
    if (targets.incomplete === true) return UNREAD;
    if (targets.known.length === 0 && !targets.unread) return undefined;
    sources.push(...targets.captured);
    remaining -= targets.known.length;
    if (
      remaining < 0 ||
      targets.known.some(
        ({ fn }) => frameInto(context.collectionFrame ?? undefined, fn) !== undefined,
      )
    )
      return UNREAD;
    if (targets.unread) sources.push(...handedSources(action.call));
    const next = nextTargets(action, targets, {
      context,
      callees,
      sources,
      final: chain.length === 0,
    });
    if (next === undefined) return undefined;
    targets = next;
  }
  return { sources, reached: 'none' };
}

interface Calling {
  readonly context: Source;
  readonly callees: Callees;
  readonly sources: Source[];
  readonly final: boolean;
}
const NO_TARGETS: Targets = { known: [], unread: false, captured: [] };

/** Each alternative retains its own receiver and the lexical environment of its selection. */
function nextTargets(action: ClosureCall, targets: Targets, calling: Calling): Targets | undefined {
  const known: Target[] = [];
  const captured: Source[] = [];
  let unread = targets.unread;
  for (const target of targets.known) {
    const result = invokeTarget(action, target, calling);
    if (result === undefined || result.incomplete === true) return result;
    known.push(...result.known);
    captured.push(...result.captured);
    unread ||= result.unread;
  }
  return { known, unread, captured };
}

/** Bind the actual arguments once per returned callable before following its own answers. */
function invokeTarget(
  action: ClosureCall,
  { fn, capture }: Target,
  { context, callees, sources, final }: Calling,
): Targets | undefined {
  const normalized =
    action.receiverSlot === undefined
      ? { given: action.call.arguments }
      : framedFactoryCall(action.call, () => fn, frameDeclarationOf, true);
  if (normalized === undefined) return undefined;
  const outer = context.collectionFrame ?? undefined;
  if (answersLater(fn) && (!final || !context.deep)) return NO_TARGETS;
  const invocation = { fn, call: action.call, given: normalized.given };
  const frame = factoryCallFrame(invocation, capture);
  bindReceiver(frame, action, outer);
  const returned = closureReturns(fn);
  if (final) {
    const values = context.deep ? [...returned, ...yieldedAnswers(fn, true)] : returned;
    for (const node of values) sources.push({ node, deep: context.deep, collectionFrame: frame });
    return NO_TARGETS;
  }
  const values = framedReturnArguments(
    action.call,
    { ...invocation, returned },
    frameDeclarationOf,
  );
  return returnedTargets(values, frame, callees);
}

/** Written branches and early returns determine which answers can reach the caller. */
function closureReturns(fn: Answering): readonly Expression[] {
  const written =
    fn.body !== undefined && isBlock(fn.body)
      ? framedFactoryReturns(fn.body, () => true, true)
      : undefined;
  return written ?? answersOf(fn);
}

interface ReturnedValue {
  readonly value: Expression;
  readonly capture: CallFrame;
}

/** Follow a factory returned by another factory with its own arguments and lexical environment. */
function returnedTargets(
  values: readonly Expression[],
  capture: CallFrame,
  callees: Callees,
): Targets {
  const pending = values.map((value) => ({ value, capture }));
  const found: { known: Target[]; captured: Source[]; unread: boolean } = {
    known: [],
    captured: [],
    unread: false,
  };
  let visited = 0;
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    visited += 1;
    if (visited > MAX_CLOSURE_TARGETS) return { ...found, incomplete: true };
    const root = constantOrigin(item.value) ?? unwrapped(item.value);
    const branches = alternativesOf(root);
    if (branches !== undefined) {
      for (const value of branches) pending.push({ value, capture: item.capture });
      continue;
    }
    const local = isCallExpression(root) ? nestedFactory(root, item.capture) : undefined;
    if (local !== undefined) {
      pending.push(...local);
      continue;
    }
    const result = callees.functionsOf(item.value, []);
    found.known.push(
      ...result.functions.filter(isAnswering).map((fn) => ({ fn, capture: item.capture })),
    );
    if (result.unread) {
      found.unread = true;
      found.captured.push(...unresolvedCapture(root, item));
    }
  }
  return found;
}

function nestedFactory(
  call: CallExpression,
  outer: CallFrame,
): readonly ReturnedValue[] | undefined {
  const source = framedCallSource(call, frameDeclarationOf, true);
  if (source === undefined) return undefined;
  const capture = capturedFactory(call, source, outer);
  const values = framedReturnArguments(call, source, frameDeclarationOf);
  return values.map((value) => ({ value, capture }));
}

/** An unknown callable can retain the receiver and arguments of the call that produced it. */
function unresolvedCapture(root: Expression, item: ReturnedValue): readonly Source[] {
  const retained = isCallExpression(root)
    ? handedSources(root)
    : [{ node: item.value, deep: true }];
  return retained.map((source) => ({ ...source, collectionFrame: item.capture }));
}
