import {
  type BinaryExpression,
  type CallExpression,
  type ConditionalExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  type NewExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import type { Answering } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedFactoryArguments } from './framed-factory-arguments.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantOrigin, framedCondition, framedSourceValues } from './framed-sources.ts';
import { framedCallSource } from './framed-values.ts';
import { selectedValue } from './middleware-selections.ts';
import { useOf } from './uses.ts';
import type { Callees } from './write-handed-formals.ts';
import type { InstanceRead, InstanceReceiver } from './write-origin-values.ts';

export type InstanceConstruction = NewExpression | CallExpression;

interface ConstructionReceivers {
  readonly sites: readonly InstanceConstruction[];
  readonly unread: boolean;
  readonly other: boolean;
}

const MAX_REFLECT_ARGUMENTS = 3;
const LOGICAL_RECEIVERS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);
interface ReceiverFactory {
  readonly fn: Answering;
  readonly given: readonly Expression[] | null;
  readonly returns: ReadonlyMap<Expression, ReadonlySet<Expression>>;
}

const FACTORIES = new WeakMap<CallExpression, ReceiverFactory | null>();
const OBSERVED = new WeakMap<Expression, WeakMap<InstanceConstruction, InstanceReceiver>>();
/** The allocation expression and the invocation at which this particular result was produced. */
export interface ObservedAllocation {
  readonly site: NewExpression;
  readonly result: Expression;
}

interface AllocationChoices {
  readonly allocations: readonly ObservedAllocation[];
  readonly other: boolean;
}

interface AllocationCaller {
  readonly exits: ReadonlySet<Expression>;
  readonly call: CallExpression;
  readonly fn: Node;
  readonly receiver: AllocationNode;
}

interface AllocationNode {
  readonly allocations: Set<ObservedAllocation>;
  readonly callers: AllocationCaller[];
  other: boolean;
  dependencies: number;
}

const ALLOCATIONS = new WeakMap<Expression, AllocationChoices>();
type ReturnedSources = Map<ObservedAllocation, Set<Expression>>;
const RETURNED = new WeakMap<ObservedAllocation, ReturnedSources>();
const INSTANCES = new WeakMap<NewExpression, WeakMap<Expression, ObservedAllocation>>();

/** Repeated getter answers at the same observation and construction share their recursion and result caches. */
export function observedInstance(
  { holder, observation }: Pick<InstanceReceiver, 'holder' | 'observation'>,
  site: InstanceConstruction,
  result: Expression,
): InstanceReceiver {
  const sites = OBSERVED.get(observation) ?? new WeakMap<InstanceConstruction, InstanceReceiver>();
  const known = sites.get(site);
  if (known !== undefined) return known;
  const receiver = { site, result, holder, observation };
  sites.set(site, receiver);
  OBSERVED.set(observation, sites);
  return receiver;
}

/** Native Reflect calls have an exact target and optional newTarget slot here. */
function directConstruction(holder: Expression, callees?: Callees): holder is InstanceConstruction {
  return (
    isNewExpression(holder) ||
    (isCallExpression(holder) &&
      callees?.nativePathOf(holder.expression) === 'Reflect.construct' &&
      holder.arguments.length <= MAX_REFLECT_ARGUMENTS &&
      holder.arguments.every((argument) => !isSpreadElement(argument)))
  );
}

/** Preserve each construction site reached through an explicit receiver choice or a local factory. */
export function constructionReceivers(
  holder: Expression,
  callees?: Callees,
  onThis?: (value: Expression) => void,
): ConstructionReceivers {
  if (directConstruction(holder, callees)) return { sites: [holder], unread: false, other: false };
  if (!isCallExpression(holder) && !isIdentifier(holder) && !receiverChoice(holder)) {
    if (holder.kind === SyntaxKind.ThisKeyword) onThis?.(holder);
    return { sites: [], unread: false, other: true };
  }
  const sites = new Set<InstanceConstruction>();
  const found = { sites, onThis };
  const seen = new Set<Node>();
  const pending: Node[] = [holder];
  let unread = false;
  let other = false;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (seen.has(node)) continue;
    seen.add(node);
    const remaining = visitReceiver(node, callees, found, pending);
    unread ||= remaining === 'unread';
    other ||= remaining === 'other';
  }
  return { sites: [...sites], unread, other: other || unread || sites.size === 0 };
}

/** Resolve direct allocations at this use of the binding, including its possible prior assignments. */
export function observedAllocations(holder: Expression | undefined): readonly ObservedAllocation[] {
  return holder === undefined ? [] : allocationChoices(holder).allocations;
}

export function definitelyObservedAllocation(
  holder: Expression,
  allocation: ObservedAllocation,
): boolean {
  const { allocations, other } = allocationChoices(holder);
  return !other && allocations.length === 1 && allocations[0] === allocation;
}

/** Summarize each returned expression in its own frame before projecting it into a caller. */
function allocationChoices(holder: Expression): AllocationChoices {
  const known = ALLOCATIONS.get(holder);
  if (known !== undefined) return known;
  const nodes = new Map<Expression, AllocationNode>();
  const root = allocationNode(holder, nodes);
  for (const [value, node] of nodes) readAllocation(value, node, nodes);
  closeAllocationChoices(nodes);
  propagateAllocations(nodes);
  for (const [value, node] of nodes) ALLOCATIONS.set(value, finishedAllocation(node));
  return ALLOCATIONS.get(holder) ?? finishedAllocation(root);
}

