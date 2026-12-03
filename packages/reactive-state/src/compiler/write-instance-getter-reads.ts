import {
  type ClassElement,
  type ClassLikeDeclaration,
  type Expression,
  type GetAccessorDeclaration,
  type MethodDeclaration,
  type SetAccessorDeclaration,
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isPrivateIdentifier,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  type Node,
  type PropertyDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { candidatesOf } from './class-candidates.ts';
import { keyOf, thisOwner } from './class-member-entries.ts';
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
import { instanceFieldDeletions } from './write-instance-field-deletions.ts';
import { onlyInstanceGetter } from './write-instance-getter-dispatch.ts';
import { constructionReceivers, observedInstance } from './write-instance-receivers.ts';
import {
  isInstanceRead,
  isInstanceReceiver,
  type InstanceRead,
  type InstanceReceiver,
  type Source,
} from './write-origin-values.ts';

type AccessorSource = GetAccessorDeclaration | PropertyDeclaration;

/** Declared accessors and definite shadows do not depend on the individual construction site. */
interface ClassGetters {
  readonly fields: Set<string>;
  readonly privateGetters: Map<string, GetAccessorDeclaration>;
  readonly prototype: Map<string, AccessorSource | null>;
  readonly computed: AccessorSource[];
  readonly bases: Bases | undefined;
  readonly unreadBase: boolean;
}

interface GetterCandidates {
  readonly getters: readonly GetAccessorDeclaration[];
  readonly unread: boolean;
  readonly autoAccessors: readonly PropertyDeclaration[];
}

interface GetterMatches {
  readonly getters: Set<GetAccessorDeclaration>;
  unread: boolean;
  readonly autoAccessors: Set<PropertyDeclaration>;
}

interface GetterAnswer {
  readonly getter: GetAccessorDeclaration;
  readonly receiver: InstanceReceiver;
}

interface SiteGetters {
  readonly answers: readonly GetterAnswer[];
  readonly exclusive: boolean;
}

export interface GetterRead extends SiteGetters {
  readonly unread: boolean;
  readonly autoAccessors: readonly PropertyDeclaration[];
  readonly superReceiver?: InstanceReceiver;
}

const DECLARED = new WeakMap<ClassLikeDeclaration, ClassGetters>();
const SELECTED = new WeakMap<
  ClassLikeDeclaration,
  Map<string | undefined, readonly GetAccessorDeclaration[]>
>();
const PROTOTYPES = new WeakMap<ClassLikeDeclaration, Map<string | undefined, GetterCandidates>>();
type RemovedFields = ReadonlySet<string | undefined>;

interface FieldCheck {
  readonly immediate: boolean;
  readonly removed: RemovedFields;
}

/** A getter and its lexical arrows share this; an ordinary nested function binds its own. */
export function getterOwnsThis(at: Expression, answer: Node | undefined): boolean {
  return at.kind === SyntaxKind.ThisKeyword && getterScope(at, answer) !== undefined;
}

function getterScope(at: Expression, answer: Node | undefined): GetAccessorDeclaration | undefined {
  if (answer === undefined) return undefined;
  const owner = thisOwner(at);
  if (owner === undefined || !isGetAccessorDeclaration(owner)) return undefined;
  return owner === answer || (isArrowFunction(answer) && thisOwner(answer) === owner)
    ? owner
    : undefined;
}

/** Bind getter answers to the construction site at which their receiver was observed. */
export function instanceGetterRead(
  read: Expression,
  callees: Callees,
  actual: Source['receiver'],
  answer: Node | undefined,
): GetterRead | undefined {
  if (!isInstanceRead(read)) return undefined;
  const source = constantOrigin(read.expression);
  if (source === undefined) return undefined;
  if (isInstanceReceiver(actual)) {
    if (source.kind === SyntaxKind.SuperKeyword) {
      const inherited = instanceSuperGetters(read, answer);
      if (inherited === undefined) return undefined;
      const answers = inherited.getters.map((getter) => ({ getter, receiver: actual }));
      return {
        answers,
        unread: inherited.unread,
        autoAccessors: inherited.autoAccessors,
        superReceiver: actual,
        exclusive: true,
      };
    }
    if (getterOwnsThis(source, answer))
      return { ...getterAnswers(read, actual, callees), unread: false, autoAccessors: [] };
  }
  const { sites, unread, other } = constructionReceivers(source, callees);
  if (sites.length === 0) return undefined;
  const branches = sites.map((site) =>
    getterAnswers(read, observedInstance(read, site, source), callees),
  );
  return {
    answers: branches.flatMap((branch) => branch.answers),
    exclusive: !other && branches.every((branch) => branch.exclusive),
    unread,
    autoAccessors: [],
  };
}

/** A superclass read starts at the declaring getter's base prototype and preserves its current receiver. */
export function instanceSuperGetters(
  read: InstanceRead,
  answer: Node | undefined,
): GetterCandidates | undefined {
  if (unwrapped(read.expression).kind !== SyntaxKind.SuperKeyword) return undefined;
  const getter = getterScope(read.expression, answer);
  if (getter === undefined || isStatic(getter) || !isSourceClass(getter.parent)) return undefined;
  const { bases } = declaredGetters(getter.parent);
  const key = readKey(read);
  const found: GetterMatches = {
    getters: new Set(),
    unread: bases?.other === true,
    autoAccessors: new Set(),
  };
  const parents = bases?.classes ?? [];
  for (const base of parents) {
    const matches = prototypeGetters(base, key);
    for (const each of matches.getters) found.getters.add(each);
    found.unread ||= matches.unread;
    for (const each of matches.autoAccessors) found.autoAccessors.add(each);
  }
  return getterCandidates(found);
}

function readKey(read: InstanceRead): string | undefined {
  return isPropertyAccessExpression(read) ? keyOf(read.name) : constantKey(read.argumentExpression);
}

function getterAnswers(
  read: InstanceRead,
  receiver: InstanceReceiver,
  callees: Callees,
): SiteGetters {
  const getters = gettersFromConstruction(read, receiver, callees);
  return {
    answers: getters.map((getter) => ({ getter, receiver })),
    exclusive: onlyInstanceGetter(readKey(read), getters, receiver),
  };
}

function gettersFromConstruction(
  read: InstanceRead,
  { site, result, observation }: InstanceReceiver,
  callees: Callees,
): readonly GetAccessorDeclaration[] {
  const invocation = invocationsOf(site, callees)[0];
  if (invocation?.callee === undefined) return [];
  const { callee } = invocation;
  const classes = sourceClasses(callee, callees);
  if (isPropertyAccessExpression(read) && isPrivateIdentifier(read.name))
    return installedPrivateGetters(classes, keyOf(read.name));
  const key = readKey(read);
  const immediate = key !== undefined && Object.is(site, unwrapped(read.expression));
  const prototypeOwner = isCallExpression(site) ? site.arguments[2] : undefined;
  if (prototypeOwner === undefined)
    return classes.flatMap((owner) => {
      const removed = instanceFieldDeletions(owner, { site, result }, observation, key);
      return directGetters(owner, key, { immediate, removed });
    });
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
  return [...targets].flatMap((target) => {
    const removed = instanceFieldDeletions(target, { site, result }, observation, key);
    return alternateGetters(target, owners, key, { immediate, removed });
  });
}

/** Private accessors are installed by the actual constructor, independent of its public prototype. */
function installedPrivateGetters(
  classes: readonly ClassLikeDeclaration[],
  key: string | undefined,
): readonly GetAccessorDeclaration[] {
  if (key === undefined) return [];
  const found = new Set<GetAccessorDeclaration>();
  const seen = new Set<ClassLikeDeclaration>();
  const pending = [...classes];
  for (let owner = pending.pop(); owner !== undefined; owner = pending.pop()) {
    if (seen.has(owner)) continue;
    seen.add(owner);
    if (instanceFields(owner) === undefined) continue;
    const { privateGetters, bases } = declaredGetters(owner);
    const getter = privateGetters.get(key);
    if (getter !== undefined) found.add(getter);
    const inherited = bases?.classes ?? [];
    pending.push(...inherited);
  }
  return [...found];
}

function sourceClasses(value: Expression, callees: Callees): readonly ClassLikeDeclaration[] {
  const found = new Set(callees.classesOf(value));
  const written = constantOrigin(value);
  if (written !== undefined && isClassExpression(written)) found.add(written);
  return [...found];
}

/** An explicit newTarget supplies the prototype. Only the actual constructor installs fields. */
function alternateGetters(
  target: Constructible,
  owners: readonly ClassLikeDeclaration[],
  key: string | undefined,
  fields: FieldCheck,
): readonly GetAccessorDeclaration[] {
  if (!originalPrototypeMayRemain(target, key, fields)) return [];
  return owners.flatMap((owner) => {
    if (Object.is(target, owner)) return directGetters(owner, key, fields);
    const getters = selected(owner, key);
    return key === undefined
      ? getters.filter((getter) => originalPrototypeMayRemain(target, keyOf(getter.name), fields))
      : getters;
  });
}

function directGetters(
  owner: ClassLikeDeclaration,
  key: string | undefined,
  { immediate, removed }: FieldCheck,
): readonly GetAccessorDeclaration[] {
  const getters = selected(owner, key, removed);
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
  { immediate, removed }: FieldCheck,
): boolean {
  if (immediate && key !== undefined && constructorDefinitions(ctor).final.has(key)) return false;
  const seen = new Set<Constructible>();
  const pending = [ctor];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (seen.has(each)) continue;
    seen.add(each);
    if (!constructorKeepsKey(each, key, removed)) continue;
    if (!isSourceClass(each)) return true;
    const { bases, unreadBase } = declaredGetters(each);
    if (bases === undefined || unreadBase || bases.constructibles.length === 0) return true;
    pending.push(...bases.constructibles);
  }
  return false;
}

