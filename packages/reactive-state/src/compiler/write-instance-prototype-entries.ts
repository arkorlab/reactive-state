import {
  type ClassElement,
  type ClassLikeDeclaration,
  type GetAccessorDeclaration,
  isGetAccessorDeclaration,
  isMethodDeclaration,
  isSetAccessorDeclaration,
  type MethodDeclaration,
  type Node,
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
