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
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedFactoryArguments } from './framed-factory-arguments.ts';
import { framedMemberNames } from './framed-keys.ts';
import { framedWrittenTargets } from './framed-written-targets.ts';
import { instanceMethods, keyOf } from './held-class-methods.ts';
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
import {
  excludesReturnedWrite,
  reachesReturnedAllocation,
  returnObservedAt,
} from './write-factory-field-sites.ts';
import {
  alreadyProjected,
  factoryFieldFrame,
  type FactoryFieldPath,
} from './write-factory-field-values.ts';
import { propertyEffectReceivers } from './write-instance-data-definitions.ts';
import { isGeneratorHelper } from './write-instance-helper-inputs.ts';
import { instanceHelperSites } from './write-instance-helpers.ts';
import { receiverPath } from './write-instance-receiver-paths.ts';
import {
  definitelyObservedAllocation,
  type FactoryResult,
  type ObservedAllocation,
  observedAllocations,
  returnedAllocations,
  sameWrappedReceiver,
} from './write-instance-receivers.ts';
import { ownHelperRoots } from './write-instance-walk.ts';
import { observationPrecedesWrite } from './write-observation-order.ts';
import {
  consumersOf,
  delegatedCallSites,
  freshDelegation,
  type GeneratorConsumption,
} from './write-observed-call-sites.ts';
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
  readonly path?: FactoryFieldPath | undefined;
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
const DIRECT = new WeakMap<ObservedAllocation, readonly ObservedField[]>();
const EFFECTS = new WeakMap<ObservedAllocation, readonly ObservedField[]>();
type MethodTable = ReadonlyMap<string, readonly Node[]>;
const PRIVATE_ACCESS = new WeakMap<NewExpression, MethodTable>();
const PUBLIC_ACCESS = new WeakMap<NewExpression, MethodTable>();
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
  const returned = returnObservedAt(read);
  return allocations.flatMap((allocation) => {
    const sources: Source[] = [];
    for (const { sites, field, path } of methodFields(allocation)) {
      const [first] = field.keys;
      if (key !== undefined && first !== undefined && first !== key) continue;
      if (!deep && field.keys.length > 1) continue;
      if (
        sites.every(({ site, order, target }) => {
          const canPrecede = deletionMayPrecede(order, at, allocation.result);
          return (
            !canPrecede ||
            excludesReturnedWrite(site, returned) ||
            observationPrecedesWrite(read, site, allocation.result, target)
          );
        })
      )
        continue;
      const frame = factoryFieldFrame(path);
      sources.push({
        ...elementSource(field.value, deep),
        ...(frame !== undefined && { collectionFrame: frame }),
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
  if (!isInstanceRead(target)) return [];
  const name =
    isPropertyAccessExpression(target) && isPrivateIdentifier(target.name)
      ? target.name
      : undefined;
  const privateKey = name === undefined ? undefined : keyOf(name);
  if (name !== undefined && privateKey === undefined) return [];
  const keys = privateKey === undefined ? framedMemberNames(target) : [privateKey];
  const cache = privateKey === undefined ? PUBLIC_ACCESS : PRIVATE_ACCESS;
  const selected: SelectedMethod[] = [];
  for (const allocation of observedAllocations(target.expression)) {
    const table =
      cache.get(allocation.site) ??
      instanceMethods(allocation.site, privateKey === undefined ? 'public' : undefined) ??
      NO_METHODS;
    cache.set(allocation.site, table);
    const methods = selectedMethods(table, keys);
    if (methods.length > 0) selected.push({ allocation, member: target, methods });
  }
  return selected;
}

/** An unread property key can reach any surviving public callable of this allocation. */
function selectedMethods(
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

interface FieldProjection {
  readonly exits: ReadonlySet<Expression>;
  readonly result: ObservedAllocation;
  readonly factory: FactoryResult;
}

interface FactoryField {
  readonly from: ObservedAllocation;
  readonly original: ObservedField;
  readonly current: ObservedField;
}

function factoryTargets(
  root: ObservedAllocation,
): ReadonlyMap<ObservedAllocation, readonly FieldProjection[]> {
  const targets = new Map<ObservedAllocation, FieldProjection[]>([[root, []]]);
  const pending = [root];
  for (let result = pending.pop(); result !== undefined; result = pending.pop()) {
    const factory = returnedAllocations(result);
    if (factory === undefined) continue;
    for (const [source, exits] of factory.sources) {
      if (!targets.has(source)) pending.push(source);
      const uses = targets.get(source) ?? [];
      uses.push({ result, factory, exits });
      targets.set(source, uses);
    }
  }
  return targets;
}

type ValueFrames = Map<Expression, Set<FactoryFieldPath | undefined>>;
type FieldVisits = Map<ObservedAllocation, Map<ObservedField, ValueFrames>>;

/** Project reachable field values in the argument frame of the exact returning invocation. */
function projectedFields(
  { result, factory, exits }: FieldProjection,
  { original, current }: FactoryField,
  visited: FieldVisits,
): readonly ObservedField[] {
  if (
    alreadyProjected(current.path, factory) ||
    current.sites.every(({ site }) => !reachesReturnedAllocation(site, factory.fn, exits))
  )
    return [];
  const values = framedFactoryArguments(current.field.value, factory.call, factory.fn, {
    given: factory.given,
    resolve: frameDeclarationOf,
  });
  const fields = visited.get(result) ?? new Map<ObservedField, ValueFrames>();
  const seen = fields.get(original) ?? new Map<Expression, Set<FactoryFieldPath | undefined>>();
  visited.set(result, fields.set(original, seen));
  return values.flatMap((value) => {
    const paths = seen.get(value) ?? new Set<FactoryFieldPath | undefined>();
    if (paths.has(current.path)) return [];
    seen.set(value, paths.add(current.path));
    const scoped =
      current.path !== undefined || (factory.fn.pos <= value.pos && value.end <= factory.fn.end);
    return [
      {
        field: { ...current.field, value },
        sites: observationSites(factory.call, result),
        ...(scoped && { path: { factory, inner: current.path } }),
      },
    ];
  });
}

/** Carry only a factory's own observed effects to that particular call's result. */
function methodFields(allocation: ObservedAllocation): readonly ObservedField[] {
  const cached = EFFECTS.get(allocation);
  if (cached !== undefined) return cached;
  const found = [...directMethodFields(allocation)];
  const targets = factoryTargets(allocation);
  const pending: FactoryField[] = [];
  for (const source of targets.keys()) {
    const direct = directMethodFields(source);
    for (const item of direct) pending.push({ from: source, original: item, current: item });
  }
  const visited: FieldVisits = new Map();
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const uses = targets.get(each.from) ?? [];
    for (const target of uses) {
      const projected = projectedFields(target, each, visited);
      if (allocation === target.result) found.push(...projected);
      for (const current of projected)
        pending.push({ from: target.result, original: each.original, current });
    }
  }
  EFFECTS.set(allocation, found);
  return found;
}

function directMethodFields(allocation: ObservedAllocation): readonly ObservedField[] {
  const known = DIRECT.get(allocation);
  if (known !== undefined) return known;
  const { calls, properties } = operationsByReceiver(allocation.site.getSourceFile());
  const invoked = calls.get(allocation) ?? [];
  const writes = properties.get(allocation);
  const receiver =
    writes === undefined && invoked.length === 0 ? undefined : methodReceiver(allocation.site);
  const dataKeys = receiver === undefined ? undefined : observedOwnData(receiver);
  const found = invoked.flatMap((entry) =>
    observedInvocationFields(allocation, entry, { receiver, dataKeys }),
  );
  if (writes !== undefined && receiver !== undefined)
    observedSetterFields(allocation, writes, { receiver, dataKeys }, found);
  DIRECT.set(allocation, found);
  return found;
}

function observedInvocationFields(
  allocation: ObservedAllocation,
  { call, methods, inputs }: ReceiverCall,
  options: Pick<NonNullable<Parameters<typeof invokedMethodFields>[3]>, 'receiver' | 'dataKeys'>,
): readonly ObservedField[] {
  const found: ObservedField[] = [];
  function observe(
    site: Node,
    resume?: GeneratorConsumption,
    segment?: GeneratorConsumption['phase'],
  ): void {
    const sites = observationSites(site, allocation, segment, resume?.settled);
    if (sites.length === 0) return;
    const fields = selectedMethodFields(call, methods, { ...options, inputs, resume });
    for (const field of fields) found.push({ sites, field });
  }
  observe(call);
  if (methods.every((method) => !isGeneratorHelper(method))) return found;
  for (const use of consumersOf(call)) {
    if (use.phase === 'resumed' && freshDelegation(use.site, call)) {
      observe(use.site, { ...use, phase: 'first' }, 'first');
      observe(use.site, use, 'resumed');
    } else observe(use.site, use);
  }
  return found;
}

function observationSites(
  operation: Node,
  allocation: ObservedAllocation,
  segment?: GeneratorConsumption['phase'],
  settled = false,
): readonly ObservedSite[] {
  return delegatedCallSites(operation, allocation.result, segment, settled).map((site) => {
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
