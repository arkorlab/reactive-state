import {
  type CallExpression,
  type Expression,
  isBlock,
  isCallExpression,
  isElementAccessExpression,
  isIdentifier,
  isPropertyAccessExpression,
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
import { heldValue } from './framed-held-member-writes.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { alternativesOf } from './framed-mutator-getters.ts';
import { constantOrigin } from './framed-sources.ts';
import { framedCallSource, framedReturnArguments } from './framed-values.ts';
import { yieldedAnswers } from './generator-yields.ts';
import { answersOf } from './kept-code.ts';
import { type CallFrame, frameInto } from './write-call-frames.ts';
import {
  type ClosureCreation,
  MAX_CLOSURE_TARGETS,
  destructuredCreations,
  memberCreations,
} from './write-closure-members.ts';
import { factoryCallFrame } from './write-factory-field-values.ts';
import type { Callees } from './write-handed-formals.ts';
import { handedSources, type Source } from './write-origin-values.ts';

interface ClosureCall {
  readonly call: CallExpression;
  readonly target: Expression;
  readonly receiverSlot?: number;
  readonly receiver?: Expression;
}

interface Target {
  readonly fn: Answering;
  readonly capture: CallFrame | undefined;
}
interface Targets {
  readonly known: readonly Target[];
  readonly unread: boolean;
  readonly captured: readonly Source[];
  readonly incomplete?: true;
}

interface OriginResult {
  readonly sources: readonly Source[];
  readonly reached: 'none' | 'formal';
}

const RECEIVERS = new WeakMap<CallFrame, readonly Source[]>();
const UNREAD = { sources: [], reached: 'formal' } as const;

/** Source closures retain their lexical receiver and the arguments of their creation and invocation. */
export function returnedClosureOrigins(
  at: Expression,
  context: Source,
  callees: Callees,
): OriginResult | undefined {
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
  const action = closureCall(at);
  return action === undefined ? undefined : savedClosureOrigins(action, context, callees);
}

interface SavedCreation {
  readonly value: ClosureCreation;
  readonly chain: readonly ClosureCall[];
}

/** Each reaching assignment can produce its function through a different chain of calls. */
function savedClosureOrigins(
  action: ClosureCall,
  context: Source,
  callees: Callees,
): OriginResult | undefined {
  const values = creationValues(action);
  if (values === undefined) return undefined;
  const pending: SavedCreation[] = values.map((value) => ({ value, chain: [action] }));
  const sources: Source[] = [];
  let visited = 0;
  let branched = values.length > 1;
  const tracing = { context, callees };
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    visited += 1;
    if (visited > MAX_CLOSURE_TARGETS) return UNREAD;
    const step = inspectCreation(current, branched, tracing);
    if (step !== undefined && 'values' in step) {
      branched ||= step.values.length > 1;
      for (const value of step.values) pending.push({ value, chain: step.chain });
      continue;
    }
    const result = step;
    if (result === undefined || result.reached === 'formal') return result;
    sources.push(...result.sources);
  }
  return { sources, reached: 'none' };
}

interface ClosureAlternatives {
  readonly values: readonly ClosureCreation[];
  readonly chain: readonly ClosureCall[];
}

function inspectCreation(
  current: SavedCreation,
  branched: boolean,
  tracing: { readonly context: Source; readonly callees: Callees },
): ClosureAlternatives | OriginResult | undefined {
  const { value, chain } = current;
  const outer = tracing.context.collectionFrame ?? undefined;
  if ('holder' in value) {
    if (value.holder === null) return UNREAD;
    const sources: Source[] = [{ node: value.holder, deep: true, collectionFrame: outer ?? null }];
    for (const step of chain) sources.push(...handedSources(step.call));
    return { sources, reached: 'none' };
  }
  if ('method' in value) {
    const targets = { known: [{ fn: value.method, capture: outer }], unread: false, captured: [] };
    return invokeSaved(current, targets, branched, tracing);
  }
  const selected = savedCreation(value, chain, outer);
  if (selected === undefined && !branched) return undefined;
  if (selected !== undefined && 'values' in selected) return selected;
  const entries = selected?.entries ?? [{ value, capture: outer }];
  const targets = returnedTargetEntries(entries, tracing.callees, isCallExpression(value));
  return invokeSaved(current, targets, branched, tracing);
}

/** A non-callable branch produces no result. An unread callable still needs a conservative origin. */
function invokeSaved(
  current: SavedCreation,
  targets: Targets,
  branched: boolean,
  tracing: { readonly context: Source; readonly callees: Callees },
): OriginResult | undefined {
  if (branched && targets.known.length === 0 && !targets.unread)
    return { sources: [], reached: 'none' };
  return invokeChain([...current.chain], targets, tracing) ?? (branched ? UNREAD : undefined);
}

function savedCreation(
  value: Expression,
  chain: readonly ClosureCall[],
  outer: CallFrame | undefined,
): ClosureAlternatives | { readonly entries: readonly ReturnedValue[] } | undefined {
  const branches = alternativesOf(value);
  if (branches !== undefined) return { values: branches, chain };
  if (!isCallExpression(value)) return { entries: [{ value, capture: outer }] };
  const entries = nestedFactory(value, outer);
  if (entries !== undefined) return { entries };
  const action = closureCall(value);
  if (action === undefined) return undefined;
  const values = creationValues(action);
  return values === undefined ? undefined : { values, chain: [...chain, action] };
}

