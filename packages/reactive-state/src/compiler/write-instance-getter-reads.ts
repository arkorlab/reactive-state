import {
  type CallExpression,
  type ClassElement,
  type ClassLikeDeclaration,
  type Expression,
  type GetAccessorDeclaration,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isNewExpression,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  isSpreadElement,
  type NewExpression,
  type PropertyDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { keyOf } from './class-member-entries.ts';
import { constantKey } from './framed-bindings.ts';
import { constantOrigin } from './framed-sources.ts';
import {
  type Bases,
  basesOf,
  type Constructible,
  instanceFields,
  isConstructible,
} from './instance-fields.ts';
import { isStatic } from './write-handed-classes.ts';
import { type Callees, invocationsOf } from './write-handed-formals.ts';

/** Declared accessors and definite shadows do not depend on the individual construction site. */
interface ClassGetters {
  readonly fields: Set<string>;
  readonly prototype: Map<string, GetAccessorDeclaration | null>;
  readonly computed: GetAccessorDeclaration[];
  readonly bases: Bases | undefined;
}

const DECLARED = new WeakMap<ClassLikeDeclaration, ClassGetters>();
const SELECTED = new WeakMap<
  ClassLikeDeclaration,
  Map<string | undefined, readonly GetAccessorDeclaration[]>
>();
const PROTOTYPES = new WeakMap<
  ClassLikeDeclaration,
  Map<string | undefined, readonly GetAccessorDeclaration[]>
>();
const MAX_REFLECT_ARGUMENTS = 3;

/** Getter bodies that can supply a member read from a visible source construction. */
export function instanceGettersOf(
  read: Expression,
  callees: Callees,
): readonly GetAccessorDeclaration[] {
  if (!isPropertyAccessExpression(read) && !isElementAccessExpression(read)) return [];
  const holder = constantOrigin(read.expression);
  if (holder === undefined || !directConstruction(holder, callees)) return [];
  const invocation = invocationsOf(holder, callees)[0];
  if (invocation?.callee === undefined) return [];
  const { callee } = invocation;
  const key = isPropertyAccessExpression(read)
    ? keyOf(read.name)
    : constantKey(read.argumentExpression);
  const classes = sourceClasses(callee, callees);
  const prototypeOwner = isCallExpression(holder) ? holder.arguments[2] : undefined;
  if (prototypeOwner === undefined) return classes.flatMap((owner) => selected(owner, key, true));
  const explicit = constantOrigin(prototypeOwner);
  if (
    !callees.classesAlone(prototypeOwner) &&
    (explicit === undefined || !isClassExpression(explicit))
  )
    return [];
  const owners = sourceClasses(prototypeOwner, callees);
  const functions = invocation.resolved.functions.filter((each) => isConstructible(each));
  const targets = new Set<Constructible>(classes);
  for (const fn of functions) targets.add(fn);
  return [...targets].flatMap((target) => alternateGetters(target, owners, key));
}

function sourceClasses(value: Expression, callees: Callees): readonly ClassLikeDeclaration[] {
  const found = new Set(callees.classesOf(value));
  const written = constantOrigin(value);
  if (written !== undefined && isClassExpression(written)) found.add(written);
  return [...found];
}

/** Native Reflect calls have an exact target and optional newTarget slot here. */
function directConstruction(
  holder: Expression,
  callees: Callees,
): holder is NewExpression | CallExpression {
  return (
    isNewExpression(holder) ||
    (isCallExpression(holder) &&
      callees.nativePathOf(holder.expression) === 'Reflect.construct' &&
      holder.arguments.length <= MAX_REFLECT_ARGUMENTS &&
      holder.arguments.every((argument) => !isSpreadElement(argument)))
  );
}

/** An explicit newTarget supplies the prototype. Only the actual constructor installs fields. */
function alternateGetters(
  target: Constructible,
  owners: readonly ClassLikeDeclaration[],
  key: string | undefined,
): readonly GetAccessorDeclaration[] {
  if (instanceFields(target) === undefined) return [];
  return owners.flatMap((owner) => {
    if (Object.is(target, owner)) return selected(owner, key, true);
    return selected(owner, key, false).filter((getter) =>
      fieldMayBeAbsent(target, key ?? keyOf(getter.name)),
    );
  });
}

/** Every class path must install the named field before it can rule out the alternate getter. */
function fieldMayBeAbsent(ctor: Constructible, key: string | undefined): boolean {
  if (key === undefined || (!isClassDeclaration(ctor) && !isClassExpression(ctor))) return true;
  const seen = new Set<ClassLikeDeclaration>();
  const pending: ClassLikeDeclaration[] = [ctor];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each)) continue;
    seen.add(each);
    const { fields, bases } = declaredGetters(each);
    if (fields.has(key)) continue;
    if (bases === undefined || bases.other || bases.classes.length === 0) return true;
    pending.push(...bases.classes);
  }
  return false;
}

