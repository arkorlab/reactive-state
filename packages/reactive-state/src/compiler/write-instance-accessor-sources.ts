import {
  type Expression,
  type GetAccessorDeclaration,
  type Identifier,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isIdentifier,
  isParameterDeclaration,
  isPropertyDeclaration,
  isVariableDeclaration,
  type Node,
  type ParameterDeclaration,
  type PropertyDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer, constantOrigin } from './framed-sources.ts';
import { metadataParameters } from './input-bindings.ts';
import {
  basesOf,
  type Constructible,
  constructorOf,
  type ConstructorLike,
  type InstanceField,
  instanceFields,
  isConstructible,
  superCalls,
} from './instance-fields.ts';
import { useOf } from './uses.ts';
import {
  applicableParameterDefaults,
  constructionInputs,
  type ConstructorInputs,
  writtenInputs,
} from './write-constructor-inputs.ts';
import { assignedTo, type Keys, memberName } from './write-declarations.ts';
import { type Callees, invocationsOf } from './write-handed-formals.ts';
import { getterOwnsThis } from './write-instance-getter-dispatch.ts';
import { type GetterRead, prototypeGetters } from './write-instance-getter-reads.ts';
import { type MemberGiven, membersGiven } from './write-members.ts';
import { observedMethodFields } from './write-observed-method-fields.ts';
import {
  elementSource,
  isInstanceRead,
  isInstanceReceiver,
  type InstanceReceiver,
  type Source,
} from './write-origin-values.ts';
import { deletionMayPrecede, statementSequencePoint } from './write-property-deletions.ts';

interface AccessorRead {
  readonly member: PropertyDeclaration;
  readonly key: string;
  readonly deep: boolean;
  readonly writes: boolean;
}

interface OriginFrame {
  readonly ctor: ConstructorLike;
  readonly inputs: ConstructorInputs;
  readonly defaults: ReadonlySet<Expression>;
  readonly outer: OriginFrame | undefined;
}

interface ConstructionRead {
  readonly made: Constructible;
  readonly actual: Constructible;
  readonly inputs: ConstructorInputs;
  readonly outer?: OriginFrame | undefined;
}

interface AccessorSources {
  readonly sources: Source[];
  unread: boolean;
}

const MAX_VISITS = 32;

/** A lexical auto-accessor reads one allocated backing slot of this construction. */
function instanceAccessorSources(
  member: PropertyDeclaration,
  { site, holder }: InstanceReceiver,
  deep: boolean,
  callees: Callees,
): AccessorSources {
  const found: AccessorSources = { sources: [], unread: false };
  const key = memberName(member.name);
  const invocation = invocationsOf(site, callees)[0];
  if (key === undefined || invocation?.callee === undefined) return { ...found, unread: true };
  const roots = new Set<Constructible>(callees.classesOf(invocation.callee));
  for (const fn of invocation.resolved.functions) if (isConstructible(fn)) roots.add(fn);
  const inputs = constructionInputs(site, invocation);
  const alternate = isCallExpression(site) ? site.arguments[2] : undefined;
  for (const actual of roots) {
    const writes = mayWriteSlot(actual, alternate, member, key);
    const read = { member, key, deep, writes };
    if (!constructionSources({ made: actual, actual, inputs }, read, found)) continue;
    if (writes) aliasSources(holder, read, found);
  }
  found.unread ||= roots.size === 0;
  return found;
}

function mayWriteSlot(
  actual: Constructible,
  alternate: Expression | undefined,
  member: PropertyDeclaration,
  key: string,
): boolean {
  const choices =
    alternate === undefined ? { values: [actual], unresolved: false } : candidatesOf(alternate);
  return choices.unresolved || choices.values.some((each) => canCallSetter(each, key, member));
}

function canCallSetter(node: Node, key: string, member: PropertyDeclaration): boolean {
  if (!isClassDeclaration(node) && !isClassExpression(node)) return true;
  const { autoAccessors, unread } = prototypeGetters(node, key);
  return unread || autoAccessors.includes(member);
}

function readsKey(path: Keys, defined: true | undefined, { key, deep }: AccessorRead): boolean {
  const [first] = path;
  if (first !== undefined && first !== key) return false;
  return path.length <= 1 ? defined !== true : deep;
}

