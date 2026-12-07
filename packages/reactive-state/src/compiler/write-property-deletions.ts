import {
  type CallExpression,
  type Expression,
  isBlock,
  isCallExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isFunctionLikeDeclaration,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isSourceFile,
  type Node,
  type SourceFile,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { framedPossibleBranch } from './framed-branches.ts';
import {
  framedArgumentPrefix,
  framedKeyNames,
  framedMemberNames,
  framedPossibleArguments,
} from './framed-keys.ts';
import { constantOrigin } from './framed-sources.ts';
import { isTypeOnly } from './scope.ts';
import { invokedDeletions } from './write-deletion-calls.ts';

export interface DeletionSite {
  readonly node: Node;
  readonly names: readonly string[] | undefined;
}

export interface PropertyDeletion extends DeletionSite {
  readonly receiver: Expression;
}

interface PropertyDeletions {
  readonly written: readonly PropertyDeletion[];
  readonly unread: ReadonlyMap<string | undefined, DeletionOrder>;
}

const DELETIONS = new WeakMap<SourceFile, PropertyDeletions>();
const REFLECT_DELETE_SLOTS = 2;

/** The possible native own-property deletions written in one source file. */
export function propertyDeletions(file: SourceFile): PropertyDeletions {
  const known = DELETIONS.get(file);
  if (known !== undefined) return known;
  const found: PropertyDeletion[] = [];
  const calls: CallExpression[] = [];
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (isCallExpression(node)) calls.push(node);
    const uses = directPropertyDeletions(node);
    if (uses !== undefined && framedPossibleBranch(node)) found.push(...uses);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  const invoked = invokedDeletions(found, calls);
  const unread = new Map<string | undefined, DeletionOrder>();
  for (const site of invoked.unread) addDeletion(unread, site);
  const result = { written: [...found, ...invoked.written], unread };
  DELETIONS.set(file, result);
  return result;
}

/** Own-property deletions written at this operation, including native Reflect deletion. */
export function directPropertyDeletions(node: Node): readonly PropertyDeletion[] | undefined {
  if (isDeleteExpression(node)) {
    const slot = unwrapped(node.expression);
    if (isPropertyAccessExpression(slot) && isPrivateIdentifier(slot.name)) return undefined;
    return isPropertyAccessExpression(slot) || isElementAccessExpression(slot)
      ? [{ node, receiver: slot.expression, names: framedMemberNames(slot) }]
      : undefined;
  }
  return isCallExpression(node) ? reflectedDeletions(node) : undefined;
}

function reflectedDeletions(node: CallExpression): readonly PropertyDeletion[] | undefined {
  const callee = constantOrigin(node.expression);
  if (callee === undefined || globalPathOf(callee)?.join('.') !== 'Reflect.deleteProperty')
    return [];
  const prefix = framedArgumentPrefix(node, node.arguments, REFLECT_DELETE_SLOTS);
  const [receiver, key] = prefix.values;
  if (receiver !== undefined)
    return [{ node, receiver, names: key === undefined ? undefined : framedKeyNames(key) }];
  const possible = framedPossibleArguments(prefix);
  return Array.from(possible, (target) => ({ node, receiver: target, names: undefined }));
}

interface SequencePoint {
  readonly owner: Node;
  readonly statement: Node;
}

export type DeletionOrder = SequencePoint | null;

/** Keep the earliest deletion for each key when its written sites share one body. */
export type DeletionsByKey = Map<string | undefined, DeletionOrder>;

export function addDeletion(keys: DeletionsByKey, { node, names }: DeletionSite): void {
  const incoming = statementSequencePoint(node);
  const removed = names ?? [undefined];
  for (const key of removed) {
    const earlier = keys.get(key);
    keys.set(key, earliestDeletion(earlier, incoming));
  }
}

function earliestDeletion(
  earlier: SequencePoint | null | undefined,
  incoming: SequencePoint | undefined,
): SequencePoint | null {
  if (incoming === undefined || earlier === null) return null;
  if (earlier === undefined) return incoming;
  if (earlier.owner !== incoming.owner) return null;
  return earlier.statement.pos <= incoming.statement.pos ? earlier : incoming;
}

/** Only distinct statements in one body give a lexical order, even around loops or patterns. */
export function statementSequencePoint(node: Node): SequencePoint | undefined {
  const owner = executionOwner(node);
  if (!isSourceFile(owner) && !isFunctionLikeDeclaration(owner)) return undefined;
  const body = isSourceFile(owner) ? owner : owner.body;
  if (body === undefined || (!isBlock(body) && !isSourceFile(body))) return undefined;
  for (let at = node; at !== owner; at = at.parent)
    if (at.parent === body) return { owner, statement: at };
  return undefined;
}

/** A receiver kept across executions may have been changed by an earlier invocation. */
export function deletionMayPrecede(
  deletion: SequencePoint | null | undefined,
  read: SequencePoint | undefined,
  lifetime: Node,
): boolean {
  if (deletion === undefined) return false;
  if (deletion === null || read === undefined) return true;
  return (
    deletion.owner !== read.owner ||
    executionOwner(lifetime) !== read.owner ||
    deletion.statement.pos <= read.statement.pos
  );
}
