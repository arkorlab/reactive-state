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

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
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
import { extendsExpressionOf } from './statement-call-scopes.ts';
import { constructorDefinitions } from './write-constructor-definitions.ts';
import { isStatic } from './write-handed-classes.ts';
import { type Callees, invocationsOf } from './write-handed-formals.ts';

/** Declared accessors and definite shadows do not depend on the individual construction site. */
interface ClassGetters {
  readonly fields: Set<string>;
  readonly prototype: Map<string, GetAccessorDeclaration | null>;
  readonly computed: GetAccessorDeclaration[];
  readonly bases: Bases | undefined;
  readonly unreadBase: boolean;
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
  const immediate = key !== undefined && Object.is(holder, unwrapped(read.expression));
  const prototypeOwner = isCallExpression(holder) ? holder.arguments[2] : undefined;
  if (prototypeOwner === undefined)
    return classes.flatMap((owner) => directGetters(owner, key, immediate));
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
  return [...targets].flatMap((target) => alternateGetters(target, owners, key, immediate));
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
  immediate: boolean,
): readonly GetAccessorDeclaration[] {
  if (!originalPrototypeMayRemain(target, key, immediate)) return [];
  return owners.flatMap((owner) => {
    if (Object.is(target, owner)) return directGetters(owner, key, immediate);
    const getters = selected(owner, key, false);
    return key === undefined
      ? getters.filter((getter) =>
          originalPrototypeMayRemain(target, keyOf(getter.name), immediate),
        )
      : getters;
  });
}

function directGetters(
  owner: ClassLikeDeclaration,
  key: string | undefined,
  immediate: boolean,
): readonly GetAccessorDeclaration[] {
  const getters = selected(owner, key, true);
  if (!immediate || getters.length === 0) return getters;
  const final = constructorDefinitions(owner).final;
  return getters.filter((getter) => {
    const name = key ?? keyOf(getter.name);
    return name === undefined || !final.has(name);
  });
}

/** A successful constructor path must keep the original receiver and expose the chosen key. */
function originalPrototypeMayRemain(
  ctor: Constructible,
  key: string | undefined,
  immediate: boolean,
): boolean {
  if (immediate && key !== undefined && constructorDefinitions(ctor).final.has(key)) return false;
  const seen = new Set<Constructible>();
  const pending = [ctor];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each)) continue;
    seen.add(each);
    if (!constructorKeepsKey(each, key)) continue;
    if (!isSourceClass(each)) return true;
    const { bases, unreadBase } = declaredGetters(each);
    if (bases === undefined || unreadBase || bases.constructibles.length === 0) return true;
    pending.push(...bases.constructibles);
  }
  return false;
}

function constructorKeepsKey(ctor: Constructible, key: string | undefined): boolean {
  return instanceFields(ctor) !== undefined && (key === undefined || !hasOwnDefinition(ctor, key));
}

function hasOwnDefinition(ctor: Constructible, key: string): boolean {
  return (
    constructorDefinitions(ctor).permanent.has(key) ||
    (isSourceClass(ctor) && declaredGetters(ctor).fields.has(key))
  );
}

function isSourceClass(ctor: Constructible): ctor is ClassLikeDeclaration {
  return isClassDeclaration(ctor) || isClassExpression(ctor);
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
    ownFields && !originalPrototypeMayRemain(owner, key, false)
      ? []
      : inheritedGetters(owner, key, ownFields);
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
  const entries = declaredGetters(owner);
  const { prototype, computed, bases } = entries;
  if (ownFields && !constructorKeepsKey(owner, key)) return [];
  const parents = bases?.classes ?? [];
  if (nearest === undefined) for (const getter of computed) found.add(getter);
  if (key === undefined) {
    for (const [name, getter] of prototype)
      if (getter !== null && (!ownFields || !hasOwnDefinition(owner, name))) found.add(getter);
    return parents.map((base) => ({ owner: base }));
  }
  const target = nearest === undefined ? prototype.get(key) : nearest;
  if (target !== null && target !== undefined && canFinishAt(entries, key, ownFields))
    found.add(target);
  return parents.map((base) => ({ owner: base, nearest: target }));
}

function canFinishAt(
  { bases, unreadBase }: ClassGetters,
  key: string,
  ownFields: boolean,
): boolean {
  if (bases === undefined) return true;
  if (!ownFields) return bases.other || bases.classes.length === 0;
  return (
    unreadBase ||
    bases.constructibles.some((base) => !isSourceClass(base) && constructorKeepsKey(base, key))
  );
}

function declaredGetters(owner: ClassLikeDeclaration): ClassGetters {
  const known = DECLARED.get(owner);
  if (known !== undefined) return known;
  const bases = basesOf(owner);
  const entries: ClassGetters = {
    fields: new Set(),
    prototype: new Map(),
    computed: [],
    bases,
    unreadBase: unreadConstructionBase(owner, bases),
  };
  for (const member of owner.members) indexMember(entries, member);
  DECLARED.set(owner, entries);
  return entries;
}

/** The general base reader marks functions as other; a local function can still be proved. */
function unreadConstructionBase(owner: ClassLikeDeclaration, bases: Bases | undefined): boolean {
  if (bases?.other !== true) return false;
  if (bases.constructibles.length === bases.classes.length) return true;
  const base = extendsExpressionOf(owner);
  if (base === undefined) return true;
  const { values, unresolved } = candidatesOf(base);
  return unresolved || values.some((value) => !isConstructible(value));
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