function aliasSources(expression: Expression, read: AccessorRead, found: AccessorSources): void {
  const alias = unwrapped(expression);
  if (!isIdentifier(alias)) return;
  for (const { path, value, defined } of membersGiven(alias)) {
    if (readsKey(path, defined, read)) found.sources.push(elementSource(value, read.deep));
  }
}

/** The class which owns the slot must occur on the constructor chain that ran. */
function constructionSources(
  root: ConstructionRead,
  read: AccessorRead,
  found: AccessorSources,
): boolean {
  const pending = [root];
  const selection: Source[] = [];
  let allocated = false;
  let visits = 0;
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (visits >= MAX_VISITS) {
      found.unread = true;
      break;
    }
    visits += 1;
    const { made, actual } = next;
    const fields = instanceFields(made, actual);
    if (fields === undefined) continue;
    allocated ||= made === read.member.parent;
    const frame = originFrame(next);
    for (const field of fields) {
      if (reachesSlot(field, read, frame))
        selection.push(...projectField(field.value, frame, read));
    }
    pending.push(...baseReads(next, frame));
  }
  if (allocated) found.sources.push(...selection);
  return allocated;
}

function originFrame({ made, inputs, outer }: ConstructionRead): OriginFrame | undefined {
  const ctor = constructorOf(made);
  return ctor === undefined
    ? outer
    : { ctor, inputs, outer, defaults: new Set(applicableParameterDefaults(ctor, () => inputs)) };
}

function baseReads(
  { made, actual, inputs, outer }: ConstructionRead,
  frame: OriginFrame | undefined,
): ConstructionRead[] {
  const bases = basesOf(made)?.constructibles ?? [];
  if (frame === outer) return bases.map((base) => ({ made: base, actual, inputs, outer }));
  if (frame === undefined) return [];
  return superCalls(frame.ctor).flatMap((call) =>
    bases.map((base) => ({ made: base, actual, inputs: writtenInputs(call), outer: frame })),
  );
}

function reachesSlot(
  field: InstanceField,
  read: AccessorRead,
  frame: OriginFrame | undefined,
): boolean {
  if (field.fromDefault !== undefined && frame?.defaults.has(field.fromDefault) !== true)
    return false;
  const parent = field.value.parent;
  if (isPropertyDeclaration(parent) && parent.initializer === field.value)
    return parent === read.member;
  return read.writes && readsKey(field.keys, field.defined, read);
}

interface FieldRead {
  readonly value: Expression;
  readonly frame: OriginFrame | undefined;
}

/** Preserve the selected value's scope when a constructor passes a known actual to a base. */
function projectField(
  value: Expression,
  frame: OriginFrame | undefined,
  { deep }: AccessorRead,
): Source[] {
  const pending: FieldRead[] = [{ value, frame }];
  const seen = new Map<OriginFrame | undefined, Set<Expression>>();
  const sources: Source[] = [];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const prior = seen.get(next.frame) ?? new Set<Expression>();
    if (prior.has(next.value)) continue;
    seen.set(next.frame, prior.add(next.value));
    const projected = projectedValue(next);
    if (projected === undefined) sources.push(elementSource(next.value, deep));
    else pending.push(...projected);
  }
  return sources;
}

function projectedValue({ value, frame }: FieldRead): readonly FieldRead[] | undefined {
  const name = unwrapped(value);
  if (frame === undefined || !isIdentifier(name) || membersGiven(name).length > 0) return undefined;
  const binding = frameDeclarationOf(name);
  if (binding !== undefined && isParameterDeclaration(binding))
    return projectedParameter(name, binding, frame);
  const initial = constantInitializer(name);
  return initial === undefined ? undefined : [{ value: initial, frame }];
}

