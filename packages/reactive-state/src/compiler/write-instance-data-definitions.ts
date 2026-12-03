import {
  type Expression,
  isBlock,
  isCallExpression,
  isConditionalExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isIfStatement,
  isObjectLiteralExpression,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSourceFile,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { globalPathOf } from './code-globals.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import { framedMemberNames } from './framed-keys.ts';
import { repeatedFrameRead } from './framed-writes.ts';
import { outermost } from './framed-written-targets.ts';
import { isTypeOnly } from './scope.ts';
import type { InstanceHelper } from './write-instance-helper-inputs.ts';
import {
  definitelyObservedAllocation,
  type ObservedAllocation,
  observedAllocations,
} from './write-instance-receivers.ts';
import { memberName } from './write-member-names.ts';
import { definesOwnData, nativeMemberDefinitions } from './write-members.ts';
import { observationPrecedesWrite } from './write-observation-order.ts';
import { observedCallSites } from './write-observed-call-sites.ts';
import {
  deletionMayPrecede,
  directPropertyDeletions,
  statementSequencePoint,
} from './write-property-deletions.ts';
import type { ReflectedSetterSite } from './write-reflect-members.ts';

export interface OwnData {
  readonly absent: boolean;
  readonly writable: boolean;
}

export type PriorData = (key: string, declared: () => OwnData) => OwnData;

export const OWN_DATA = {
  absent: { absent: true, writable: false },
  possible: { absent: true, writable: true },
  data: { absent: false, writable: true },
  readonly: { absent: false, writable: false },
} as const satisfies Readonly<Record<string, OwnData>>;
type Effect = 'remove' | 'possible-removal' | 'change' | 'data' | 'readonly' | 'preserve';
type Frame = InstanceHelper | undefined;
type Assignment = Expression | ReflectedSetterSite;
type OwnReceiver = (receiver: Expression, frame: Frame) => boolean;
type Key = string | undefined;

interface SiteOrder {
  readonly site: Node;
  readonly frame: Frame;
  readonly order: number;
}

interface OwnEffect extends SiteOrder {
  readonly key: Key;
  readonly effect: Effect;
  readonly receiverDefinite: boolean;
}

interface InstanceDataDefinitions {
  observe(node: Node, frame: Frame): void;
  write(target: Assignment, frame: Frame): void;
  before(site: Expression, frame: Frame, key: string, declaredData: () => OwnData): OwnData;
}

interface PropertyEffect {
  readonly receiver: Expression;
  readonly key: string | undefined;
  readonly effect: Effect;
}

/** Record own-property changes in the order the construction walk observes them. */
export function instanceDataDefinitions(
  ownReceiver: OwnReceiver,
  options?: { readonly dataKeys?: ReadonlySet<Key>; readonly definiteReceiver?: OwnReceiver },
): InstanceDataDefinitions {
  const effects = new Map<Key, OwnEffect[]>();
  const assignments = new Map<Key, SiteOrder[]>();
  const registered = new Map<Frame, Set<Expression>>();
  let order = 0;
  function record(change: Omit<OwnEffect, 'order'>): void {
    const values = effects.get(change.key) ?? [];
    values.push({ ...change, order });
    effects.set(change.key, values);
    order += 1;
  }
  return {
    observe(node, frame) {
      const observed = propertyEffects(node);
      for (const { receiver, key, effect } of observed) {
        if (!ownReceiver(receiver, frame)) continue;
        const receiverDefinite = options?.definiteReceiver?.(receiver, frame) ?? true;
        record({ key, site: node, frame, effect, receiverDefinite });
      }
    },
    write(target, frame) {
      const keys = writableKeys(target, ownReceiver, frame);
      if (keys.length === 0) return;
      const site = 'kind' in target ? target : target.operation;
      const earlier = registered.get(frame) ?? new Set<Expression>();
      if (earlier.has(site)) return;
      registered.set(frame, earlier.add(site));
      const entry = { site, frame, order };
      for (const key of keys) {
        const values = assignments.get(key) ?? [];
        values.push(entry);
        assignments.set(key, values);
      }
      order += 1;
    },
    before(site, frame, key, declaredData) {
      const named = effects.get(key);
      const unknown = effects.get(undefined);
      const initialDataKeys = options?.dataKeys;
      const initial: OwnData =
        initialDataKeys?.has(key) === true || initialDataKeys?.has(undefined) === true
          ? OWN_DATA.possible
          : OWN_DATA.absent;
      if (named === undefined && unknown === undefined) return initial;
      const installed = declaredData();
      const preserve = named?.findLast(({ effect }) => effect === 'preserve');
      const changes = [
        ...(named ?? []),
        ...(unknown ?? []),
        ...assignmentsBefore(assignments.get(key), preserve),
        ...assignmentsBefore(assignments.get(undefined), preserve),
      ].toSorted((a, b) => a.order - b.order);
      return ownState(installed === OWN_DATA.absent ? initial : installed, changes, site, {
        frame,
        key,
      });
    },
  };
}

/** Only public assignments to the whole receiver can create one of its own properties. */
function writableKeys(target: Assignment, ownReceiver: OwnReceiver, frame: Frame): readonly Key[] {
  if (!('kind' in target)) return [target.key];
  if (isPropertyAccessExpression(target) && isPrivateIdentifier(target.name)) return [];
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return [];
  return ownReceiver(target.expression, frame) ? (framedMemberNames(target) ?? [undefined]) : [];
}

/** Assignments only affect definitions that have already run and omitted writable. */
function assignmentsBefore(
  values: readonly SiteOrder[] | undefined,
  preserve: OwnEffect | undefined,
): readonly SiteOrder[] {
  if (values === undefined || preserve === undefined) return [];
  const end = values.findIndex(({ order }) => order > preserve.order);
  return end === -1 ? values : values.slice(0, end);
}

function ownState(
  initial: OwnData,
  changes: readonly (OwnEffect | SiteOrder)[],
  site: Expression,
  { frame, key }: { readonly frame: Frame; readonly key: string },
): OwnData {
  const points = executionPoints(site, frame);
  let state = initial;
  let withAssignments = initial;
  for (const change of changes) {
    const { written, read } = commonExecution(change, points);
    if (otherBranch(written, read)) continue;
    if (!('effect' in change)) {
      if (withAssignments.absent) withAssignments = OWN_DATA.possible;
      continue;
    }
    const { effect } = change;
    const definite =
      change.receiverDefinite &&
      change.key === key &&
      written === change.site &&
      inEarlierStatement(written, read);
    withAssignments = afterEffect(withAssignments, effect, definite);
    state = effect === 'preserve' ? withAssignments : afterEffect(state, effect, definite);
  }
  return state;
}

type EffectIndex = ReadonlyMap<ObservedAllocation, ReadonlyMap<Key, readonly OwnEffect[]>>;
const LOOKUP_EFFECTS = new WeakMap<SourceFile, EffectIndex>();

/** The first object of Reflect.set may have its own shadow even with a separate receiver. */
export function reflectedLookupData(
  allocation: ObservedAllocation,
  site: Expression,
  key: string,
  declared: () => OwnData,
): OwnData {
  const indexed = lookupEffects(allocation.site.getSourceFile()).get(allocation);
  if (indexed === undefined) return OWN_DATA.absent;
  const at = statementSequencePoint(site);
  const owner = executionOwner(site);
  const local: OwnEffect[] = [];
  const other: OwnEffect[] = [];
  const candidates = [...(indexed.get(key) ?? []), ...(indexed.get(undefined) ?? [])];
  for (const entry of candidates) {
    const possible = observedCallSites(entry.site, allocation.result).some((reached) => {
      return (
        deletionMayPrecede(statementSequencePoint(reached) ?? null, at, allocation.result) &&
        !observationPrecedesWrite(site, reached, allocation.result)
      );
    });
    if (!possible) continue;
    if (executionOwner(entry.site) === owner) local.push(entry);
    else other.push(entry);
  }
  if (local.length === 0 && other.length === 0) return OWN_DATA.absent;
  // Changes across different executions keep their alternatives even after a definite local one.
  const changes = [...local.toSorted((a, b) => a.order - b.order), ...other];
  return ownState(declared(), changes, site, { frame: undefined, key });
}

/** Index only source-written property effects, once per file and by allocation and key. */
function lookupEffects(source: SourceFile): EffectIndex {
  const known = LOOKUP_EFFECTS.get(source);
  if (known !== undefined) return known;
  const effects = new Map<ObservedAllocation, Map<Key, OwnEffect[]>>();
  const browserOnly = browserOnlyIn(source);
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (browserOnly(node) || isTypeOnly(node)) continue;
    const changes = propertyEffects(node);
    if (changes.length > 0 && framedPossibleBranch(node))
      recordLookupEffects(node, changes, effects);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  LOOKUP_EFFECTS.set(source, effects);
  return effects;
}

function recordLookupEffects(
  site: Node,
  changes: readonly PropertyEffect[],
  effects: Map<ObservedAllocation, Map<Key, OwnEffect[]>>,
): void {
  for (const { receiver, key, effect } of changes) {
    for (const allocation of observedAllocations(receiver)) {
      const keys = effects.get(allocation) ?? new Map<Key, OwnEffect[]>();
      const indexed = keys.get(key) ?? [];
      const receiverDefinite = definitelyObservedAllocation(receiver, allocation);
      indexed.push({ key, site, frame: undefined, effect, receiverDefinite, order: site.end });
      effects.set(allocation, keys.set(key, indexed));
    }
  }
}

/** Receiver expressions whose native property effects may precede an observed setter. */
export function propertyEffectReceivers(node: Node): readonly Expression[] {
  return propertyEffects(node).map(({ receiver }) => receiver);
}

function propertyEffects(node: Node): readonly PropertyEffect[] {
  const removals = directPropertyDeletions(node);
  if (removals !== undefined && removals.length > 0) {
    return removals.flatMap(({ receiver, names }) => {
      const effect =
        isDeleteExpression(node) && names?.length === 1 ? 'remove' : 'possible-removal';
      return (names ?? [undefined]).map((key) => ({ receiver, key, effect }));
    });
  }
  if (!isCallExpression(node)) return [];
  const definitions = nativeMemberDefinitions(node);
  const exact =
    definitions.length > 0 &&
    definesOwnData(node) &&
    globalPathOf(unwrapped(node.expression))?.join('.') !== 'Reflect.defineProperty';
  return definitions.map(({ receiver, key, descriptor }) => {
    const effect = exact ? writableData(descriptor) : 'change';
    return { receiver, key, effect };
  });
}

function writableData(descriptor: Expression): Effect {
  const data = unwrapped(descriptor);
  if (!isObjectLiteralExpression(data)) return 'data';
  const writable = data.properties.findLast((entry) => {
    return (
      (isPropertyAssignment(entry) || isShorthandPropertyAssignment(entry)) &&
      memberName(entry.name) === 'writable'
    );
  });
  if (writable === undefined) return 'preserve';
  return isPropertyAssignment(writable) &&
    unwrapped(writable.initializer).kind === SyntaxKind.FalseKeyword
    ? 'readonly'
    : 'data';
}

function executionPoints(site: Node, frame: Frame): ReadonlyMap<Frame, Node> {
  const points = new Map<Frame, Node>();
  let point = site;
  for (let owner = frame; owner !== undefined; owner = owner.caller) {
    points.set(owner, point);
    point = owner.site;
  }
  points.set(undefined, point);
  return points;
}

function commonExecution(
  { site, frame }: SiteOrder,
  points: ReadonlyMap<Frame, Node>,
): { readonly written: Node; readonly read: Node } {
  let written = site;
  for (let owner = frame; owner !== undefined; owner = owner.caller) {
    const read = points.get(owner);
    if (read !== undefined) return { written, read };
    written = owner.site;
  }
  return { written, read: points.get(undefined) ?? written };
}

/** An earlier statement in the same reached block runs before this assignment. */
function inEarlierStatement(change: Node, read: Node): boolean {
  const statement = outermost(change).parent;
  if (!isExpressionStatement(statement) || !isBlock(statement.parent)) return false;
  const owner = executionOwner(read);
  if (executionOwner(change) !== owner) return false;
  for (let part = read; part !== owner && !isSourceFile(part); part = part.parent)
    if (part.parent === statement.parent) return statement.end <= part.pos;
  return false;
}

function contains(part: Node | undefined, node: Node): boolean {
  return part !== undefined && part.pos <= node.pos && node.end <= part.end;
}

function opposingArm(part: Node): Node | undefined {
  const branch = part.parent;
  if (isIfStatement(branch)) {
    if (Object.is(part, branch.thenStatement)) return branch.elseStatement;
    return Object.is(part, branch.elseStatement) ? branch.thenStatement : undefined;
  }
  if (!isConditionalExpression(branch)) return undefined;
  if (Object.is(part, branch.whenTrue)) return branch.whenFalse;
  return Object.is(part, branch.whenFalse) ? branch.whenTrue : undefined;
}

/** Separate arms cannot share changes in one pass, but can on later loop iterations. */
function otherBranch(change: Node, read: Node): boolean {
  const owner = executionOwner(change);
  if (executionOwner(read) !== owner) return false;
  for (let part = change; part !== owner && !isSourceFile(part); part = part.parent)
    if (contains(opposingArm(part), read)) return !repeatedFrameRead(change, read, owner, owner);
  return false;
}

function afterEffect(state: OwnData, effect: Effect, definite: boolean): OwnData {
  if (effect === 'remove' && definite) return OWN_DATA.absent;
  if (effect === 'remove' || effect === 'possible-removal') return { ...state, absent: true };
  if (effect === 'change') return OWN_DATA.possible;
  if (effect === 'preserve') return definite ? { ...state, absent: false } : state;
  if (definite) return OWN_DATA[effect];
  return { ...state, writable: state.writable || effect === 'data' };
}
