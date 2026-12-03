import {
  type ClassElement,
  type ClassLikeDeclaration,
  type Expression,
  type GetAccessorDeclaration,
  type Identifier,
  isExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isPrivateIdentifier,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isVariableDeclaration,
  type MethodDeclaration,
  type PropertyDeclaration,
  type SetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { keyOf } from './class-member-entries.ts';
import { outermost } from './framed-written-targets.ts';
import { basesOf } from './instance-fields.ts';
import { answersOf } from './kept-code.ts';
import { extendsExpressionOf } from './statement-call-scopes.ts';
import { memberName } from './write-declarations.ts';
import { membersGiven, staticMembersGiven } from './write-members.ts';

type Key = string | undefined;
type StaticMember =
  | PropertyDeclaration
  | MethodDeclaration
  | GetAccessorDeclaration
  | SetAccessorDeclaration;

interface ClassOrigins {
  readonly values: Map<Key, Set<Expression>>;
  readonly descendants: Map<Key, Set<Expression>>;
  readonly shadows: Set<string>;
  readonly bases: readonly ClassLikeDeclaration[];
  readonly unreadBase: Expression | undefined;
}

const OWN_ORIGINS = new WeakMap<ClassLikeDeclaration, ClassOrigins>();
const SHALLOW_ORIGINS = new WeakMap<ClassLikeDeclaration, Map<Key, readonly Expression[]>>();
const DEEP_ORIGINS = new WeakMap<ClassLikeDeclaration, Map<Key, readonly Expression[]>>();
const GETTER_OWNERS = new WeakMap<Expression, ClassLikeDeclaration>();

/** The source values a written static key, or an unknown key, may expose. */
export function staticOriginValues(
  owner: ClassLikeDeclaration,
  key: Key,
  deep: boolean,
): readonly Expression[] {
  const origins = deep || key === undefined ? DEEP_ORIGINS : SHALLOW_ORIGINS;
  const reads = origins.get(owner) ?? new Map<Key, readonly Expression[]>();
  const known = reads.get(key);
  if (known !== undefined) return known;
  const found = new Set<Expression>();
  if (key === undefined) readUnknownKey(owner, found);
  else readKey(owner, key, found, deep);
  const result = [...found];
  reads.set(key, result);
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
  found: Set<Expression>,
  deep: boolean,
): void {
  visitClasses([owner], (origin) => {
    const indexes = deep ? [origin.values, origin.descendants] : [origin.values];
    for (const index of indexes) {
      retain(index.get(key), found);
      retain(index.get(undefined), found);
    }
    if (origin.shadows.has(key)) return false;
    if (origin.unreadBase !== undefined) found.add(origin.unreadBase);
    return true;
  });
}

/** A single ancestry chain can resolve every visible key in one pass. */
function readUnknownKey(owner: ClassLikeDeclaration, found: Set<Expression>): void {
  const shadowed = new Set<string>();
  const seen = new Set<ClassLikeDeclaration>();
  let next: ClassLikeDeclaration | undefined = owner;
  while (next !== undefined && !seen.has(next)) {
    seen.add(next);
    const origin = ownOrigins(next);
    retainVisible(origin, shadowed, found);
    for (const key of origin.shadows) shadowed.add(key);
    if (origin.bases.length > 1) {
      // Only the common prefix's shadows are proved across every possible ancestry.
      visitClasses(
        origin.bases,
        (base) => {
          retainVisible(base, shadowed, found);
          return true;
        },
        seen,
      );
      return;
    }
    [next] = origin.bases;
  }
}

function retainVisible(
  origin: ClassOrigins,
  shadowed: ReadonlySet<string>,
  found: Set<Expression>,
): void {
  for (const index of [origin.values, origin.descendants])
    for (const [key, values] of index)
      if (key === undefined || !shadowed.has(key)) retain(values, found);
  if (origin.unreadBase !== undefined) found.add(origin.unreadBase);
}

function retain(values: Set<Expression> | undefined, found: Set<Expression>): void {
  if (values !== undefined) for (const value of values) found.add(value);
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
  const origin: ClassOrigins = {
    values: new Map(),
    descendants: new Map(),
    shadows: new Set(),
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
  const key = isPrivateIdentifier(member.name) ? keyOf(member.name) : memberName(member.name);
  if (key !== undefined) origin.shadows.add(key);
  if (isPropertyDeclaration(member) && member.initializer !== undefined)
    record(origin.values, key, member.initializer);
  if (!isGetAccessorDeclaration(member)) return;
  for (const answer of answersOf(member)) {
    GETTER_OWNERS.set(answer, owner);
    record(origin.values, key, answer);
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
  for (const { path, value } of staticMembersGiven(owner))
    record(path.length > 1 ? origin.descendants : origin.values, path[0], value);
  for (const name of [owner.name, bindingName(owner)]) {
    if (name === undefined) continue;
    for (const { path, value } of membersGiven(name))
      record(path.length > 1 ? origin.descendants : origin.values, path[0], value);
  }
}

function record(index: Map<Key, Set<Expression>>, key: Key, value: Expression): void {
  const values = index.get(key) ?? new Set<Expression>();
  values.add(value);
  index.set(key, values);
}