function selected(
  owner: ClassLikeDeclaration,
  key: string | undefined,
  ownFields: boolean,
): readonly GetAccessorDeclaration[] {
  const cache = ownFields ? SELECTED : PROTOTYPES;
  const reads =
    cache.get(owner) ?? new Map<string | undefined, readonly GetAccessorDeclaration[]>();
  const cached = reads.get(key);
  if (cached !== undefined) return cached;
  const getters =
    ownFields && instanceFields(owner) === undefined ? [] : inheritedGetters(owner, key, ownFields);
  reads.set(key, getters);
  cache.set(owner, reads);
  return getters;
}

interface Selection {
  readonly owner: ClassLikeDeclaration;
  readonly nearest?: GetAccessorDeclaration | null | undefined;
}

/** Resolve a named prototype slot separately on each possible ancestry, past installed field shadows. */
function inheritedGetters(
  root: ClassLikeDeclaration,
  key: string | undefined,
  ownFields: boolean,
): readonly GetAccessorDeclaration[] {
  const found = new Set<GetAccessorDeclaration>();
  const seen = new Map<ClassLikeDeclaration, Set<Selection['nearest']>>();
  const pending: Selection[] = [{ owner: root }];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const { owner, nearest } = each;
    const visited = seen.get(owner) ?? new Set<Selection['nearest']>();
    if (visited.has(nearest)) continue;
    seen.set(owner, visited.add(nearest));
    pending.push(...getterBases(each, key, found, ownFields));
  }
  return [...found];
}

function getterBases(
  { owner, nearest }: Selection,
  key: string | undefined,
  found: Set<GetAccessorDeclaration>,
  ownFields: boolean,
): readonly Selection[] {
  const { fields, prototype, computed, bases } = declaredGetters(owner);
  if (ownFields && key !== undefined && fields.has(key)) return [];
  const parents = bases?.classes ?? [];
  if (nearest === undefined) for (const getter of computed) found.add(getter);
  if (key === undefined) {
    for (const [name, getter] of prototype)
      if (getter !== null && (!ownFields || !fields.has(name))) found.add(getter);
    return parents.map((base) => ({ owner: base }));
  }
  const target = nearest === undefined ? prototype.get(key) : nearest;
  if (target !== null && target !== undefined && (parents.length === 0 || bases?.other === true))
    found.add(target);
  return parents.map((base) => ({ owner: base, nearest: target }));
}

function declaredGetters(owner: ClassLikeDeclaration): ClassGetters {
  const known = DECLARED.get(owner);
  if (known !== undefined) return known;
  const entries: ClassGetters = {
    fields: new Set(),
    prototype: new Map(),
    computed: [],
    bases: basesOf(owner),
  };
  for (const member of owner.members) indexMember(entries, member);
  DECLARED.set(owner, entries);
  return entries;
}

function indexMember(entries: ClassGetters, member: ClassElement): void {
  if (isStatic(member)) return;
  if (isPropertyDeclaration(member)) {
    const key = fieldKey(member);
    if (key !== undefined) entries.fields.add(key);
    return;
  }
  if (
    !isMethodDeclaration(member) &&
    !isGetAccessorDeclaration(member) &&
    !isSetAccessorDeclaration(member)
  )
    return;
  if (member.body === undefined) return;
  const key = keyOf(member.name);
  if (key === undefined) {
    if (isGetAccessorDeclaration(member)) entries.computed.push(member);
  } else if (!isSetAccessorDeclaration(member) || !entries.prototype.has(key)) {
    entries.prototype.set(key, isGetAccessorDeclaration(member) ? member : null);
  }
}

/** An erased field does not shadow a prototype getter. */
function fieldKey(member: PropertyDeclaration): string | undefined {
  return member.modifiers?.some(
    ({ kind }) => kind === SyntaxKind.DeclareKeyword || kind === SyntaxKind.AbstractKeyword,
  ) === true
    ? undefined
    : keyOf(member.name);
}
