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
import { propertyDeletions } from './write-property-deletions.ts';

type Key = string | undefined;

const EMPTY: ReadonlySet<Key> = new Set();
const BY_RECEIVER = new WeakMap<SourceFile, ReadonlyMap<Node, ReadonlySet<Key>>>();
const BY_CONSTRUCTION = new WeakMap<Constructible, ReadonlySet<Key>>();

/** Fields that could be removed by the construction's code or through its known result binding. */
export function instanceFieldDeletions(owner: Constructible, result: Expression): ReadonlySet<Key> {
  const during = constructionDeletions(owner);
  const after = receiverDeletions(result.getSourceFile()).get(result);
  if (after === undefined) return during;
  if (during.size === 0) return after;
  const combined = new Set(during);
  for (const key of after) combined.add(key);
  return combined;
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
    const keys = receiverDeletions(each.getSourceFile()).get(each) ?? EMPTY;
    for (const key of keys) found.add(key);
    const inherited = basesOf(each)?.constructibles ?? [];
    pending.push(...inherited);
  }
  BY_CONSTRUCTION.set(owner, found);
  return found;
}

function receiverDeletions(file: SourceFile): ReadonlyMap<Node, ReadonlySet<Key>> {
  const known = BY_RECEIVER.get(file);
  if (known !== undefined) return known;
  const found = new Map<Node, Set<Key>>();
  for (const { receiver, names } of propertyDeletions(file)) {
    const target = deletionTarget(receiver);
    if (target === undefined) continue;
    const keys = found.get(target) ?? new Set<Key>();
    const removed = names ?? [undefined];
    for (const key of removed) keys.add(key);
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
