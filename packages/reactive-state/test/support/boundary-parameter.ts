import {
  type FunctionDeclaration,
  isIdentifier,
  isObjectBindingPattern,
  isPropertySignatureDeclaration,
  isTypeLiteralNode,
  isTypeReferenceNode,
  isUnionTypeNode,
  type ObjectBindingPattern,
  type SourceFile,
  type TypeLiteralNode,
  type TypeNode,
} from 'typescript/ast';

import { compact, nameOf, stateKeyOf, unknownConstruct } from './boundary-syntax.ts';

/**
 * What a function component of a client module takes, read of its parameter's type as the printer
 * writes it (`emit-client-parameters.ts`, `emit-client-jsx.ts`, `print-boundary-handed.ts`): the
 * part or its maps, a state's input or value, elements, and the props of the component handed one
 * by one.
 */

/** What a member of a parameter holds, as its type says. */
type Member =
  | { readonly kind: 'element' | 'key' | 'props' | 'render' | 'states' }
  | { readonly kind: 'input' | 'value'; readonly key: string }
  | { readonly kind: 'part'; readonly takes: readonly string[] };

/** What a unit's parameter binds, and what it takes. */
export interface Parameter {
  /** The names a part is held by, which `stateOf`, `slotOf` and `useSites` are handed. */
  readonly parts: ReadonlySet<string>;
  /** The names of a parameter whose members are read by name (`inputs.input0`), with its members. */
  readonly holders: ReadonlyMap<string, ReadonlyMap<string, Member>>;
  /** The names the parameter binds a state's input to, each with the state's key. */
  readonly inputs: ReadonlyMap<string, string>;
  /** The name of a parameter that is the part or a narrower input of it, of a direct client. */
  readonly union: string | undefined;
  /** What it takes, each as a unit's `receives` spells it. */
  readonly takes: readonly string[];
  /** The members of none of the framework's types: the component's props, by the keys handed. */
  readonly keys: readonly string[];
}

/** What a unit's parameter is read in: the output's file and its tree. */
interface Place {
  readonly file: string;
  readonly sourceFile: SourceFile;
}

/** What a unit of no parameter takes: nothing. */
const NONE: Parameter = {
  holders: new Map(),
  inputs: new Map(),
  keys: [],
  parts: new Set(),
  takes: [],
  union: undefined,
};

/** What a unit handed the whole part takes. */
const WHOLE = ['props', 'slots', 'states'] as const;

/** The framework's and React's types a member may be of, white space left out. */
const FIXED: ReadonlyMap<string, Member> = new Map<string, Member>([
  ["()=>readonlyimport('react').ReactElement[]", { kind: 'render' }],
  ["ClientPartProps['part']['props']", { kind: 'props' }],
  ["ClientPartProps['part']['states']", { kind: 'states' }],
  ["import('react').ReactElement", { kind: 'element' }],
  ["import('react').ReactNode", { kind: 'element' }],
]);

/** What `member` adds to what a unit takes. */
function takenBy(member: Member): readonly string[] {
  switch (member.kind) {
    case 'input':
    case 'value': {
      return [`${member.kind}:${member.key}`];
    }
    case 'part': {
      return member.takes;
    }
    case 'key': {
      return [];
    }
    case 'element':
    case 'props':
    case 'render':
    case 'states': {
      return [member.kind];
    }
  }
}

/** Whether `member` is one of the part's maps. */
function isMap(member: Member): boolean {
  return member.kind === 'states' || member.kind === 'props';
}

/** How many of `members` are the part's maps. */
function mapsIn(members: ReadonlyMap<string, Member>): number {
  let maps = 0;
  for (const member of members.values()) {
    if (isMap(member)) maps += 1;
  }
  return maps;
}

/** What a unit takes of `members`. */
function takesOf(members: ReadonlyMap<string, Member>): readonly string[] {
  return [...members.values()].flatMap((member) => takenBy(member));
}

/** The keys of `members` that are none of the framework's types. */
function keysOf(members: ReadonlyMap<string, Member>): readonly string[] {
  return [...members].filter(([, member]) => member.kind === 'key').map(([key]) => key);
}

/** What a member of `type` holds. */
function memberOf(
  type: TypeNode | undefined,
  place: Place,
  at: TypeNode | TypeLiteralNode,
): Member {
  if (type === undefined) return unknownConstruct(place.file, at, 'a member of no type');
  const fixed = FIXED.get(compact(type, place.sourceFile));
  if (fixed !== undefined) return fixed;
  if (isTypeReferenceNode(type) && isIdentifier(type.typeName)) {
    if (type.typeName.text !== 'StateInput') return { kind: 'key' };
    const key = stateKeyOf(type.typeArguments?.[0]);
    return key === undefined
      ? unknownConstruct(place.file, type, 'a state input')
      : { key, kind: 'input' };
  }
  const key = stateKeyOf(type);
  if (key !== undefined) return { key, kind: 'value' };
  return isTypeLiteralNode(type) ? nestedPart(type, place) : { kind: 'key' };
}

