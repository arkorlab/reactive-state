import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isNewExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { ownsThis } from './class-member-entries.ts';
import { globalPathOf } from './code-globals.ts';
import { frameDeclarationOf } from './framed-bindings.ts';
import { framedCallReturns, framedLocalCallable } from './framed-values.ts';
import { basesOf, type Constructible, isConstructible } from './instance-fields.ts';
import { isStatic } from './write-handed-classes.ts';
import { constructionReceivers } from './write-instance-receivers.ts';
import {
  addDeletion,
  deletionMayPrecede,
  type DeletionOrder,
  statementSequencePoint,
  type DeletionsByKey,
  propertyDeletions,
  type PropertyDeletion,
} from './write-property-deletions.ts';

type Key = string | undefined;

const EMPTY: ReadonlySet<Key> = new Set();
const BY_RECEIVER = new WeakMap<SourceFile, ReadonlyMap<Node, DeletionsByKey>>();
const BY_CONSTRUCTION = new WeakMap<Constructible, ReadonlySet<Key>>();
const SHARED_FACTORY_SITES = new WeakMap<CallExpression, readonly Expression[]>();

/** Fields that could be removed by the construction's code or through its known result binding. */
export function instanceFieldDeletions(
  owner: Constructible,
  { site, result }: { readonly site: Expression; readonly result: Expression },
  read: Expression,
  key: Key,
): ReadonlySet<Key> {
  const during = constructionDeletions(owner);
  const file = result.getSourceFile();
  const after = receiverDeletions(file).get(result);
  const inside = site === result ? undefined : receiverDeletions(site.getSourceFile()).get(site);
  const { unread } = propertyDeletions(file);
  if (after === undefined && inside === undefined && unread.size === 0) return during;
  const observation = { key, read: statementSequencePoint(read), result };
  const combined = new Set(during);
  retainObservedDeletion(combined, after, observation);
  retainObservedDeletion(combined, inside, { ...observation, result: site });
  retainObservedDeletion(combined, unread, observation);
  return combined;
}

function retainObservedDeletion(
  found: Set<Key>,
  removals: ReadonlyMap<Key, DeletionOrder> | undefined,
  {
    key,
    read,
    result,
  }: {
    readonly key: Key;
    readonly read: ReturnType<typeof statementSequencePoint>;
    readonly result: Expression;
  },
): void {
  if (removals === undefined) return;
  const possible =
    key === undefined
      ? removals
      : ([
          [key, removals.get(key)],
          [undefined, removals.get(undefined)],
        ] as const);
  for (const [name, removal] of possible)
    if (deletionMayPrecede(removal, read, result)) found.add(name);
}

function constructionDeletions(owner: Constructible): ReadonlySet<Key> {
  const cached = BY_CONSTRUCTION.get(owner);
  if (cached !== undefined) return cached;
  const found = new Set<Key>();
  const seen = new Set<Constructible>();
  const pending = [owner];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each)) continue;
    seen.add(each);
    const removed = receiverDeletions(each.getSourceFile()).get(each);
    if (removed !== undefined) for (const key of removed.keys()) found.add(key);
    const inherited = basesOf(each)?.constructibles ?? [];
    pending.push(...inherited);
  }
  const result = found.size === 0 ? EMPTY : found;
  BY_CONSTRUCTION.set(owner, result);
  return result;
}

function receiverDeletions(file: SourceFile): ReadonlyMap<Node, DeletionsByKey> {
  const known = BY_RECEIVER.get(file);
  if (known !== undefined) return known;
  const found = new Map<Node, DeletionsByKey>();
  for (const use of propertyDeletions(file).written) {
    const targets = deletionTargets(use.receiver);
    for (const target of targets) {
      recordReceiverDeletion(found, target, use);
      if (isCallExpression(target)) {
        for (const site of sharedFactorySites(target)) recordReceiverDeletion(found, site, use);
      }
    }
  }
  BY_RECEIVER.set(file, found);
  return found;
}

function recordReceiverDeletion(
  found: Map<Node, DeletionsByKey>,
  target: Node,
  use: PropertyDeletion,
): void {
  const keys = found.get(target) ?? new Map<Key, DeletionOrder>();
  addDeletion(keys, use);
  found.set(target, keys);
}

/** An allocation outside the factory can be returned unchanged by more than one call. */
function sharedFactorySites(call: CallExpression): readonly Expression[] {
  const known = SHARED_FACTORY_SITES.get(call);
  if (known !== undefined) return known;
  const factory = framedLocalCallable(call.expression, frameDeclarationOf);
  const sites = factory === undefined ? [] : capturedAllocations(call, factory);
  SHARED_FACTORY_SITES.set(call, sites);
  return sites;
}

function capturedAllocations(call: CallExpression, factory: Node): readonly Expression[] {
  const found = new Set<Expression>();
  const returns = framedCallReturns(call, frameDeclarationOf) ?? [];
  for (const value of returns) {
    const candidates = candidatesOf(value).values;
    for (const candidate of candidates) {
      if (isExpression(candidate) && allocationOutside(candidate, factory)) found.add(candidate);
    }
  }
  return [...found];
}

function allocationOutside(value: Expression, factory: Node): boolean {
  if (
    value.getSourceFile() === factory.getSourceFile() &&
    value.pos >= factory.pos &&
    value.end <= factory.end
  )
    return false;
  return (
    isNewExpression(value) ||
    (isCallExpression(value) &&
      globalPathOf(unwrapped(value.expression))?.join('.') === 'Reflect.construct')
  );
}

function deletionTargets(receiver: Expression): readonly Node[] {
  const owners = new Set<Node>();
  const { sites } = constructionReceivers(unwrapped(receiver), undefined, (self) => {
    const owner = deletingReceiver(self);
    if (owner !== undefined) owners.add(owner);
  });
  return [...owners, ...sites];
}

/** A written instance member may run as part of initialization and remove an installed field. */
function deletingReceiver(value: Expression): Constructible | undefined {
  for (let each: Node = value.parent; !isSourceFile(each); each = each.parent) {
    if (isPropertyDeclaration(each)) return instanceMemberOwner(each);
    if (!ownsThis(each)) continue;
    if (
      isConstructorDeclaration(each) ||
      isMethodDeclaration(each) ||
      isGetAccessorDeclaration(each) ||
      isSetAccessorDeclaration(each)
    )
      return instanceMemberOwner(each);
    return isConstructible(each) ? each : undefined;
  }
  return undefined;
}

function instanceMemberOwner(member: Node): Constructible | undefined {
  if (isStatic(member)) return undefined;
  const { parent } = member;
  return isClassDeclaration(parent) || isClassExpression(parent) ? parent : undefined;
}
