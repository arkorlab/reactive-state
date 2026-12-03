import {
  type ClassElement,
  type ClassLikeDeclaration,
  type GetAccessorDeclaration,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isPropertyDeclaration,
  isSetAccessorDeclaration,
  type MethodDeclaration,
  type Node,
  type PropertyDeclaration,
  type SetAccessorDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { keyOf, memberEntries } from './class-member-entries.ts';
import { methodUncertaintyOf } from './method-uncertainty.ts';

type Bodies = readonly Node[];
type Selector = string | undefined;
type PrototypeMember = MethodDeclaration | GetAccessorDeclaration | SetAccessorDeclaration;

interface PrototypeEntries {
  readonly named: ReadonlyMap<string, Bodies>;
  readonly computed: Bodies;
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
  const computed: Node[] = [];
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
    } else if (runtime && isMethodDeclaration(member)) computed.push(member);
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
  const selected =
    available.length > 0 && (key === undefined || known?.has(key) === false)
      ? [exact, available]
      : [exact];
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
const NO_SETTER: Bodies = [];
type SetterEntry = PrototypeMember | PropertyDeclaration;

function runtimeSetterEntry(member: ClassElement): member is SetterEntry {
  if (!isPrototypeMember(member) && !isPropertyDeclaration(member)) return false;
  const modifiers = member.modifiers;
  if (
    modifiers?.some(({ kind }) => {
      return (
        kind === SyntaxKind.StaticKeyword ||
        kind === SyntaxKind.DeclareKeyword ||
        kind === SyntaxKind.AbstractKeyword
      );
    }) === true
  )
    return false;
  return isPropertyDeclaration(member)
    ? modifiers?.some(({ kind }) => kind === SyntaxKind.AccessorKeyword) === true
    : member.body !== undefined;
}

function rememberSetter(member: SetterEntry, index: SetterIndex): void {
  const key = keyOf(member.name);
  const bodies = isSetAccessorDeclaration(member) ? [member] : NO_SETTER;
  if (key === undefined) {
    if (!isGetAccessorDeclaration(member)) index.computed.push({ member, bodies });
  } else if (isGetAccessorDeclaration(member)) {
    if (!index.named.has(key)) index.named.set(key, NO_SETTER);
  } else {
    index.named.set(key, bodies);
    index.positions.set(key, member.pos);
  }
}

/** A getter pairs with a preceding setter. Data methods and auto-accessors replace it. */
function indexSetters(declared: ClassLikeDeclaration): SetterIndex {
  const cached = SETTERS.get(declared);
  if (cached !== undefined) return cached;
  const result: SetterIndex = {
    named: new Map(),
    positions: new Map(),
    computed: [],
    choices: new Map(),
  };
  for (const member of declared.members)
    if (runtimeSetterEntry(member)) rememberSetter(member, result);
  SETTERS.set(declared, result);
  return result;
}

export function prototypeSetterChoices(
  declared: ClassLikeDeclaration,
  key: Selector,
): readonly (Bodies | undefined)[] {
  const { named, positions, computed, choices } = indexSetters(declared);
  const cached = choices.get(key);
  if (cached !== undefined) return cached;
  const exact = key === undefined ? undefined : named.get(key);
  const cutoff = key === undefined ? -1 : (positions.get(key) ?? -1);
  const result = [
    exact,
    ...computed.filter(({ member }) => member.pos > cutoff).map(({ bodies }) => bodies),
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
