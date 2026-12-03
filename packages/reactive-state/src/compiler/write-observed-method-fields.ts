import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type Identifier,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isDeleteExpression,
  isForOfStatement,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { candidatesOf } from './class-candidates.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedMemberNames } from './framed-keys.ts';
import { framedWrittenTargets } from './framed-written-targets.ts';
import { instanceMethods } from './held-class-methods.ts';
import {
  basesOf,
  type Constructible,
  type FieldContext,
  type InstanceField,
  instanceFields,
  invokedMethodFields,
  visitFieldOperation,
} from './instance-fields.ts';
import { isTypeOnly } from './scope.ts';
import { useOf } from './uses.ts';
import { type BorrowedMethod, borrowedMethodReader } from './write-borrowed-methods.ts';
import type { ConstructorInputs } from './write-constructor-inputs.ts';
import { propertyEffectReceivers } from './write-instance-data-definitions.ts';
import { instanceHelperSites } from './write-instance-helpers.ts';
import { receiverPath } from './write-instance-receiver-paths.ts';
import {
  definitelyObservedAllocation,
  type ObservedAllocation,
  observedAllocations,
  sameWrappedReceiver,
} from './write-instance-receivers.ts';
import { ownHelperRoots } from './write-instance-walk.ts';
import { observationPrecedesWrite } from './write-observation-order.ts';
import { observedCallSites } from './write-observed-call-sites.ts';
import {
  elementSource,
  isInstanceRead,
  type InstanceReceiver,
  type Source,
} from './write-origin-values.ts';
import {
  deletionMayPrecede,
  type DeletionOrder,
  statementSequencePoint,
} from './write-property-deletions.ts';
import { reflectedSetReceiver } from './write-reflect-members.ts';

interface ReceiverCall {
  readonly call: CallExpression;
  readonly methods: readonly Node[];
  readonly inputs?: ConstructorInputs;
}

interface SelectedMethod {
  readonly allocation: ObservedAllocation;
  readonly member: Expression;
  readonly methods: readonly Node[];
}

interface ObservedField {
  readonly field: InstanceField;
  readonly sites: readonly ObservedSite[];
}

interface ObservedSite {
  readonly site: Node;
  readonly order: DeletionOrder;
  readonly target?: Node;
}

interface ReceiverOperations {
  readonly calls: ReadonlyMap<ObservedAllocation, readonly ReceiverCall[]>;
  readonly properties: ReadonlyMap<ObservedAllocation, ReadonlySet<Node>>;
}

const OPERATIONS = new WeakMap<SourceFile, ReceiverOperations>();
const EFFECTS = new WeakMap<ObservedAllocation, readonly ObservedField[]>();
const METHODS = new WeakMap<NewExpression, ReadonlyMap<string, readonly Node[]>>();
const NO_METHODS: ReadonlyMap<string, readonly Node[]> = new Map();
const UNKNOWN_METHODS = new WeakMap<ReadonlyMap<string, readonly Node[]>, readonly Node[]>();
const borrowedInvocation = borrowedMethodReader(sourceMethods);

/** Source-method writes on this allocation which may precede the selected observation. */
export function observedMethodFields(
  holder: Expression | InstanceReceiver,
  read: Expression,
  deep: boolean,
  key?: string,
): readonly Source[] {
  const allocations =
    'kind' in holder
      ? observedAllocations(holder)
      : observedAllocations(holder.holder).filter((allocation) => allocation.site === holder.site);
  if (allocations.length === 0) return [];
  const at = statementSequencePoint(read);
  return allocations.flatMap((allocation) => {
    const sources: Source[] = [];
    for (const { sites, field } of methodFields(allocation)) {
      const [first] = field.keys;
      if (key !== undefined && first !== undefined && first !== key) continue;
      if (!deep && field.keys.length > 1) continue;
      if (
        sites.every(({ site, order, target }) => {
          const canPrecede = deletionMayPrecede(order, at, allocation.result);
          return !canPrecede || observationPrecedesWrite(read, site, allocation.result, target);
        })
      )
        continue;
      sources.push({
        ...elementSource(field.value, deep),
        ...(field.setter !== undefined && { setter: field.setter }),
      });
    }
    return sources;
  });
}

/** A fallback that reads a member's holder uses the selected writes from the original access. */
export function observedWholeMethodFields(name: Identifier): readonly Source[] {
  const { at, parent } = useOf(name);
  if (isInstanceRead(parent) && parent.expression === at) return [];
  if (isVariableDeclaration(parent) && Object.is(parent.initializer, at)) return [];
  return observedMethodFields(name, name, true);
}

