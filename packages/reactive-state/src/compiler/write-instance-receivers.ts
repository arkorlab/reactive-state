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

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { framedQuietPrimitive } from './framed-native-evaluation.ts';
import { constantOrigin, framedCondition, framedSourceValues } from './framed-sources.ts';
import { framedCallSource, framedReturnArguments } from './framed-values.ts';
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
  readonly fn: Node;
  readonly returns: readonly Expression[];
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

interface FactoryFrame {
  readonly call: CallExpression;
  readonly fn: Node;
  readonly outer: FactoryFrame | undefined;
}

interface FactoryWork {
  readonly source: Expression;
  readonly frame: FactoryFrame | undefined;
}

const ALLOCATIONS = new WeakMap<Expression, AllocationChoices>();
const DIRECT = new WeakMap<NewExpression, ObservedAllocation>();
const MADE_AT = new WeakMap<ObservedAllocation, WeakMap<CallExpression, ObservedAllocation>>();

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
): ConstructionReceivers {
  if (directConstruction(holder, callees)) return { sites: [holder], unread: false, other: false };
  if (!isCallExpression(holder) && !isIdentifier(holder) && !receiverChoice(holder))
    return { sites: [], unread: false, other: true };
  const sites = new Set<InstanceConstruction>();
  const seen = new Set<Node>();
  const pending: Node[] = [holder];
  let unread = false;
  let other = false;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (seen.has(node)) continue;
    seen.add(node);
    const remaining = visitReceiver(node, callees, sites, pending);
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

function allocationChoices(holder: Expression): AllocationChoices {
  const known = ALLOCATIONS.get(holder);
  if (known !== undefined) return known;
  const allocations = new Set<ObservedAllocation>();
  const pending: FactoryWork[] = [{ source: holder, frame: undefined }];
  let other = false;
  for (let work = pending.pop(); work !== undefined; work = pending.pop()) {
    const source = constantOrigin(work.source) ?? unwrapped(work.source);
    const choices = constructionReceivers(source);
    other ||= choices.other;
    for (const site of choices.sites) {
      if (isNewExpression(site)) allocations.add(allocationAt(site, work.frame));
      else if (!enterFactory(site, work.frame, pending)) other = true;
    }
  }
  const result = { allocations: [...allocations], other };
  ALLOCATIONS.set(holder, result);
  return result;
}

/** Return values keep their original receiver when a factory forwards an argument or captured object. */
function enterFactory(
  call: CallExpression,
  outer: FactoryFrame | undefined,
  pending: FactoryWork[],
): boolean {
  const factory = receiverFactory(call);
  if (factory === undefined || factory.returns.length === 0) return false;
  const { fn, returns } = factory;
  for (let current = outer; current !== undefined; current = current.outer)
    if (current.fn === fn) return false;
  const frame = { call, fn, outer };
  for (const source of returns) pending.push({ source, frame });
  return true;
}

function allocationAt(site: NewExpression, frame: FactoryFrame | undefined): ObservedAllocation {
  let allocation = DIRECT.get(site) ?? { site, result: site };
  DIRECT.set(site, allocation);
  for (let current = frame; current !== undefined; current = current.outer) {
    const { result } = allocation;
    if (result.pos < current.fn.pos || result.end > current.fn.end) continue;
    const uses = MADE_AT.get(allocation) ?? new WeakMap<CallExpression, ObservedAllocation>();
    MADE_AT.set(allocation, uses);
    allocation = uses.get(current.call) ?? { site, result: current.call };
    uses.set(current.call, allocation);
  }
  return allocation;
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
  sites: Set<InstanceConstruction>,
  pending: Node[],
): 'unread' | 'other' | undefined {
  if (!isExpression(node)) return isClassDeclaration(node) ? 'other' : 'unread';
  const value = constantOrigin(node) ?? unwrapped(node);
  if (directConstruction(value, callees)) {
    sites.add(value);
    return undefined;
  }
  if (receiverChoice(value)) return addReceiverChoices(value, callees, pending);
  if (isIdentifier(value)) return addBindingReceivers(value, pending);
  if (isCallExpression(value)) {
    if (callees !== undefined) return addFactoryCandidates(value, pending) ? 'unread' : undefined;
    sites.add(value);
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
  for (const answer of answers) {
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
  const invocation = framedCallSource(call, frameDeclarationOf);
  const found =
    invocation === undefined
      ? undefined
      : {
          fn: invocation.fn,
          returns: [...new Set(framedReturnArguments(call, invocation, frameDeclarationOf))],
        };
  FACTORIES.set(call, found ?? null);
  return found;
}
