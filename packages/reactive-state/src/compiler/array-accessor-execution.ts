import {
  type CallExpression,
  type ClassDeclaration,
  type ClassExpression,
  type Expression,
  type ElementAccessExpression,
  type PropertyAccessExpression,
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isPropertyAccessExpression,
  isNewExpression,
  isObjectLiteralExpression,
  isSourceFile,
  isSpreadAssignment,
  isTaggedTemplateExpression,
  isTemplateExpression,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type SourceFile,
  type SpreadAssignment,
  type TaggedTemplateExpression,
  type VariableDeclaration,
} from 'typescript/ast';

import { answersLater, isAnswering } from './answers.ts';
import { accessorCallbacks } from './array-accessor-callbacks.ts';
import { accessorClassRoots } from './array-accessor-classes.ts';
import { accessorExpressionMayThrow } from './array-accessor-completion.ts';
import { accessorConstructions } from './array-accessor-constructions.ts';
import {
  accessorChainReach,
  accessorExecutionChildren,
  accessorTargetMayThrow,
} from './array-accessor-control.ts';
import { accessorHelperDefaults } from './array-accessor-defaults.ts';
import { accessorEnumerationGetters } from './array-accessor-enumerations.ts';
import { childHandler, handlerAtOperation, type HandlerPath } from './array-accessor-handlers.ts';
import { accessorJsonCallbacks } from './array-accessor-json.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { globalPathOf } from './code-globals.ts';
import { functionNodes } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { metadataCallee, metadataInitializer } from './input-callees.ts';
import { isTypeOnly } from './scope.ts';
import { possibleBindingGetters, possibleOwnReadGetter } from './throw-getters.ts';
import { writtenOf } from './throw-shapes.ts';

/** Source-known reached helper calls add possible installs without proving async completion. */

export interface AccessorExecution {
  readonly order: readonly number[];
  readonly complete: boolean;
}

interface Reading {
  readonly owner: Node;
  readonly limit: number;
  readonly phase: number;
  readonly anchor: number | undefined;
  readonly complete: boolean;
  readonly eagerRoot?: true;
  readonly caught?: boolean;
}

type ClassDefinition = ClassDeclaration | ClassExpression;
type GetterRead = PropertyAccessExpression | ElementAccessExpression;
type ExecutionAnchor =
  | CallExpression
  | TaggedTemplateExpression
  | NewExpression
  | ClassDefinition
  | GetterRead
  | SpreadAssignment
  | VariableDeclaration;

interface Site<T extends Node> {
  readonly node: T;
  readonly complete: boolean;
  readonly path: HandlerPath;
}

const CALLS = new WeakMap<Node, readonly Site<ExecutionAnchor>[]>();
const REACHED = new WeakMap<
  SourceFile,
  WeakMap<Node, ReadonlyMap<CallExpression, AccessorExecution>>
>();

/** Possible calls before a dispatch, with module startup ordered before the current invocation. */
export function accessorExecutions(
  source: SourceFile,
  operation: Node,
  owner: Node,
): ReadonlyMap<CallExpression, AccessorExecution> {
  const cached =
    REACHED.get(source) ?? new WeakMap<Node, ReadonlyMap<CallExpression, AccessorExecution>>();
  const prior = cached.get(operation);
  if (prior !== undefined) return prior;
  const found = new Map<CallExpression, AccessorExecution>();
  const pending: Reading[] = [
    { owner, limit: operation.pos, phase: 1, anchor: undefined, complete: true },
  ];
  if (!isSourceFile(owner))
    pending.push({ owner: source, limit: Infinity, phase: 0, anchor: undefined, complete: true });
  const ordinary = new Map<Node, Map<boolean | number, readonly number[]>>();
  const protectedCalls = new Map<Node, Map<boolean | number, readonly number[]>>();
  const observation = { source, canResume: handlerAtOperation(operation) };
  for (let reading = pending.pop(); reading !== undefined; reading = pending.pop()) {
    const order = reading.anchor === undefined ? [reading.phase] : [reading.phase, reading.anchor];
    const seen = reading.caught === true ? protectedCalls : ordinary;
    const states = seen.get(reading.owner) ?? new Map<boolean | number, readonly number[]>();
    const state = reading.eagerRoot === true ? reading.limit : reading.complete;
    const old = states.get(state);
    if (old !== undefined && compareAccessorOrder(old, order) >= 0) continue;
    states.set(state, order);
    seen.set(reading.owner, states);
    reachCalls(reading, observation, found, pending);
  }
  cached.set(operation, found);
  REACHED.set(source, cached);
  return found;
}