function projectedParameter(
  name: Identifier,
  parameter: ParameterDeclaration,
  frame: OriginFrame,
): readonly FieldRead[] | undefined {
  if (
    parameter.parent !== frame.ctor ||
    !isIdentifier(parameter.name) ||
    parameter.dotDotDotToken !== undefined
  )
    return undefined;
  const { given, unknownFrom } = frame.inputs;
  const index = metadataParameters(frame.ctor).indexOf(parameter);
  if (
    index === -1 ||
    (unknownFrom !== undefined && index >= unknownFrom) ||
    assignedTo(parameter, name).length > 0
  )
    return undefined;
  const actual = given[index];
  const selected: FieldRead[] = actual === undefined ? [] : [{ value: actual, frame: frame.outer }];
  if (parameter.initializer !== undefined && frame.defaults.has(parameter.initializer))
    selected.push({ value: parameter.initializer, frame });
  return selected;
}

/** A read with possible ordinary data also follows the holder after checking its getter answers. */
export function instanceGetterOrigins(
  lookup: GetterRead | undefined,
  deep: boolean,
  callees: Callees,
  returnsFormal: (getter: GetAccessorDeclaration, receiver: InstanceReceiver) => boolean,
): { readonly reached: 'formal' | 'none'; readonly sources: readonly Source[] } | undefined {
  if (lookup === undefined) return undefined;
  if (
    lookup.unread ||
    lookup.answers.some(({ getter, receiver }) => returnsFormal(getter, receiver))
  )
    return { reached: 'formal', sources: [] };
  if (lookup.superReceiver === undefined)
    return lookup.exclusive ? { reached: 'none', sources: [] } : undefined;
  const sources: Source[] = [];
  for (const member of lookup.autoAccessors) {
    const backing = instanceAccessorSources(member, lookup.superReceiver, deep, callees);
    if (backing.unread) return { reached: 'formal', sources: [] };
    sources.push(...backing.sources);
  }
  return { reached: 'none', sources };
}

interface ObservedWrites {
  readonly all: readonly MemberGiven[];
  readonly byKey: ReadonlyMap<string | undefined, readonly MemberGiven[]>;
}

const WRITES = new WeakMap<InstanceReceiver, ObservedWrites>();

/** Reads of this retain the selected construction, plus writes that can reach this observation. */
export function getterReceiverSources(
  at: Expression,
  deep: boolean,
  receiver: Source['receiver'],
  answer: Node | undefined,
): readonly Source[] | undefined {
  if (!isInstanceReceiver(receiver)) return undefined;
  const member = isInstanceRead(at);
  const holder = member ? constantOrigin(at.expression) : at;
  if (holder === undefined || !getterOwnsThis(holder, answer)) return undefined;
  const sources: Source[] = [{ node: receiver.site, deep: member || deep }];
  if (!member && !deep) return sources;
  const key = member ? frameMemberName(at) : undefined;
  const { observation } = receiver;
  sources.push(...observedMethodFields(receiver.holder, observation, deep, key));
  const { all, byKey } = observedWrites(receiver);
  const writes =
    key === undefined ? all : [...(byKey.get(key) ?? []), ...(byKey.get(undefined) ?? [])];
  for (const write of writes) {
    if (!deep && write.path.length > 1) continue;
    if (deep || write.rest !== true)
      sources.push(elementSource(write.value, deep || write.keys.length > 0));
  }
  return sources;
}

function observedWrites(receiver: InstanceReceiver): ObservedWrites {
  const known = WRITES.get(receiver);
  if (known !== undefined) return known;
  const { site, observation } = receiver;
  const at = statementSequencePoint(observation);
  const alias = unwrapped(receiver.holder);
  const writes = new Set(isIdentifier(alias) ? membersGiven(alias) : []);
  const { parent } = useOf(site);
  if (isVariableDeclaration(parent) && isIdentifier(parent.name))
    for (const given of membersGiven(parent.name)) writes.add(given);
  const all: MemberGiven[] = [];
  const byKey = new Map<string | undefined, MemberGiven[]>();
  for (const write of writes) {
    const position = statementSequencePoint(write.definedAt ?? write.copiedAt ?? write.value);
    if (!deletionMayPrecede(position ?? null, at, site)) continue;
    all.push(write);
    const key = write.path[0];
    const entries = byKey.get(key) ?? [];
    entries.push(write);
    byKey.set(key, entries);
  }
  const found = { all, byKey };
  WRITES.set(receiver, found);
  return found;
}