function constructorKeepsKey(
  ctor: Constructible,
  key: string | undefined,
  removed: RemovedFields,
): boolean {
  return (
    instanceFields(ctor) !== undefined &&
    (key === undefined || !hasOwnDefinition(ctor, key, removed))
  );
}

function hasOwnDefinition(ctor: Constructible, key: string, removed: RemovedFields): boolean {
  return (
    constructorDefinitions(ctor).permanent.has(key) ||
    (isSourceClass(ctor) &&
      declaredGetters(ctor).fields.has(key) &&
      !removed.has(key) &&
      !removed.has(undefined))
  );
}

function isSourceClass(ctor: Node): ctor is ClassLikeDeclaration {
  return isClassDeclaration(ctor) || isClassExpression(ctor);
}

function selected(
  owner: ClassLikeDeclaration,
  key: string | undefined,
  removed?: RemovedFields,
): readonly GetAccessorDeclaration[] {
  if (removed === undefined) return prototypeGetters(owner, key).getters;
  if (removed.size > 0) return selectGetters(owner, key, removed);
  const reads =
    SELECTED.get(owner) ?? new Map<string | undefined, readonly GetAccessorDeclaration[]>();
  const cached = reads.get(key);
  if (cached !== undefined) return cached;
  const getters = selectGetters(owner, key, removed);
  reads.set(key, getters);
  SELECTED.set(owner, reads);
  return getters;
}

