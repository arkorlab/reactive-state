import {
  type ClassElement,
  type ClassLikeDeclaration,
  type Expression,
  type GetAccessorDeclaration,
  type Identifier,
  isCallExpression,
  isConditionalExpression,
  isClassDeclaration,
  isClassExpression,
  isExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isPrivateIdentifier,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isVariableDeclaration,
  type MethodDeclaration,
  type Node,
  type PropertyDeclaration,
  type SetAccessorDeclaration,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { keyOf } from './class-member-entries.ts';
import { constantOrigin } from './framed-sources.ts';
import { outermost } from './framed-written-targets.ts';
import { basesOf } from './instance-fields.ts';
import { answersOf } from './kept-code.ts';
import { extendsExpressionOf } from './statement-call-scopes.ts';
import { memberName } from './write-declarations.ts';
import { unreadActual } from './write-deletion-calls.ts';
import { membersGiven, staticMembersGiven } from './write-members.ts';
import { exclusiveObservation, observationPrecedesWrite } from './write-observation-order.ts';
import {
  addDeletion,
  deletionMayPrecede,
  type DeletionOrder,
  statementSequencePoint,
  type DeletionsByKey,
  type PropertyDeletion,
  propertyDeletions,
} from './write-property-deletions.ts';
import { staticWriteInputs } from './write-static-inputs.ts';
import { type CalledStaticWrite, calledStaticWrites } from './write-static-method-writes.ts';
import { consumedStaticInput } from './write-static-setters.ts';
import { staticOwner } from './write-statics.ts';

type Key = string | undefined;
type StaticMember =
  | PropertyDeclaration
  | MethodDeclaration
  | GetAccessorDeclaration
  | SetAccessorDeclaration;

type Values = Map<Expression, boolean>;

interface ClassOrigins {
  readonly owner: ClassLikeDeclaration;
  readonly values: Map<Key, Values>;
  readonly descendants: Map<Key, Values>;
  /** Definite names, indexed by whether a public deletion can expose a base member. */
  readonly shadows: Map<string, boolean>;
  readonly removed: DeletionsByKey | undefined;
  readonly unreadRemovals: ReadonlyMap<Key, DeletionOrder>;
  readonly bases: readonly ClassLikeDeclaration[];
  readonly unreadBase: Expression | undefined;
}

interface StaticInput {
  readonly value: Expression;
  /** An unresolved member selection can refer to data held by the remaining source. */
  readonly carrier: boolean;
}

type OriginValues = Map<Key, readonly StaticInput[]>;

interface ReadCache {
  readonly shared: OriginValues;
  readonly atSite: WeakMap<Node, OriginValues>;
}

interface ReadContext {
  readonly sequence: ReturnType<typeof statementSequencePoint>;
  readonly read: Expression | undefined;
  sensitive: boolean;
}

const OWN_ORIGINS = new WeakMap<ClassLikeDeclaration, ClassOrigins>();
const SHALLOW_ORIGINS = new WeakMap<ClassLikeDeclaration, ReadCache>();
const DEEP_ORIGINS = new WeakMap<ClassLikeDeclaration, ReadCache>();
const GETTER_OWNERS = new WeakMap<Expression, ClassLikeDeclaration>();
interface RemovedKeys {
  readonly classes: Map<ClassLikeDeclaration, DeletionsByKey>;
  readonly unread: DeletionsByKey;
}
const REMOVED = new WeakMap<SourceFile, RemovedKeys>();

/** The source values a written static key, or an unknown key, may expose. */
export function staticOriginValues(
  owner: ClassLikeDeclaration,
  key: Key,
  deep: boolean,
  read?: Expression,
): readonly StaticInput[] {
  const origins = deep || key === undefined ? DEEP_ORIGINS : SHALLOW_ORIGINS;
  const reads: ReadCache = origins.get(owner) ?? { shared: new Map(), atSite: new WeakMap() };
  const site = read ?? owner;
  const known = reads.shared.get(key) ?? reads.atSite.get(site)?.get(key);
  if (known !== undefined) return known;
  const found: Values = new Map();
  const context: ReadContext = {
    sequence: read === undefined ? undefined : statementSequencePoint(read),
    read,
    sensitive: false,
  };
  if (key === undefined) readUnknownKey(owner, found, context);
  else readKey(owner, key, found, { deep, context });
  const result = [...found].map(([value, carrier]) => ({ value, carrier }));
  if (context.sensitive) {
    const selected = reads.atSite.get(site) ?? new Map<Key, readonly StaticInput[]>();
    reads.atSite.set(site, selected.set(key, result));
  } else {
    reads.shared.set(key, result);
  }
  origins.set(owner, reads);
  return result;
}

/** The declaring class of a getter answer, evaluated with the actual receiver of the read. */
export function staticGetterOwner(answer: Expression): ClassLikeDeclaration | undefined {
  return GETTER_OWNERS.get(answer);
}

/** A definite own entry shadows a base only along the ancestry paths that reach it. */
function readKey(
  owner: ClassLikeDeclaration,
  key: string,
  found: Values,
  { deep, context }: { readonly deep: boolean; readonly context: ReadContext },
): void {
  visitClasses([owner], (origin) => {
    const indexes = deep ? [origin.values, origin.descendants] : [origin.values];
    for (const index of indexes) {
      retain(index.get(key), found);
      retain(index.get(undefined), found);
    }
    const invoked = calledStaticWrites(origin.owner);
    retainInvoked(invoked?.get(key), origin.owner, found, { deep, context });
    retainInvoked(invoked?.get(undefined), origin.owner, found, { deep, context });
    if (shadowsAt(origin, key, context)) return false;
    if (origin.unreadBase !== undefined) retainValue(found, origin.unreadBase, false);
    return true;
  });
}

/** A single ancestry chain can resolve every visible key in one pass. */
function readUnknownKey(owner: ClassLikeDeclaration, found: Values, context: ReadContext): void {
  const shadowed = new Set<string>();
  const seen = new Set<ClassLikeDeclaration>();
  let next: ClassLikeDeclaration | undefined = owner;
  while (next !== undefined && !seen.has(next)) {
    seen.add(next);
    const origin = ownOrigins(next);
    retainVisible(origin, shadowed, found, context);
    for (const key of origin.shadows.keys()) if (shadowsAt(origin, key, context)) shadowed.add(key);
    if (origin.bases.length > 1) {
      // Only the common prefix's shadows are proved across every possible ancestry.
      visitClasses(
        origin.bases,
        (base) => {
          retainVisible(base, shadowed, found, context);
          return true;
        },
        seen,
      );
      return;
    }
    [next] = origin.bases;
  }
}

/** A matching possible deletion keeps inherited entries readable at this site. */
function shadowsAt(origin: ClassOrigins, key: string, context: ReadContext): boolean {
  const deletable = origin.shadows.get(key);
  if (deletable !== true) return deletable === false;
  return (
    keepsShadow(origin.removed, origin.owner, key, context) &&
    keepsShadow(origin.unreadRemovals, origin.owner, key, context)
  );
}

function keepsShadow(
  removals: ReadonlyMap<Key, DeletionOrder> | undefined,
  owner: ClassLikeDeclaration,
  key: string,
  context: ReadContext,
): boolean {
  const named = removals?.get(key);
  const computed = removals?.get(undefined);
  if (named === undefined && computed === undefined) return true;
  context.sensitive = true;
  return (
    !deletionMayPrecede(named, context.sequence, owner) &&
    !deletionMayPrecede(computed, context.sequence, owner)
  );
}

function retainVisible(
  origin: ClassOrigins,
  shadowed: ReadonlySet<string>,
  found: Values,
  context: ReadContext,
): void {
  for (const index of [origin.values, origin.descendants])
    for (const [key, values] of index)
      if (key === undefined || !shadowed.has(key)) retain(values, found);
  const invoked = calledStaticWrites(origin.owner);
  if (invoked !== undefined) {
    for (const [key, writes] of invoked)
      if (key === undefined || !shadowed.has(key))
        retainInvoked(writes, origin.owner, found, { deep: true, context });
  }
  if (origin.unreadBase !== undefined) retainValue(found, origin.unreadBase, false);
}

function retainInvoked(
  writes: readonly CalledStaticWrite[] | undefined,
  owner: ClassLikeDeclaration,
  found: Values,
  { deep, context }: { readonly deep: boolean; readonly context: ReadContext },
): void {
  if (writes === undefined) return;
  context.sensitive = true;
  const { read, sequence } = context;
  for (const { write, sites } of writes) {
    if ((!deep && write.path.length > 1) || consumedStaticInput(owner, write)) continue;
    const reached = sites.some(({ node, order, target }) => {
      return (
        deletionMayPrecede(order, sequence, owner) &&
        (read === undefined ||
          (!exclusiveObservation(read, node, owner) &&
            !observationPrecedesWrite(read, node, owner, target)))
      );
    });
    if (reached) retainValue(found, write.value, write.keys.length > 0);
  }
}

function retain(values: Values | undefined, found: Values): void {
  if (values !== undefined)
    for (const [value, carrier] of values) retainValue(found, value, carrier);
}

function retainValue(found: Values, value: Expression, carrier: boolean): void {
  found.set(value, carrier || found.get(value) === true);
}

function visitClasses(
  owners: readonly ClassLikeDeclaration[],
  visit: (origin: ClassOrigins) => boolean,
  seen = new Set<ClassLikeDeclaration>(),
): void {
  const pending = [...owners];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    const origin = ownOrigins(next);
    if (visit(origin)) pending.push(...origin.bases);
  }
}