/** Index source invocations and own property operations once per source. */
function operationsByReceiver(source: SourceFile): ReceiverOperations {
  const known = OPERATIONS.get(source);
  if (known !== undefined) return known;
  const calls = new Map<ObservedAllocation, ReceiverCall[]>();
  const properties = new Map<ObservedAllocation, Set<Node>>();
  const browserOnly = browserOnlyIn(source);
  const pending: Node[] = [source];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (browserOnly(each) || isTypeOnly(each)) continue;
    if (isCallExpression(each)) recordCall(each, calls);
    recordPropertyOperation(each, properties);
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  const operations = { calls, properties };
  OPERATIONS.set(source, operations);
  return operations;
}

function recordPropertyOperation(node: Node, properties: Map<ObservedAllocation, Set<Node>>): void {
  let receivers: readonly Expression[];
  if (isBinaryExpression(node) || isForOfStatement(node)) {
    receivers = framedWrittenTargets(node)
      .filter(isInstanceRead)
      .map((target) => target.expression);
  } else if (isCallExpression(node) || isDeleteExpression(node)) {
    const reflected = isCallExpression(node) ? reflectedSetReceiver(node) : undefined;
    receivers = reflected === undefined ? propertyEffectReceivers(node) : [reflected];
  } else {
    return;
  }
  if (receivers.length === 0 || !framedPossibleBranch(node)) return;
  for (const receiver of receivers) {
    for (const allocation of observedAllocations(receiver)) {
      const operations = properties.get(allocation) ?? new Set<Node>();
      properties.set(allocation, operations.add(node));
    }
  }
}

function recordCall(call: CallExpression, calls: Map<ObservedAllocation, ReceiverCall[]>): void {
  if (!framedPossibleBranch(call)) return;
  const target = unwrapped(call.expression);
  const direct = sourceMethods(target);
  if (direct.length > 0) {
    for (const { allocation, methods } of direct)
      recordReceiverCall(calls, allocation, { call, methods });
    return;
  }
  const wrapped = borrowedInvocation(call, target);
  if (wrapped !== undefined) recordBorrowedCall(call, wrapped, calls);
}

function sourceMethods(target: Expression | undefined): readonly SelectedMethod[] {
  if (
    !isInstanceRead(target) ||
    (isPropertyAccessExpression(target) && isPrivateIdentifier(target.name))
  )
    return [];
  const keys = framedMemberNames(target);
  const selected: SelectedMethod[] = [];
  for (const allocation of observedAllocations(target.expression)) {
    const table =
      METHODS.get(allocation.site) ?? instanceMethods(allocation.site, 'public') ?? NO_METHODS;
    METHODS.set(allocation.site, table);
    const methods = selectedPublicMethods(table, keys);
    if (methods.length > 0) selected.push({ allocation, member: target, methods });
  }
  return selected;
}

/** An unread property key can reach any surviving public callable of this allocation. */
function selectedPublicMethods(
  table: ReadonlyMap<string, readonly Node[]>,
  keys: readonly string[] | undefined,
): readonly Node[] {
  if (keys !== undefined) return keys.flatMap((key) => table.get(key) ?? []);
  const known = UNKNOWN_METHODS.get(table);
  if (known !== undefined) return known;
  const methods = [...table.values()].flat();
  UNKNOWN_METHODS.set(table, methods);
  return methods;
}

function recordReceiverCall(
  calls: Map<ObservedAllocation, ReceiverCall[]>,
  allocation: ObservedAllocation,
  entry: ReceiverCall,
): void {
  if (entry.methods.length === 0) return;
  const selected = calls.get(allocation) ?? [];
  selected.push(entry);
  calls.set(allocation, selected);
}

/** The source supplies the function and only the wrapper supplies a dynamic receiver. */
function recordBorrowedCall(
  call: CallExpression,
  { selected, receiver, inputs }: BorrowedMethod<SelectedMethod>,
  calls: Map<ObservedAllocation, ReceiverCall[]>,
): void {
  const dynamic = new Set<Node>();
  for (const { allocation, member, methods } of selected) {
    if (sameWrappedReceiver(member, receiver)) {
      recordReceiverCall(calls, allocation, { call, methods, inputs });
      continue;
    }
    const arrows: Node[] = [];
    for (const method of methods) {
      if (isArrowFunction(method)) arrows.push(method);
      else dynamic.add(method);
    }
    recordReceiverCall(calls, allocation, { call, methods: arrows, inputs });
  }
  const methods = [...dynamic];
  for (const actual of observedAllocations(receiver))
    recordReceiverCall(calls, actual, { call, methods, inputs });
}