function selectGetters(
  owner: ClassLikeDeclaration,
  key: string | undefined,
  removed: RemovedFields,
): readonly GetAccessorDeclaration[] {
  if (!originalPrototypeMayRemain(owner, key, { immediate: false, removed })) return [];
  return inheritedGetters(owner, key, removed).getters;
}

/** A base prototype may supply answers independently of which constructor ran. */
export function prototypeGetters(
  owner: ClassLikeDeclaration,
  key: string | undefined,
): GetterCandidates {
  const reads = PROTOTYPES.get(owner) ?? new Map<string | undefined, GetterCandidates>();
  const cached = reads.get(key);
  if (cached !== undefined) return cached;
  const getters = inheritedGetters(owner, key, undefined);
  reads.set(key, getters);
  PROTOTYPES.set(owner, reads);
  return getters;
}

interface Selection {
  readonly owner: ClassLikeDeclaration;
  readonly nearest?: AccessorSource | null | undefined;
}

/** Resolve a named prototype slot separately on each possible ancestry, past installed field shadows. */
function inheritedGetters(
  root: ClassLikeDeclaration,
  key: string | undefined,
  removed: RemovedFields | undefined,
): GetterCandidates {
  const found: GetterMatches = { getters: new Set(), unread: false, autoAccessors: new Set() };
  const seen = new Map<ClassLikeDeclaration, Set<Selection['nearest']>>();
  const pending: Selection[] = [{ owner: root }];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const { owner, nearest } = each;
    const visited = seen.get(owner) ?? new Set<Selection['nearest']>();
    if (visited.has(nearest)) continue;
    seen.set(owner, visited.add(nearest));
    pending.push(...getterBases(each, key, found, removed));
  }
  return getterCandidates(found);
}