function ownOrigins(owner: ClassLikeDeclaration): ClassOrigins {
  const known = OWN_ORIGINS.get(owner);
  if (known !== undefined) return known;
  const bases = basesOf(owner);
  const unread = bases?.other === true ? extendsExpressionOf(owner) : undefined;
  const removals = staticDeletions(owner.getSourceFile());
  const origin: ClassOrigins = {
    owner,
    values: new Map(),
    descendants: new Map(),
    shadows: new Map(),
    removed: removals.classes.get(owner),
    unreadRemovals: removals.unread,
    bases: bases?.classes ?? [],
    unreadBase: unread !== undefined && isExpression(unread) ? unread : undefined,
  };
  for (const member of owner.members) recordDeclared(owner, member, origin);
  recordWrites(owner, origin);
  OWN_ORIGINS.set(owner, origin);
  return origin;
}

function recordDeclared(
  owner: ClassLikeDeclaration,
  member: ClassElement,
  origin: ClassOrigins,
): void {
  if (!runtimeStatic(member)) return;
  const privateName = isPrivateIdentifier(member.name);
  const key = privateName ? keyOf(member.name) : memberName(member.name);
  if (key !== undefined) origin.shadows.set(key, !privateName);
  if (isPropertyDeclaration(member) && member.initializer !== undefined)
    record(origin.values, key, member.initializer);
  if (!isGetAccessorDeclaration(member)) return;
  for (const answer of answersOf(member)) {
    GETTER_OWNERS.set(answer, owner);
    record(origin.values, key, answer);
  }
}