function finishedAllocation(node: AllocationNode): AllocationChoices {
  return { allocations: [...node.allocations], other: node.other || node.dependencies > 0 };
}

function allocationNode(value: Expression, nodes: Map<Expression, AllocationNode>): AllocationNode {
  const known = nodes.get(value);
  if (known !== undefined) return known;
  const node: AllocationNode = {
    allocations: new Set(),
    callers: [],
    dependencies: 0,
    other: false,
  };
  nodes.set(value, node);
  return node;
}

function readAllocation(
  value: Expression,
  node: AllocationNode,
  nodes: Map<Expression, AllocationNode>,
): void {
  const known = ALLOCATIONS.get(value);
  if (known !== undefined) {
    node.other = known.other;
    for (const allocation of known.allocations) node.allocations.add(allocation);
    return;
  }
  const choices = constructionReceivers(constantOrigin(value) ?? unwrapped(value));
  node.other = choices.other;
  for (const site of choices.sites) {
    if (isNewExpression(site)) {
      node.allocations.add(instanceAt(site, site));
      continue;
    }
    const factory = receiverFactory(site);
    if (factory === undefined || factory.returns.size === 0) {
      node.other = true;
      continue;
    }
    for (const [answer, exits] of factory.returns) {
      const returned = allocationNode(answer, nodes);
      returned.callers.push({ call: site, fn: factory.fn, receiver: node, exits });
      node.dependencies += 1;
    }
  }
}

/** An unread return or a dependency cycle leaves its caller unable to prove a unique receiver. */
function closeAllocationChoices(nodes: ReadonlyMap<Expression, AllocationNode>): void {
  const complete: AllocationNode[] = [];
  for (const node of nodes.values()) {
    if (node.dependencies === 0) complete.push(node);
  }
  for (let node = complete.pop(); node !== undefined; node = complete.pop()) {
    for (const { receiver } of node.callers) {
      receiver.other ||= node.other;
      receiver.dependencies -= 1;
      if (receiver.dependencies === 0) complete.push(receiver);
    }
  }
}

/** Each concrete constructor and result pair propagates once at each expression, including in cycles. */
function propagateAllocations(nodes: ReadonlyMap<Expression, AllocationNode>): void {
  const pending: { readonly node: AllocationNode; readonly allocation: ObservedAllocation }[] = [];
  for (const node of nodes.values()) {
    for (const allocation of node.allocations) pending.push({ node, allocation });
  }
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    for (const caller of entry.node.callers) {
      const { receiver } = caller;
      const answer = returnToCaller(entry.allocation, caller);
      if (receiver.allocations.has(answer)) continue;
      receiver.allocations.add(answer);
      pending.push({ node: receiver, allocation: answer });
    }
  }
}

/** A result created in this invocation gets its own identity and inherits the source's earlier writes. */
function returnToCaller(
  allocation: ObservedAllocation,
  { fn, call, exits }: AllocationCaller,
): ObservedAllocation {
  const { site, result } = allocation;
  if (result.pos < fn.pos || result.end > fn.end) return allocation;
  const answer = instanceAt(site, call);
  if (answer !== allocation) {
    const sources = RETURNED.get(answer) ?? new Map<ObservedAllocation, Set<Expression>>();
    const paths = sources.get(allocation) ?? new Set<Expression>();
    for (const exit of exits) paths.add(exit);
    RETURNED.set(answer, sources.set(allocation, paths));
  }
  return answer;
}

/** One source allocation can produce distinct instances at separate factory invocations. */
function instanceAt(site: NewExpression, result: Expression): ObservedAllocation {
  const uses = INSTANCES.get(site) ?? new WeakMap<Expression, ObservedAllocation>();
  INSTANCES.set(site, uses);
  const allocation = uses.get(result) ?? { site, result };
  uses.set(result, allocation);
  return allocation;
}

export interface FactoryResult extends ReceiverFactory {
  readonly sources: ReadonlyMap<ObservedAllocation, ReadonlySet<Expression>>;
  readonly call: CallExpression;
}

/** An allocation returned by a source factory can already carry writes from inside that invocation. */
export function returnedAllocations(allocation: ObservedAllocation): FactoryResult | undefined {
  const sources = RETURNED.get(allocation);
  const call = allocation.result;
  if (sources === undefined || !isCallExpression(call)) return undefined;
  const factory = receiverFactory(call);
  return factory === undefined ? undefined : { ...factory, sources, call };
}