/** A member typed as a part of the maps `type` names: `{ readonly states: … }`. */
function nestedPart(type: TypeLiteralNode, place: Place): Member {
  const members = membersOf(type, place);
  return members.size > 0 && mapsIn(members) === members.size
    ? { kind: 'part', takes: takesOf(members) }
    : unknownConstruct(place.file, type, 'a member of an object type');
}

/** Each member of `type`, by its name. */
function membersOf(type: TypeLiteralNode, place: Place): ReadonlyMap<string, Member> {
  const members = new Map<string, Member>();
  for (const member of type.members) {
    if (!isPropertySignatureDeclaration(member)) {
      return unknownConstruct(place.file, member, 'a member of a parameter');
    }
    const name = nameOf(member.name);
    if (name === undefined) return unknownConstruct(place.file, member, 'a member of a parameter');
    members.set(name, memberOf(member.type, place, type));
  }
  return members;
}

/** What `{ part }: ClientPartProps` binds, or `{}: ClientPartProps`: the whole part. */
function wholePart(pattern: ObjectBindingPattern, place: Place): Parameter {
  for (const element of pattern.elements) {
    if (element.propertyName !== undefined || nameOf(element.name) !== 'part') {
      unknownConstruct(place.file, element, 'a member of the part');
    }
  }
  return { ...NONE, parts: new Set(pattern.elements.length > 0 ? ['part'] : []), takes: WHOLE };
}

/** What a parameter destructured of `type` binds: `{ part }`, `{ input, children }`. */
function destructured(pattern: ObjectBindingPattern, type: TypeNode, place: Place): Parameter {
  if (compact(type, place.sourceFile) === 'ClientPartProps') return wholePart(pattern, place);
  if (!isTypeLiteralNode(type)) return unknownConstruct(place.file, type, 'a parameter type');
  const members = membersOf(type, place);
  const parts = new Set<string>();
  const inputs = new Map<string, string>();
  for (const element of pattern.elements) {
    const local = element.name;
    if (local === undefined || !isIdentifier(local)) {
      return unknownConstruct(place.file, element, 'a member of a parameter');
    }
    const member = members.get(nameOf(element.propertyName) ?? local.text);
    if (member === undefined || isMap(member)) {
      return unknownConstruct(place.file, element, 'a member of a parameter');
    }
    if (member.kind === 'input') inputs.set(local.text, member.key);
    else if (member.kind === 'part') parts.add(local.text);
  }
  return { ...NONE, inputs, keys: keysOf(members), parts, takes: takesOf(members) };
}

/** What a parameter named `name` of `type` binds: `part: { … }`, `inputs: { … }`, or a union. */
function held(name: string, type: TypeNode, place: Place): Parameter {
  if (isUnionTypeNode(type)) {
    const [whole, narrower, ...more] = type.types;
    if (
      whole === undefined ||
      narrower === undefined ||
      more.length > 0 ||
      compact(whole, place.sourceFile) !== 'ClientPartProps' ||
      !isTypeLiteralNode(narrower)
    ) {
      return unknownConstruct(place.file, type, 'a union of inputs');
    }
    nestedPart(narrower, place);
    return { ...NONE, takes: WHOLE, union: name };
  }
  if (!isTypeLiteralNode(type)) return unknownConstruct(place.file, type, 'a parameter type');
  const members = membersOf(type, place);
  return {
    ...NONE,
    holders: new Map([[name, members]]),
    keys: keysOf(members),
    parts: new Set(mapsIn(members) > 0 ? [name] : []),
    takes: takesOf(members),
  };
}

/** What the parameter of `declaration`, a unit, binds and takes. */
export function readParameter(declaration: FunctionDeclaration, place: Place): Parameter {
  const [parameter, ...more] = declaration.parameters;
  if (parameter === undefined) return NONE;
  if (more.length > 0) return unknownConstruct(place.file, declaration, 'a second parameter');
  const { name, type } = parameter;
  if (type === undefined) return unknownConstruct(place.file, parameter, 'a parameter of no type');
  if (isObjectBindingPattern(name)) return destructured(name, type, place);
  return isIdentifier(name)
    ? held(name.text, type, place)
    : unknownConstruct(place.file, parameter, 'a parameter');
}