/** A variable can receive a closure in an assignment before the invocation reads it. */
function creationValues({ target }: ClosureCall): readonly ClosureCreation[] | undefined {
  const constant = constantOrigin(target);
  if (constant !== undefined) {
    if (isPropertyAccessExpression(constant) || isElementAccessExpression(constant))
      return memberCreations(constant);
    return isCallExpression(constant) || alternativesOf(constant) !== undefined
      ? [constant]
      : undefined;
  }
  const name = heldValue(target);
  if (!isIdentifier(name)) return undefined;
  const selected = framedHeldValues(name, [], name);
  if (selected === undefined) return undefined;
  const entries =
    selected.initial === undefined ? selected.held : [selected.initial, ...selected.held];
  if (entries.some((each) => each.keys.length > 0)) return destructuredCreations(entries, name);
  const values = [...new Set(entries.map(({ value }) => constantOrigin(value) ?? value))];
  const [one] = values;
  return selected.held.length > 0 ||
    (one !== undefined && (isCallExpression(one) || alternativesOf(one) !== undefined))
    ? values
    : undefined;
}

/** Only a native call or apply unwraps a member. Overrides keep the ordinary call resolution. */
function closureCall(call: CallExpression): ClosureCall | undefined {
  const expression = unwrapped(call.expression);
  const borrowed =
    isPropertyAccessExpression(expression) || isElementAccessExpression(expression)
      ? borrowedCalleeOf(call)
      : undefined;
  if (borrowed === undefined) {
    const member = isPropertyAccessExpression(expression) || isElementAccessExpression(expression);
    return member
      ? { call, target: expression, receiver: expression.expression }
      : { call, target: expression };
  }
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
  action: Pick<ClosureCall, 'call' | 'receiverSlot' | 'receiver'> | undefined,
  outer: CallFrame | undefined,
): void {
  if (action?.receiver !== undefined) {
    RECEIVERS.set(frame, [{ node: action.receiver, deep: false, collectionFrame: outer ?? null }]);
    return;
  }
  const receivers =
    action?.receiverSlot === undefined ? [] : borrowedArgumentAt(action.call, action.receiverSlot);
  RECEIVERS.set(
    frame,
    receivers.map(({ value: node, keys }) => {
      return {
        node,
        deep: keys.length > 0,
        collectionFrame: outer ?? null,
      };
    }),
  );
}

/** Calling a returned function may itself produce the next closure in a curried call. */
function invokeChain(
  chain: ClosureCall[],
  initial: Targets,
  { context, callees }: { readonly context: Source; readonly callees: Callees },
): OriginResult | undefined {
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
  const awaited = context.awaited === true && fn.asteriskToken === undefined;
  if ((!final || (!awaited && !context.deep)) && answersLater(fn)) return NO_TARGETS;
  const invocation = { fn, call: action.call, given: normalized.given };
  const frame = factoryCallFrame(invocation, capture);
  bindReceiver(frame, action, outer);
  const returned = closureReturns(fn);
  if (final) {
    const values = context.deep ? [...returned, ...yieldedAnswers(fn, true)] : returned;
    for (const node of values)
      sources.push({ node, deep: context.deep, awaited, collectionFrame: frame });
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
  readonly capture: CallFrame | undefined;
}

/** Follow a factory returned by another factory with its own arguments and lexical environment. */
function returnedTargets(
  values: readonly Expression[],
  capture: CallFrame | undefined,
  callees: Callees,
): Targets {
  return returnedTargetEntries(
    values.map((value) => ({ value, capture })),
    callees,
  );
}

function returnedTargetEntries(
  entries: readonly ReturnedValue[],
  callees: Callees,
  fromFactory = true,
): Targets {
  const pending = [...entries];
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
    if (!result.unread) continue;
    found.unread = true;
    found.captured.push(...unresolvedCapture(root, item, fromFactory));
  }
  return found;
}

function nestedFactory(
  call: CallExpression,
  outer: CallFrame | undefined,
): readonly ReturnedValue[] | undefined {
  const source = framedCallSource(call, frameDeclarationOf, true);
  if (source === undefined) return undefined;
  const capture = capturedFactory(call, source, outer);
  const values = framedReturnArguments(call, source, frameDeclarationOf);
  return values.map((value) => ({ value, capture }));
}

/** An unknown callable can retain the receiver and arguments of the call that produced it. */
function unresolvedCapture(
  root: Expression,
  item: ReturnedValue,
  fromFactory: boolean,
): readonly Source[] {
  // Direct callbacks receive the invocation arguments without returning their own identity.
  if (!fromFactory) return [];
  const retained = isCallExpression(root)
    ? handedSources(root)
    : [{ node: item.value, deep: true }];
  return retained.map((source) => ({ ...source, collectionFrame: item.capture ?? null }));
}