/** In a direct wrapper call, adjacent reads of one name select the same allocation. */
export function sameWrappedReceiver(member: Expression, receiver: Expression | undefined): boolean {
  if (receiver === undefined || !plainMember(member)) return false;
  const holder = unwrapped(member.expression);
  const actual = unwrapped(receiver);
  if (!isIdentifier(holder) || !isIdentifier(actual) || holder.text !== actual.text) return false;
  const { at, parent } = useOf(actual);
  if (!isCallExpression(parent)) return false;
  const selected = useOf(member).at;
  if (Object.is(parent.arguments[1], at)) return Object.is(parent.arguments[0], selected);
  const wrapper = unwrapped(parent.expression);
  return (
    Object.is(parent.arguments[0], at) &&
    plainMember(wrapper) &&
    Object.is(wrapper.expression, selected)
  );
}

function plainMember(node: Expression): node is InstanceRead {
  if (isPropertyAccessExpression(node)) return true;
  return isElementAccessExpression(node) && framedQuietPrimitive(node.argumentExpression);
}

/** Collect a concrete construction or report a viable receiver from any other source. */
function visitReceiver(
  node: Node,
  callees: Callees | undefined,
  found: {
    readonly sites: Set<InstanceConstruction>;
    readonly onThis: ((value: Expression) => void) | undefined;
  },
  pending: Node[],
): 'unread' | 'other' | undefined {
  if (!isExpression(node)) return isClassDeclaration(node) ? 'other' : 'unread';
  const value = constantOrigin(node) ?? unwrapped(node);
  if (value.kind === SyntaxKind.ThisKeyword) found.onThis?.(value);
  if (directConstruction(value, callees)) {
    found.sites.add(value);
    return undefined;
  }
  if (receiverChoice(value)) return addReceiverChoices(value, callees, pending);
  if (isIdentifier(value)) return addBindingReceivers(value, pending);
  if (isCallExpression(value)) {
    if (callees !== undefined) return addFactoryCandidates(value, pending) ? 'unread' : undefined;
    found.sites.add(value);
    return undefined;
  }
  return closedOtherValue(value) ? 'other' : 'unread';
}

/** A mutable variable supplies the values that can still reach this use of its binding. */
function addBindingReceivers(name: Identifier, pending: Node[]): 'unread' | undefined {
  const values = framedHeldValues(name, [], name);
  if (values === undefined) return 'unread';
  const sources = values.initial === undefined ? values.held : [values.initial, ...values.held];
  let unread = sources.length === 0;
  for (const { value, keys } of sources) {
    const selected = keys.length === 0 ? value : selectedValue(value, keys);
    if (selected === undefined) unread = true;
    else pending.push(selected);
  }
  return unread ? 'unread' : undefined;
}

function addFactoryCandidates(value: CallExpression, pending: Node[]): boolean {
  const answers = receiverFactory(value)?.returns;
  if (answers === undefined) return true;
  let unread = false;
  for (const answer of answers.keys()) {
    const candidates = candidatesOf(answer);
    unread ||= candidates.unresolved;
    pending.push(...candidates.values);
  }
  return unread;
}

function receiverChoice(value: Expression): value is BinaryExpression | ConditionalExpression {
  return (
    isConditionalExpression(value) ||
    (isBinaryExpression(value) && LOGICAL_RECEIVERS.has(value.operatorToken.kind))
  );
}

/** Truthy object choices and quiet primitives keep skipped receiver branches out of the walk. */
function addReceiverChoices(
  value: BinaryExpression | ConditionalExpression,
  callees: Callees | undefined,
  pending: Node[],
): 'other' | undefined {
  if (isConditionalExpression(value)) {
    pending.push(...(framedSourceValues(value) ?? [value.whenTrue, value.whenFalse]));
    return undefined;
  }
  const left = constantOrigin(value.left) ?? unwrapped(value.left);
  const and = value.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken;
  if (
    directConstruction(left, callees) ||
    isObjectLiteralExpression(left) ||
    isArrayLiteralExpression(left) ||
    isClassExpression(left)
  ) {
    pending.push(and ? value.right : value.left);
    return undefined;
  }
  pending.push(...(framedSourceValues(value) ?? [value.left, value.right]));
  return and && framedCondition(value.left) === undefined ? 'other' : undefined;
}

function closedOtherValue(value: Expression): boolean {
  return (
    isObjectLiteralExpression(value) ||
    isArrayLiteralExpression(value) ||
    isClassExpression(value) ||
    framedQuietPrimitive(value)
  );
}

function receiverFactory(call: CallExpression): ReceiverFactory | undefined {
  const cached = FACTORIES.get(call);
  if (cached !== undefined) return cached ?? undefined;
  const invocation = framedCallSource(call, frameDeclarationOf, true);
  const found = invocation === undefined ? undefined : factoryReturns(call, invocation);
  FACTORIES.set(call, found ?? null);
  return found;
}

/** Each returned allocation keeps its originating return expression when parameters are projected. */
function factoryReturns(
  call: CallExpression,
  invocation: NonNullable<ReturnType<typeof framedCallSource>>,
): ReceiverFactory {
  const { fn, given } = invocation;
  const returns = new Map<Expression, Set<Expression>>();
  for (const exit of invocation.returned) {
    const values = framedFactoryArguments(exit, call, fn, { given, resolve: frameDeclarationOf });
    for (const value of values) {
      const paths = returns.get(value) ?? new Set<Expression>();
      returns.set(value, paths.add(exit));
    }
  }
  return { fn, given, returns };
}