/** A reached source callee contributes its body, never an uninvoked function merely read here. */
function reachCalls(
  parent: Reading,
  {
    source,
    canResume,
  }: { readonly source: SourceFile; readonly canResume: ReturnType<typeof handlerAtOperation> },
  found: Map<CallExpression, AccessorExecution>,
  pending: Reading[],
): void {
  const inherited = parent.caught === true;
  for (const { node: call, complete, path } of callsOf(parent.owner)) {
    const caught = canResume(path.handler, inherited);
    const certain =
      parent.complete &&
      complete &&
      (path.skippedBy === undefined || !canResume(path.skippedBy, inherited));
    const reading = { ...parent, caught, complete: certain };
    if (!reachedInvocation(call, reading, pending)) continue;
    const invocation =
      caught && reading.complete && invocationInputsMayThrow(call)
        ? { ...reading, complete: false }
        : reading;
    if (!isTaggedTemplateExpression(call)) reachCall(call, invocation, found, pending);
    if (!isNewExpression(call)) reachHelpers(call, invocation, source, pending);
  }
}

/** Each invocation evaluates its target and written arguments before entering the callee. */
function invocationInputsMayThrow(
  call: CallExpression | NewExpression | TaggedTemplateExpression,
): boolean {
  if (isTaggedTemplateExpression(call))
    return (
      accessorTargetMayThrow(call.tag) ||
      (isTemplateExpression(call.template) &&
        call.template.templateSpans.some((span) => accessorExpressionMayThrow(span.expression)))
    );
  return (
    accessorTargetMayThrow(call.expression) ||
    call.arguments?.some((argument) => accessorExpressionMayThrow(argument)) === true
  );
}

/** Collect class and getter work at the cutoff and select invocations evaluated before it. */
function reachedInvocation(
  call: ExecutionAnchor,
  reading: Reading,
  pending: Reading[],
): call is CallExpression | NewExpression | TaggedTemplateExpression {
  if (isClassDefinition(call)) {
    if (call.pos < reading.limit) reachEagerClass(call, reading, pending);
    return false;
  }
  if (call.end > reading.limit && !isVariableDeclaration(call)) return false;
  return !reachGetterInvocation(call, reading, pending);
}

/** Ordinary calls and constructions can enter constructors. Calls can also trigger enumeration. */
function reachCall(
  call: CallExpression | NewExpression,
  reading: Reading,
  found: Map<CallExpression, AccessorExecution>,
  pending: Reading[],
): void {
  if (isCallExpression(call)) {
    recordExecution(found, call, {
      order: [reading.phase, reading.anchor ?? call.end],
      complete: reading.complete,
    });
    reachEnumerationGetters(call, reading, pending);
  }
  reachConstructions(call, reading, pending);
}

/** Reached property reads and own-property copies add their getter bodies separately from calls. */
function reachGetterInvocation(
  anchor: ExecutionAnchor,
  reading: Reading,
  pending: Reading[],
): anchor is GetterRead | SpreadAssignment | VariableDeclaration {
  if (isVariableDeclaration(anchor)) {
    reachBindingGetters(anchor, reading, pending);
    return true;
  }
  if (isSpreadAssignment(anchor)) {
    reachSpreadGetters(anchor, reading, pending);
    return true;
  }
  if (isPropertyAccessExpression(anchor) || isElementAccessExpression(anchor)) {
    reachGetter(anchor, reading, pending);
    return true;
  }
  return false;
}