/** Index possible own property removals once, by the actual lexical class receiver. */
function staticDeletions(file: SourceFile): RemovedKeys {
  const cached = REMOVED.get(file);
  if (cached !== undefined) return cached;
  const { written, unread } = propertyDeletions(file);
  const found: RemovedKeys = { classes: new Map(), unread: new Map(unread) };
  for (const use of written) indexDeletion(use, found);
  REMOVED.set(file, found);
  return found;
}

function indexDeletion(use: PropertyDeletion, found: RemovedKeys): void {
  const target = unwrapped(use.receiver);
  const owner = target.kind === SyntaxKind.ThisKeyword ? staticOwner(target) : undefined;
  const origin = constantOrigin(target) ?? target;
  if ((isCallExpression(origin) || isConditionalExpression(origin)) && unreadActual(origin))
    addDeletion(found.unread, use);
  const candidates = owner === undefined ? candidatesOf(target).values : [owner];
  for (const each of candidates) {
    if (!isClassDeclaration(each) && !isClassExpression(each)) continue;
    const keys = found.classes.get(each) ?? new Map<Key, DeletionOrder>();
    addDeletion(keys, use);
    found.classes.set(each, keys);
  }
}

/** Type-only signatures and fields do not install a runtime property. */
function runtimeStatic(member: ClassElement): member is StaticMember {
  if (
    !isPropertyDeclaration(member) &&
    !isMethodDeclaration(member) &&
    !isGetAccessorDeclaration(member) &&
    !isSetAccessorDeclaration(member)
  )
    return false;
  const modifiers = member.modifiers ?? [];
  return (
    modifiers.some(({ kind }) => kind === SyntaxKind.StaticKeyword) &&
    modifiers.every(
      ({ kind }) => kind !== SyntaxKind.DeclareKeyword && kind !== SyntaxKind.AbstractKeyword,
    ) &&
    (isPropertyDeclaration(member) || member.body !== undefined)
  );
}

/** A class expression can be named both internally and by its immediately enclosing variable. */
function bindingName(owner: ClassLikeDeclaration): Identifier | undefined {
  const written = outermost(owner);
  const { parent } = written;
  return isVariableDeclaration(parent) &&
    Object.is(parent.initializer, written) &&
    isIdentifier(parent.name)
    ? parent.name
    : undefined;
}

/** Indexed writes may install a value, but may also leave an inherited member visible. */
function recordWrites(owner: ClassLikeDeclaration, origin: ClassOrigins): void {
  const given = [...staticMembersGiven(owner)];
  for (const name of [owner.name, bindingName(owner)]) {
    if (name !== undefined) given.push(...membersGiven(name));
  }
  for (const write of given) {
    if (consumedStaticInput(owner, write)) continue;
    const index = write.path.length > 1 ? origin.descendants : origin.values;
    for (const { value, keys } of staticWriteInputs(write))
      record(index, write.path[0], value, keys.length > 0);
  }
}

function record(index: Map<Key, Values>, key: Key, value: Expression, carrier = false): void {
  const values = index.get(key) ?? new Map<Expression, boolean>();
  retainValue(values, value, carrier);
  index.set(key, values);
}