function getterBases(
  { owner, nearest }: Selection,
  key: string | undefined,
  found: GetterMatches,
  removed: RemovedFields | undefined,
): readonly Selection[] {
  const entries = declaredGetters(owner);
  const { prototype, computed, bases } = entries;
  if (removed !== undefined && !constructorKeepsKey(owner, key, removed)) return [];
  const parents = bases?.classes ?? [];
  if (nearest === undefined) for (const getter of computed) retainAccessor(found, getter);
  if (key === undefined) {
    retainUnknownKey(owner, entries, found, removed);
    return parents.map((base) => ({ owner: base }));
  }
  const target = nearest === undefined ? prototype.get(key) : nearest;
  if (target === undefined && removed === undefined && bases?.other === true) found.unread = true;
  if (target !== null && target !== undefined && canFinishAt(entries, key, removed))
    retainAccessor(found, target);
  return parents.map((base) => ({ owner: base, nearest: target }));
}

function retainUnknownKey(
  owner: ClassLikeDeclaration,
  { prototype, bases }: ClassGetters,
  found: GetterMatches,
  removed: RemovedFields | undefined,
): void {
  if (removed === undefined && bases?.other === true) found.unread = true;
  for (const [name, getter] of prototype)
    if (getter !== null && (removed === undefined || !hasOwnDefinition(owner, name, removed)))
      retainAccessor(found, getter);
}

/** Auto-accessors read their stored instance value, without an authored getter body. */
function retainAccessor(found: GetterMatches, getter: AccessorSource): void {
  if (isGetAccessorDeclaration(getter)) found.getters.add(getter);
  else found.autoAccessors.add(getter);
}

function getterCandidates({ getters, unread, autoAccessors }: GetterMatches): GetterCandidates {
  return { getters: [...getters], unread, autoAccessors: [...autoAccessors] };
}

function canFinishAt(
  { bases, unreadBase }: ClassGetters,
  key: string,
  removed: RemovedFields | undefined,
): boolean {
  if (bases === undefined) return true;
  if (removed === undefined) return bases.other || bases.classes.length === 0;
  return (
    unreadBase ||
    bases.constructibles.some(
      (base) => !isSourceClass(base) && constructorKeepsKey(base, key, removed),
    )
  );
}

function declaredGetters(owner: ClassLikeDeclaration): ClassGetters {
  const known = DECLARED.get(owner);
  if (known !== undefined) return known;
  const bases = basesOf(owner);
  const entries: ClassGetters = {
    fields: new Set(),
    privateGetters: new Map(),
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
    indexProperty(entries, member);
    return;
  }
  if (
    !isMethodDeclaration(member) &&
    !isGetAccessorDeclaration(member) &&
    !isSetAccessorDeclaration(member)
  )
    return;
  if (member.body !== undefined) indexPrototype(entries, member);
}

function indexPrototype(
  entries: ClassGetters,
  member: GetAccessorDeclaration | MethodDeclaration | SetAccessorDeclaration,
): void {
  const key = keyOf(member.name);
  if (isPrivateIdentifier(member.name)) {
    if (key !== undefined && isGetAccessorDeclaration(member))
      entries.privateGetters.set(key, member);
    return;
  }
  if (key === undefined) {
    if (isGetAccessorDeclaration(member)) entries.computed.push(member);
  } else if (!isSetAccessorDeclaration(member) || !entries.prototype.has(key)) {
    entries.prototype.set(key, isGetAccessorDeclaration(member) ? member : null);
  }
}

/** Only public runtime auto-accessors install a prototype entry rather than an own field. */
function indexProperty(entries: ClassGetters, member: PropertyDeclaration): void {
  const modifiers = member.modifiers ?? [];
  if (
    modifiers.some(
      ({ kind }) => kind === SyntaxKind.DeclareKeyword || kind === SyntaxKind.AbstractKeyword,
    )
  )
    return;
  const key = keyOf(member.name);
  if (
    !isPrivateIdentifier(member.name) &&
    modifiers.some(({ kind }) => kind === SyntaxKind.AccessorKeyword)
  ) {
    if (key === undefined) entries.computed.push(member);
    else entries.prototype.set(key, member);
    return;
  }
  if (key !== undefined) entries.fields.add(key);
}
