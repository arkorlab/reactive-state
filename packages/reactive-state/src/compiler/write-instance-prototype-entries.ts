import {
  type ClassElement,
  type ClassLikeDeclaration,
  type Expression,
  type GetAccessorDeclaration,
  isGetAccessorDeclaration,
  isClassDeclaration,
  isComputedPropertyName,
  isPrivateIdentifier,
  isClassExpression,
  isElementAccessExpression,
  isExpressionWithTypeArguments,
  isMethodDeclaration,
  isPropertyAccessExpression,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  type MethodDeclaration,
  type Node,
  type PropertyDeclaration,
  type SetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { candidatesOf } from './class-candidates.ts';
import { keyOf, memberEntries } from './class-member-entries.ts';
import { constantKey, frameMemberName } from './framed-bindings.ts';
import { methodUncertaintyOf } from './method-uncertainty.ts';

interface HelperBases {
  readonly classes: readonly ClassLikeDeclaration[];
  readonly other: boolean;
}

const HELPER_BASES = new WeakMap<ClassLikeDeclaration, HelperBases>();

/** Every source base of this class, with any unread ancestry left possible. */
export function helperBases(declared: ClassLikeDeclaration): HelperBases {
  const known = HELPER_BASES.get(declared);
  if (known !== undefined) return known;
  const clause = declared.heritageClauses?.find(({ token }) => token === SyntaxKind.ExtendsKeyword);
  const [base] = clause?.types ?? [];
  const candidates =
    base !== undefined && isExpressionWithTypeArguments(base)
      ? candidatesOf(base.expression)
      : undefined;
  const classes =
    candidates?.values.filter((value) => isClassDeclaration(value) || isClassExpression(value)) ??
    [];
  const other =
    base !== undefined &&
    (candidates === undefined ||
      candidates.unresolved ||
      classes.length !== candidates.values.length);
  const result = { classes, other };
  HELPER_BASES.set(declared, result);
  return result;
}

type Bodies = readonly Node[];
type Selector = string | undefined;
type PrototypeMember = MethodDeclaration | GetAccessorDeclaration | SetAccessorDeclaration;

interface PrototypeEntries {
  readonly named: ReadonlyMap<string, Bodies>;
  readonly computed: readonly PrototypeMember[];
  readonly positions: ReadonlyMap<string, number>;
  readonly known: ReadonlySet<string> | undefined;
  readonly choices: Map<Selector, readonly (Bodies | undefined)[]>;
}

const OWN_METHODS = new WeakMap<ClassLikeDeclaration, PrototypeEntries>();

export function isPrototypeMember(member: ClassElement): member is PrototypeMember {
  return (
    isMethodDeclaration(member) ||
    isGetAccessorDeclaration(member) ||
    isSetAccessorDeclaration(member)
  );
}

/** A sentinel distinguishes an absent prototype entry from a written non-callable shadow. */
function ownPrototypeEntries(declared: ClassLikeDeclaration): PrototypeEntries {
  const cached = OWN_METHODS.get(declared);
  if (cached !== undefined) return cached;
  const methods = new Map<string, Node | Bodies>();
  const computed: PrototypeMember[] = [];
  const positions = new Map<string, number>();
  for (const member of declared.members) {
    if (!isPrototypeMember(member)) continue;
    const runtime =
      member.body !== undefined &&
      member.modifiers?.some(({ kind }) => kind === SyntaxKind.StaticKeyword) !== true;
    const key = keyOf(member.name);
    if (key !== undefined) {
      methods.set(key, declared);
      if (runtime) positions.set(key, member.pos);
    } else if (runtime) computed.push(member);
  }
  const selectors = [...methods.keys()];
  memberEntries(declared, methods, { statics: false, fields: false });
  const named = new Map<string, Bodies>();
  for (const key of selectors) {
    const selected = methods.get(key);
    if (selected !== declared) named.set(key, entryBodies(selected));
  }
  const found = {
    named,
    computed,
    positions,
    known: methodUncertaintyOf(methods)?.known,
    choices: new Map(),
  };
  OWN_METHODS.set(declared, found);
  return found;
}

/** A written computed method can supply a name which a later named entry has not fixed. */
export function prototypeChoices(
  declared: ClassLikeDeclaration,
  key: Selector,
): readonly (Bodies | undefined)[] {
  const { named, computed, positions, known, choices } = ownPrototypeEntries(declared);
  const cached = choices.get(key);
  if (cached !== undefined) return cached;
  const exact = key === undefined ? undefined : named.get(key);
  const position = key === undefined ? undefined : positions.get(key);
  const available = position === undefined ? computed : computed.filter((fn) => fn.pos > position);
  const selected: (Bodies | undefined)[] = [exact];
  if (available.length > 0 && (key === undefined || known?.has(key) === false)) {
    const methods = available.filter((member) => isMethodDeclaration(member));
    if (methods.length > 0) selected.push(methods);
    if (methods.length < available.length) selected.push([]);
  }
  choices.set(key, selected);
  return selected;
}

function entryBodies(selected: Node | Bodies | undefined): Bodies {
  if (selected === undefined) return [];
  return 'kind' in selected ? [selected] : selected;
}

/** A private name chooses its own prototype entry independently of public computed keys. */
export function namedPrototypeBodies(
  declared: ClassLikeDeclaration,
  key: string,
): Bodies | undefined {
  return ownPrototypeEntries(declared).named.get(key);
}

interface SetterIndex {
  readonly named: Map<string, Bodies>;
  readonly positions: Map<string, number>;
  readonly computed: { readonly member: Node; readonly bodies: Bodies }[];
  readonly choices: Map<Selector, readonly (Bodies | undefined)[]>;
}

const SETTERS = new WeakMap<ClassLikeDeclaration, SetterIndex>();
const STATIC_SETTERS = new WeakMap<ClassLikeDeclaration, SetterIndex>();
const DATA_METHOD: Bodies = [];
const AUTO_ACCESSOR: Bodies = [];
/** This accessor blocks a raw write without invoking a source setter. */
export const GETTER_ONLY: Bodies = [];
type SetterEntry = PrototypeMember | PropertyDeclaration;

function runtimeSetterEntry(member: ClassElement, statics: boolean): member is SetterEntry {
  if (!isPrototypeMember(member) && !isPropertyDeclaration(member)) return false;
  const modifiers = member.modifiers;
  if (
    (modifiers?.some(({ kind }) => kind === SyntaxKind.StaticKeyword) === true) !== statics ||
    modifiers?.some(
      ({ kind }) => kind === SyntaxKind.DeclareKeyword || kind === SyntaxKind.AbstractKeyword,
    ) === true
  )
    return false;
  return isPropertyDeclaration(member)
    ? statics || modifiers?.some(({ kind }) => kind === SyntaxKind.AccessorKeyword) === true
    : member.body !== undefined;
}

function setterEntry(member: SetterEntry): Bodies {
  if (isSetAccessorDeclaration(member)) return [member];
  if (isGetAccessorDeclaration(member)) return GETTER_ONLY;
  return isPropertyDeclaration(member) &&
    member.modifiers?.some(({ kind }) => kind === SyntaxKind.AccessorKeyword) === true
    ? AUTO_ACCESSOR
    : DATA_METHOD;
}

function rememberSetter(member: SetterEntry, index: SetterIndex): void {
  const key = keyOf(member.name);
  const bodies = setterEntry(member);
  if (key === undefined) {
    index.computed.push({ member, bodies });
  } else if (isGetAccessorDeclaration(member)) {
    const previous = index.named.get(key);
    if (previous === undefined || previous === DATA_METHOD) index.named.set(key, GETTER_ONLY);
  } else {
    index.named.set(key, bodies);
    index.positions.set(key, index.computed.length);
  }
}

/** A getter pairs with a preceding setter. Data methods and auto-accessors replace it. */
function indexSetters(declared: ClassLikeDeclaration, statics = false): SetterIndex {
  const cache = statics ? STATIC_SETTERS : SETTERS;
  const cached = cache.get(declared);
  if (cached !== undefined) return cached;
  const result: SetterIndex = {
    named: new Map(),
    positions: new Map(),
    computed: [],
    choices: new Map(),
  };
  const fields: PropertyDeclaration[] = [];
  for (const member of declared.members) {
    if (!runtimeSetterEntry(member, statics)) continue;
    if (statics && isPropertyDeclaration(member)) fields.push(member);
    else rememberSetter(member, result);
  }
  // Static fields install after the class has installed its methods and accessors.
  for (const field of fields) rememberSetter(field, result);
  cache.set(declared, result);
  return result;
}

export function prototypeSetterChoices(
  declared: ClassLikeDeclaration,
  key: Selector,
): readonly (Bodies | undefined)[] {
  return setterChoices(indexSetters(declared), key);
}

function setterChoices(index: SetterIndex, key: Selector): readonly (Bodies | undefined)[] {
  const { named, positions, computed, choices } = index;
  const cached = choices.get(key);
  if (cached !== undefined) return cached;
  const exact = key === undefined ? undefined : named.get(key);
  const cutoff = key === undefined ? 0 : (positions.get(key) ?? 0);
  const result = [
    exact,
    ...computed
      .slice(cutoff)
      .filter(({ member }) => !isGetAccessorDeclaration(member) || (exact?.length ?? 0) === 0)
      .map(({ bodies }) => bodies),
  ];
  choices.set(key, result);
  return result;
}

export function namedPrototypeSetter(
  declared: ClassLikeDeclaration,
  key: string,
): Bodies | undefined {
  return indexSetters(declared).named.get(key);
}

export interface SetterLookup {
  readonly bodies: Bodies;
  readonly handled: boolean;
}

export function lexicalSetters(home: ClassLikeDeclaration, key: Selector): SetterLookup {
  return inheritedSetters(helperBases(home), key, new Set([home]));
}

const PUBLIC_SELECTORS = new WeakMap<ClassLikeDeclaration, readonly Selector[]>();

/** A computed call can select any written public key or a still-unread computed declaration. */
export function publicSelectors(root: ClassLikeDeclaration): readonly Selector[] {
  const cached = PUBLIC_SELECTORS.get(root);
  if (cached !== undefined) return cached;
  const found = new Set<Selector>([undefined]);
  const pending = [root];
  const seen = new Set<ClassLikeDeclaration>();
  for (let declared = pending.pop(); declared !== undefined; declared = pending.pop()) {
    if (seen.has(declared)) continue;
    seen.add(declared);
    for (const member of declared.members) {
      if (
        (!isPrototypeMember(member) && !isPropertyDeclaration(member)) ||
        isPrivateIdentifier(member.name) ||
        member.modifiers?.some(({ kind }) => kind === SyntaxKind.StaticKeyword) === true
      )
        continue;
      const { name } = member;
      found.add(isComputedPropertyName(name) ? constantKey(name.expression) : keyOf(name));
    }
    pending.push(...helperBases(declared).classes);
  }
  const keys = [...found];
  PUBLIC_SELECTORS.set(root, keys);
  return keys;
}

/** An explicit source class prototype is the lookup object, independent of the receiver's fields. */
export function reflectedPrototypeSetters(
  target: Expression,
  key: Selector,
): SetterLookup | undefined {
  if (
    (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) ||
    frameMemberName(target) !== 'prototype'
  )
    return undefined;
  const { values, unresolved } = candidatesOf(target.expression);
  const classes = values.filter((value) => isClassDeclaration(value) || isClassExpression(value));
  const lookup = { classes, other: unresolved || classes.length !== values.length };
  if (key !== undefined) return inheritedSetters(lookup, key);
  const keys = new Set(classes.flatMap((declared) => publicSelectors(declared)));
  const bodies = new Set<Node>();
  for (const name of keys) {
    const selected = inheritedSetters(lookup, name);
    for (const body of selected.bodies) bodies.add(body);
  }
  return { bodies: [...bodies], handled: false };
}

interface IndexedSetters extends SetterLookup {
  /** An unread base or a native auto-accessor may store into a backing slot. */
  readonly opaqueStore: boolean;
}

const STATIC_LOOKUPS = new WeakMap<ClassLikeDeclaration, Map<Selector, IndexedSetters>>();

/** A reflected data assignment cannot update an accessor defined on the receiver itself. */
export function ownsStaticAccessor(receiver: ClassLikeDeclaration, key: string): boolean {
  return setterChoices(indexSetters(receiver, true), key).every(
    (entry) => entry !== undefined && entry !== DATA_METHOD,
  );
}

/** Select the setter on the class used for lookup, which can differ from the receiver. */
export function staticSetters(declared: ClassLikeDeclaration, key: Selector): IndexedSetters {
  const cache = STATIC_LOOKUPS.get(declared) ?? new Map<Selector, IndexedSetters>();
  const result =
    cache.get(key) ?? inheritedSetters({ classes: [declared], other: false }, key, new Set(), true);
  STATIC_LOOKUPS.set(declared, cache.set(key, result));
  return result;
}

function inheritedSetters(
  start: HelperBases,
  key: Selector,
  seen = new Set<ClassLikeDeclaration>(),
  statics = false,
): IndexedSetters {
  const pending = [...start.classes];
  const bodies = new Set<Node>();
  let other = start.other;
  let accessor = false;
  let opaqueStore = start.other;
  for (let declared = pending.pop(); declared !== undefined; declared = pending.pop()) {
    if (seen.has(declared)) continue;
    seen.add(declared);
    const choices = setterChoices(indexSetters(declared, statics), key);
    for (const choice of choices) {
      if (choice === undefined) {
        const bases = helperBases(declared);
        other ||= bases.other || bases.classes.length === 0;
        opaqueStore ||= bases.other;
        pending.push(...bases.classes);
      } else {
        opaqueStore ||= choice === AUTO_ACCESSOR;
        accessor ||= choice.length > 0 || choice === GETTER_ONLY;
        other ||= choice.length === 0 && choice !== GETTER_ONLY;
        for (const fn of choice) bodies.add(fn);
      }
    }
  }
  return { bodies: [...bodies], handled: !other && accessor, opaqueStore };
}