/** Native own-value enumeration invokes its original getters at this actual call's position. */
function reachEnumerationGetters(call: CallExpression, reading: Reading, pending: Reading[]): void {
  for (const getter of accessorEnumerationGetters(call)) {
    if (getter.body === undefined) continue;
    pending.push({
      owner: getter,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? call.end,
      complete: false,
    });
  }
}

/** An actual getter read adds only its original body as an incomplete possibility. */
function reachGetter(call: GetterRead, reading: Reading, pending: Reading[]): void {
  const getter = possibleOwnReadGetter(call, (name) => metadataInitializer(name));
  if (getter?.body !== undefined)
    pending.push({
      owner: getter,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? call.end,
      complete: false,
    });
}

/** An evaluated object binding adds only the original getter bodies its selected keys read. */
function reachBindingGetters(
  binding: VariableDeclaration,
  reading: Reading,
  pending: Reading[],
): void {
  const getters = possibleBindingGetters(
    binding,
    (name) => metadataInitializer(name),
    reading.limit,
  );
  for (const getter of getters) {
    if (getter.body === undefined) continue;
    pending.push({
      owner: getter,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? Math.min(binding.end, reading.limit),
      complete: false,
    });
  }
}

/** An actual own-property copy adds possible literal getter bodies at that spread's position. */
function reachSpreadGetters(spread: SpreadAssignment, reading: Reading, pending: Reading[]): void {
  const source = writtenOf(spread.expression, (name) => metadataInitializer(name));
  if (!isObjectLiteralExpression(source)) return;
  for (const property of source.properties) {
    if (!isGetAccessorDeclaration(property) || property.body === undefined) continue;
    pending.push({
      owner: property,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? spread.end,
      complete: false,
    });
  }
}

/** Source-helper defaults remain possible separately from its original body completion. */
function reachHelpers(
  call: CallExpression | TaggedTemplateExpression,
  reading: Reading,
  source: SourceFile,
  pending: Reading[],
): void {
  for (const { fn, wrapped, definite } of helperFunctions(call)) {
    if (!isAnswering(fn) || fn.body === undefined || fn.getSourceFile() !== source) continue;
    const defaults = accessorHelperDefaults(call, fn, wrapped);
    for (const root of defaults) {
      pending.push({
        owner: root,
        limit: Infinity,
        phase: reading.phase,
        anchor: reading.anchor ?? call.end,
        complete: false,
      });
    }
    if (!isArrowFunction(fn) && fn.asteriskToken !== undefined) continue;
    pending.push({
      owner: fn,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? call.end,
      complete:
        reading.complete &&
        definite &&
        !answersLater(fn) &&
        !(reading.caught === true && defaults.some((value) => accessorExpressionMayThrow(value))),
      caught: reading.caught === true,
    });
  }
}

/** A class definition evaluates keys, heritage, static initializers and blocks, never instance bodies. */
function reachEagerClass(defined: ClassDefinition, reading: Reading, pending: Reading[]): void {
  for (const { owner, limit } of accessorClassRoots(defined, reading.limit)) {
    pending.push({
      owner,
      limit,
      phase: reading.phase,
      anchor: reading.anchor ?? defined.end,
      complete: false,
      eagerRoot: true,
    });
  }
}

/** Class definition is an evaluation anchor, separate from its deferred members. */
function isClassDefinition(node: Node): node is ClassDefinition {
  return isClassDeclaration(node) || isClassExpression(node);
}

/** Construction roots remain possible across later data replacements, regardless of source order. */
function reachConstructions(
  call: CallExpression | NewExpression,
  reading: Reading,
  pending: Reading[],
): void {
  for (const root of accessorConstructions(call)) {
    pending.push({
      owner: root,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? call.end,
      complete: false,
    });
  }
}

interface HelperFunction {
  readonly fn: Node;
  readonly wrapped: boolean;
  readonly definite: boolean;
}

