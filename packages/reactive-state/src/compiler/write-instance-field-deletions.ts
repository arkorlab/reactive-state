import {
  type Expression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isNewExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSourceFile,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { ownsThis } from './class-member-entries.ts';
import { constantOrigin } from './framed-sources.ts';
import { basesOf, type Constructible, isConstructible } from './instance-fields.ts';
import { isStatic } from './write-handed-classes.ts';
import {
  addDeletion,
  deletionMayPrecede,
  type DeletionOrder,
  statementSequencePoint,
  type DeletionsByKey,
  propertyDeletions,
} from './write-property-deletions.ts';

type Key = string | undefined;

const EMPTY: ReadonlySet<Key> = new Set();
const BY_RECEIVER = new WeakMap<SourceFile, ReadonlyMap<Node, DeletionsByKey>>();
const BY_CONSTRUCTION = new WeakMap<Constructible, ReadonlySet<Key>>();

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
    const target = deletionTarget(use.receiver);
    if (target === undefined) continue;
    const keys = found.get(target) ?? new Map<Key, DeletionOrder>();
    addDeletion(keys, use);
    found.set(target, keys);
  }
  BY_RECEIVER.set(file, found);
  return found;
}

function deletionTarget(receiver: Expression): Node | undefined {
  const target = constantOrigin(receiver) ?? unwrapped(receiver);
  if (target.kind === SyntaxKind.ThisKeyword) return deletingReceiver(target);
  return isNewExpression(target) || isCallExpression(target) ? target : undefined;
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