function methodFields(allocation: ObservedAllocation): readonly ObservedField[] {
  const known = EFFECTS.get(allocation);
  if (known !== undefined) return known;
  const { calls, properties } = operationsByReceiver(allocation.site.getSourceFile());
  const invoked = calls.get(allocation) ?? [];
  const writes = properties.get(allocation);
  const receiver =
    writes === undefined && invoked.length === 0 ? undefined : methodReceiver(allocation.site);
  const dataKeys = receiver === undefined ? undefined : observedOwnData(receiver);
  const found: ObservedField[] = [];
  for (const { call, methods, inputs } of invoked) {
    const sites = observationSites(call, allocation);
    if (sites.length === 0) continue;
    const fields = selectedMethodFields(call, methods, { receiver, dataKeys, inputs });
    for (const field of fields) found.push({ sites, field });
  }
  if (writes !== undefined && receiver !== undefined)
    observedSetterFields(allocation, writes, { receiver, dataKeys }, found);
  EFFECTS.set(allocation, found);
  return found;
}

function observationSites(
  operation: Node,
  allocation: ObservedAllocation,
): readonly ObservedSite[] {
  return observedCallSites(operation, allocation.result).map((site) => {
    const order = statementSequencePoint(site) ?? null;
    return { site, order };
  });
}

/** Own descriptor effects establish which setter can run on each observed assignment. */
function observedSetterFields(
  allocation: ObservedAllocation,
  operations: ReadonlySet<Node>,
  {
    receiver,
    dataKeys,
  }: {
    readonly receiver: ClassLikeDeclaration;
    readonly dataKeys: ReadonlySet<string | undefined> | undefined;
  },
  found: ObservedField[],
): void {
  const observed = (value: Expression): boolean => observedAllocations(value).includes(allocation);
  const definite = (value: Expression): boolean => definitelyObservedAllocation(value, allocation);
  const following = instanceHelperSites(
    receiver,
    (value, frame) =>
      frame === undefined ? observed(value) : receiverPath(value, frame, observed)?.length === 0,
    undefined,
    {
      receiver,
      ...(dataKeys !== undefined && { dataKeys }),
      definiteReceiver: (value, frame) =>
        frame === undefined ? definite(value) : receiverPath(value, frame, definite)?.length === 0,
    },
  );
  const ordered = [...operations].toSorted((left, right) => left.end - right.end);
  for (const operation of ordered) {
    const sites = observationSites(operation, allocation);
    const [first] = sites;
    if (first === undefined) continue;
    const direct = sites.length === 1 && first.site === operation ? first : undefined;
    const context: FieldContext = { fields: [], owner: undefined, following, observed };
    const helpers = visitFieldOperation(operation, undefined, context);
    for (const helper of helpers) {
      context.fields.length = 0;
      ownHelperRoots(
        [helper],
        (node, frame) =>
          framedPossibleBranch(node) ? visitFieldOperation(node, frame, context) : undefined,
        true,
      );
      const reached = direct === undefined ? sites : [{ ...direct, target: helper.site }];
      for (const field of context.fields) found.push({ sites: reached, field });
    }
  }
}

function selectedMethodFields(
  call: CallExpression,
  selected: readonly Node[],
  options: Parameters<typeof invokedMethodFields>[3],
): readonly InstanceField[] {
  const seen = new Set<Node>();
  return selected.flatMap((method) => invokedMethodFields(method, call, seen, options));
}

function methodReceiver(allocation: NewExpression): ClassLikeDeclaration | undefined {
  const { values, unresolved } = candidatesOf(allocation.expression);
  const [actual] = values;
  if (actual === undefined || unresolved || values.length !== 1) return undefined;
  return isClassDeclaration(actual) || isClassExpression(actual) ? actual : undefined;
}

const OBSERVED_OWN_DATA = new WeakMap<ClassLikeDeclaration, ReadonlySet<string | undefined>>();

/** Native definitions installed during construction can shadow a setter at a later method call. */
function observedOwnData(receiver: ClassLikeDeclaration): ReadonlySet<string | undefined> {
  const known = OBSERVED_OWN_DATA.get(receiver);
  if (known !== undefined) return known;
  const keys = new Set<string | undefined>();
  const seen = new Set<Constructible>();
  const pending: Constructible[] = [receiver];
  for (let owner = pending.pop(); owner !== undefined; owner = pending.pop()) {
    if (seen.has(owner)) continue;
    seen.add(owner);
    const fields = instanceFields(owner, receiver) ?? [];
    for (const field of fields)
      if (field.keys.length === 1 && field.defined === true) keys.add(field.keys[0]);
    pending.push(...(basesOf(owner)?.constructibles ?? []));
  }
  OBSERVED_OWN_DATA.set(receiver, keys);
  return keys;
}