/** Possible helper sources keep their original arguments but establish completion only by identity. */
function helperFunctions(
  call: CallExpression | TaggedTemplateExpression,
): readonly HelperFunction[] {
  const target = isTaggedTemplateExpression(call) ? call.tag : call.expression;
  const candidates = functionNodes(target);
  const direct = candidates.length === 0 ? undefined : metadataCallee(target, 'captures');
  const helpers: HelperFunction[] = candidates.map((fn) => {
    const definite = fn === direct;
    return { fn, wrapped: false, definite };
  });
  if (isTaggedTemplateExpression(call)) return helpers;
  const wrapped = [
    ...wrappedSources(call),
    ...accessorCallbacks(call),
    ...accessorJsonCallbacks(call),
  ];
  for (const source of wrapped) {
    for (const fn of functionNodes(source)) helpers.push({ fn, wrapped: true, definite: false });
  }
  return helpers;
}

/** Invoked native-shaped wrappers keep their source target without proving caller completion. */
function wrappedSources(call: CallExpression): readonly Expression[] {
  const bound = boundCallOf(call);
  if (bound !== undefined) return [bound.source];
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const prefix = framedArgumentPrefix(call, call.arguments, 1);
    const source = prefix.values[0];
    return source === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
      ? []
      : [source];
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return [];
  const method = frameMemberName(callee);
  return method === 'call' || method === 'apply' ? [callee.expression] : [];
}

/** A later possible invocation never erases an earlier path whose completion remains unknown. */
function recordExecution(
  found: Map<CallExpression, AccessorExecution>,
  call: CallExpression,
  execution: AccessorExecution,
): void {
  const prior = found.get(call);
  found.set(call, {
    order:
      prior === undefined || compareAccessorOrder(prior.order, execution.order) < 0
        ? execution.order
        : prior.order,
    complete: execution.complete && prior?.complete !== false,
  });
}

/** Lexical order is used only within one actual reaching-call phase, never as a completion proof. */
export function compareAccessorOrder(left: readonly number[], right: readonly number[]): number {
  let index = 0;
  const length = Math.min(left.length, right.length);
  while (index < length) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
    index += 1;
  }
  return left.length - right.length;
}

/** A body index excludes deferred declarations and literal-false branches, never running code. */
function callsOf(owner: Node): readonly Site<ExecutionAnchor>[] {
  const cached = CALLS.get(owner);
  if (cached !== undefined) return cached;
  const body = isAnswering(owner) ? owner.body : owner;
  const pending: Site<Node>[] =
    body === undefined ? [] : [{ node: body, complete: true, path: { handler: 'caller' } }];
  const found: Site<ExecutionAnchor>[] = [];
  const skips = browserOnlyIn(owner.getSourceFile());
  for (let site = pending.pop(); site !== undefined; site = pending.pop()) {
    const { node, complete, path } = site;
    if (skips(node) || isTypeOnly(node)) continue;
    if (isClassDefinition(node)) {
      found.push({ node, complete, path });
      continue;
    }
    if (
      isCallExpression(node) ||
      isTaggedTemplateExpression(node) ||
      isNewExpression(node) ||
      isPropertyAccessExpression(node) ||
      isElementAccessExpression(node) ||
      isSpreadAssignment(node) ||
      isVariableDeclaration(node)
    ) {
      const reach = accessorChainReach(node);
      if (reach !== 'never') found.push({ node, complete: complete && reach === 'always', path });
    }
    accessorExecutionChildren(node, (child, certain, afterPossibleThrow = false) => {
      pending.push({
        node: child,
        complete: complete && certain,
        path: childHandler(node, child, path, afterPossibleThrow),
      });
    });
  }
  CALLS.set(owner, found);
  return found;
}

/** Visit a setter's source-written effects, leaving nested function bodies deferred. */
export function visitSetterChildren(node: Node, visit: (child: Node) => void): void {
  if (isClassDefinition(node)) {
    for (const root of accessorClassRoots(node, Infinity)) visit(root.owner);
    return;
  }
  if (isNewExpression(node) || isCallExpression(node)) {
    for (const root of accessorConstructions(node)) visit(root);
  }
  accessorExecutionChildren(node, visit);
}
