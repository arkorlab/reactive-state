import {
  type ArrayLiteralExpression,
  type Expression,
  type CallExpression,
  isArrayLiteralExpression,
  isCallExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSetAccessorDeclaration,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  type Node,
  type ObjectLiteralElementLike,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { argumentArrayExposed } from './framed-array-selections.ts';
import { frameBindingOf } from './framed-bindings.ts';
import { constantInitializer } from './framed-sources.ts';
import { isIndex } from './local-write-paths.ts';
import type { Keys } from './write-declarations.ts';
import { type Callees, sameNode } from './write-handed-formals.ts';
import { isWild, SPREAD_KEY, spreadPath } from './write-handed-keys.ts';
import { maps, mappedPath } from './write-handed-mapped.ts';
import { answersReceiver } from './write-handed-natives.ts';
import { memberName, numberKey } from './write-member-names.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';

/**
 * Where a call of the language's puts what it is handed (`write-handed-climb.ts`): into another
 * argument it copies it into (`copiedInto`), and at which keys of what it answers (`answeredPath`).
 */

/** An argument a call of the language's copies what the walk reads into — `undefined` where this cannot read it — and the keys it lies at there. */
export interface Copied {
  readonly target: Expression | undefined;
  readonly path: Keys;
}

/** The language's `Reflect.set`, which sets on the receiver it is given, else on its target. */
const REFLECT_SET = 'Reflect.set';

/** How many arguments a `Reflect.set` that copies is given: a target, a key and a value, no receiver. */
const SET_ARGUMENTS = 3;

/** The language's functions that copy what they are handed into another argument, by the argument they copy from. */
type Copying = (path: Keys, key: string | undefined) => Keys | undefined;

/** What a source's own members are copied at: the keys it holds what the walk reads by; any, of it itself. */
const copiedOwn: Copying = (path) => spreadPath(path);

/** What a value handed at a key is put at: that key. */
const keyed: Copying = (path, key) => [key, ...path];

/** What a descriptor's `value` is put at: the key, past `value`; of a descriptor that is it, the key. */
const described: Copying = (path, key) => {
  const [member, ...rest] = path;
  if (path.length === 0) return [key];
  return member === 'value' || isWild(member) ? [key, ...rest] : undefined;
};

/** What descriptors by keys put: each descriptor's `value` at its key. */
const describedEach = (path: Keys): Keys | undefined => {
  const [key, member, ...rest] = path;
  if (path.length === 0) return [undefined];
  if (path.length === 1) return [key];
  return member === 'value' || isWild(member) ? [key, ...rest] : undefined;
};

/** The copying functions of the language, by their global paths and the position copied from: `Object.assign`'s, any source's. */
const COPYING: ReadonlyMap<string, Copying> = new Map([
  ['Object.assign#*', copiedOwn],
  ['Object.defineProperties#1', describedEach],
  ['Object.defineProperty#2', described],
  ['Reflect.defineProperty#2', described],
  ['Reflect.set#2', keyed],
]);

/**
 * Where `call`, of the language's, puts what the walk reads — handed it at `value`, where it lies at
 * `path` — into another argument it copies into: `Object.assign`'s target, at the keys a source
 * holds it by, of a source that is it at keys this cannot read; `Reflect.set`'s target, at the key
 * it names, where it sets plain data there (`setCopy`) — elsewhere none this can read;
 * `Object.defineProperty`'s and
 * `Reflect.defineProperty`'s, at that key, of the descriptor's `value`; `Object.defineProperties`',
 * at each key, of each descriptor's. `undefined` of another call, or of what it is handed as that
 * target.
 */
export function copiedInto(
  call: Node,
  value: Node,
  path: Keys,
  callees: Callees,
): Copied | undefined {
  if (!isCallExpression(call)) return undefined;
  const given: readonly Node[] = call.arguments;
  const [target, key] = call.arguments;
  if (target === undefined || sameNode(target, value) || isSpreadElement(target)) return undefined;
  const at = given.indexOf(value);
  const native = callees.nativePathOf(call.expression) ?? '';
  const position = native === 'Object.assign' ? '*' : String(at);
  const copied = COPYING.get(`${native}#${position}`)?.(path, keyOf(key));
  if (copied === undefined) return undefined;
  if (native !== REFLECT_SET) return { target, path: copied };
  // Elsewhere what `Reflect.set` is handed may reach code this cannot read: a setter, a receiver's trap.
  return { target: setCopy(call, callees) ? target : undefined, path: copied };
}

/**
 * Whether `Reflect.set`, as `call` writes it, puts what it is handed on its target as a plain data
 * member: given three arguments alone — no receiver, no spread — at a key written as text or a
 * number, or a `const` of one, other than `__proto__`, of a target with no setter under it
 * (`setterless`), where no code in sight may change `Object.prototype`, which a target inherits a
 * setter from (`nativeOpen`).
 */
function setCopy(call: CallExpression, callees: Callees): boolean {
  const given = call.arguments;
  if (given.length !== SET_ARGUMENTS || given.some((each) => isSpreadElement(each))) return false;
  if (callees.nativeOpen('Object')) return false;
  const [target, key] = given;
  const name = writtenKey(key);
  return name !== undefined && name !== '__proto__' && setterless(target, name, call);
}

/** The key `node` names as it is written: text or a number, or a `const` of one. */
function writtenKey(node: Expression | undefined): string | undefined {
  const at = node === undefined ? undefined : unwrapped(node);
  if (at === undefined || !isIdentifier(at)) return keyOf(at);
  return keyOf(constantInitializer(at));
}

/** The language's functions that set members of what they are handed first, and change nothing those held. */
const SETTING: ReadonlySet<string> = new Set([
  'Object.assign',
  'Object.defineProperties',
  'Object.defineProperty',
  'Object.setPrototypeOf',
  'Reflect.defineProperty',
  'Reflect.setPrototypeOf',
  REFLECT_SET,
]);

/**
 * Whether `call`, of the language's, sets members of `value` — what it is handed first — or its
 * prototype, and changes nothing a member of it held: `Object.assign(box, …)`, `Reflect.set(box,
 * …)`, a `defineProperty`.
 */
export function setsMembers(call: Node, value: Node, callees: Callees): boolean {
  if (!isCallExpression(call) || !sameNode(call.arguments[0], value)) return false;
  return SETTING.has(callees.nativePathOf(call.expression) ?? '');
}

/**
 * Whether `target`, what `call` sets on, has no setter under `key`: an object literal written there,
 * or one a whole `const` holds that no code may have handed on before `call` runs — before it, in
 * its own arguments, to a call, a spread, a container, a function that runs, in a loop around it
 * (`argumentArrayExposed`) — and that no other code gives a member under `key`, one under a key the
 * compile cannot read, or a prototype; itself declaring no accessor under `key`, no `__proto__`, no
 * spread and no key the compile cannot read.
 */
function setterless(target: Expression | undefined, key: string, call: CallExpression): boolean {
  if (target === undefined) return false;
  let at = unwrapped(target);
  if (isIdentifier(at)) {
    const held = constantInitializer(at);
    const selected = frameBindingOf(at);
    // A whole `const` alias alone, not a part a pattern takes of it.
    if (held === undefined || selected === undefined || selected.keys.length > 0) return false;
    if (prototypesGiven(at).length > 0) return false;
    // Code it was handed to — `install(proto)`, an argument of this call too — may have given it a
    // setter no write of it shows.
    const exposed = argumentArrayExposed(target, new Set([selected.binding]), undefined, {
      reached: true,
      through: call.end,
    });
    if (exposed) return false;
    // What `call` itself gives it under the key is the data it sets.
    const given = membersGiven(at, call).every(({ path }) => {
      const [first] = path;
      return first !== undefined && first !== key && first !== '__proto__';
    });
    if (!given) return false;
    at = unwrapped(held);
  }
  return isObjectLiteralExpression(at) && at.properties.every((member) => plainMember(member, key));
}

/** Whether `member`, of an object literal, may be no setter under `key`: none of a spread, `__proto__` or a key the compile cannot read. */
function plainMember(member: ObjectLiteralElementLike, key: string): boolean {
  if (isSpreadAssignment(member)) return false;
  const name = memberName(member.name);
  if (name === undefined || name === '__proto__') return false;
  return name !== key || (!isGetAccessorDeclaration(member) && !isSetAccessorDeclaration(member));
}

/**
 * The key `node` names, where it is written as text or a number: a number as JavaScript keys it,
 * read as a member's name is (`numberKey`), `'16'` of `0x10`; none of another, a `BigInt` too.
 */
function keyOf(node: Expression | undefined): string | undefined {
  const at = node === undefined ? undefined : unwrapped(node);
  if (at === undefined) return undefined;
  if (isNumericLiteral(at)) return numberKey(at);
  return isStringLiteral(at) || isNoSubstitutionTemplateLiteral(at) ? at.text : undefined;
}

/** Where a call of the language's answers what it is handed first — lying at `path` of it — and none of the others. */
type Answering = (path: Keys, key: string | undefined) => Keys | undefined;

/** The language's functions that answer a boolean, which holds none of what they are handed. */
const TELLING: ReadonlySet<string> = new Set(['Reflect.defineProperty', REFLECT_SET]);

/** The containers whose `Reflect.construct` keeps the elements or entries their argument list hands. */
const CONSTRUCTED_CONTAINERS: ReadonlySet<string> = new Set([
  'Map',
  'Object',
  'Set',
  'WeakMap',
  'WeakSet',
]);

/** The language's functions whose answer holds what the mapper they are handed second answers, run with what they are handed third as `this`. */
const MAPPING: ReadonlySet<string> = new Set(['Array.from', 'Array.fromAsync']);

/** A literal key handed directly to fromEntries is converted to a property name instead of stored. */
export function fromEntriesKey(
  pair: ArrayLiteralExpression,
  element: Node,
  callees: Callees,
): string | undefined {
  if (!sameNode(pair.elements[0], element) || !isArrayLiteralExpression(pair.parent))
    return undefined;
  const call = pair.parent.parent;
  return isCallExpression(call) &&
    call.arguments[0] === pair.parent &&
    callees.nativePathOf(call.expression) === 'Object.fromEntries'
    ? '0'
    : undefined;
}

/** The language's functions whose answer holds what they are handed elsewhere than it lies, by their global paths. */
const ANSWERING: ReadonlyMap<string, Answering> = new Map<string, Answering>([
  // An entry's second element.
  ['Object.entries', (path) => [undefined, '1', ...path.slice(1)]],
  // What an entry's second element holds, at a key this cannot read; its first, a key, is text.
  ['Object.fromEntries', (path) => (path[1] === '0' ? undefined : [SPREAD_KEY, ...path.slice(2)])],
  // A member's descriptor, at `value`.
  ['Object.getOwnPropertyDescriptor', (path, key) => taken(path, key, 'value')],
  ['Object.getOwnPropertyDescriptors', (path) => [path[0], 'value', ...path.slice(1)]],
  // A group's member, of what it groups.
  ['Object.groupBy', (path) => [SPREAD_KEY, undefined, ...path.slice(1)]],
  // A value of what it is handed, at an element this cannot read.
  ['Object.values', (path) => [undefined, ...path.slice(1)]],
  // Each element's settled result, which holds what the element holds at `value` or `reason`.
  ['Promise.allSettled', (path) => settledPath(path)],
  // The one element that settles first, which holds what it holds at its own path, not its index.
  ['Promise.any', (path) => path.slice(1)],
  ['Promise.race', (path) => path.slice(1)],
  // A member it reads off it.
  ['Reflect.get', (path, key) => taken(path, key)],
  ['Reflect.getOwnPropertyDescriptor', (path, key) => taken(path, key, 'value')],
]);

/**
 * Where a settled result holds what the list element at the head of `path` holds: past a member it
 * keeps it at — a fulfilled result's `value`, a rejected one's `reason`, so one the walk cannot
 * name; the list itself, as it is.
 */
function settledPath(path: Keys): Keys {
  if (path.length === 0) return path;
  const [element, ...within] = path;
  return [element, undefined, ...within];
}

/** What holds a member read off a value by `key` — the member the walk reads lies at — past `within`. */
function taken(path: Keys, key: string | undefined, within?: string): Keys | undefined {
  const [first, ...rest] = path;
  // Of the value itself, what it holds at the key is a part of it.
  if (path.length === 0) return within === undefined ? [] : [within];
  if (key !== undefined && first !== key && !isWild(first)) return undefined;
  return within === undefined ? rest : [within, ...rest];
}

/** `key` where it names an element, else none this can read. */
function indexOf(key: string | undefined): string | undefined {
  return key !== undefined && isIndex(key) ? key : undefined;
}

/**
 * The keys at which what `call`, of the language's, answers holds what the walk reads, handed it at
 * `value` and lying at `path` of it: past the values, the entries, the elements, the descriptors or
 * the groups it answers of what it is handed first (`ANSWERING`) — and at an element, the `thisArg`
 * a mapper may answer (`mappedThis`); what `Array.of` is handed, at its place; what
 * `Object.create`'s descriptors define, each `value` at its key, as `Object.defineProperties` puts
 * it; what a copy answers, as it is put there (`copiedInto`); else as it lies — `Object.create`'s
 * prototype too, which what it answers inherits and answers again, read as it. `undefined` where
 * what it answers holds none of it.
 */
export function answeredPath(
  call: Node,
  value: Node,
  path: Keys,
  callees: Callees,
): Keys | undefined {
  if (!isCallExpression(call)) return path;
  const native = callees.nativePathOf(call.expression) ?? '';
  const given: readonly Node[] = call.arguments;
  const at = given.indexOf(value);
  if (native === 'Array.of') return [String(at), ...path];
  if (native === 'Reflect.construct') return constructedPath(call, path, callees);
  if (TELLING.has(native)) return undefined;
  if (native === 'Object.create' && at === 1) return describedEach(path) ?? path;
  if (MAPPING.has(native)) return copiedArrayPath(call, value, path, callees);
  const answering = ANSWERING.get(native);
  if (answering === undefined) return copiedInto(call, value, path, callees)?.path ?? path;
  return at === 0 ? answering(path, keyOf(call.arguments[1])) : undefined;
}

/** The source entry or mapper receiver kept in an array copied by Array.from or Array.fromAsync. */
function copiedArrayPath(
  call: CallExpression,
  value: Node,
  path: Keys,
  callees: Callees,
): Keys | undefined {
  if (!sameNode(call.arguments[0], value))
    return mappedThis(call, value, callees) ? [undefined, ...path] : undefined;
  if (absentArrayLikeIndex(call, path, callees)) return undefined;
  const [, mapper] = call.arguments;
  const rest = maps(mapper) ? mappedPath(mapper, path.slice(1), callees) : path.slice(1);
  return rest === undefined ? undefined : [indexOf(path[0]), ...rest];
}

/** A plain array-like literal supplies only its indexed entries to the native copying methods. */
function absentArrayLikeIndex(call: CallExpression, path: Keys, callees: Callees): boolean {
  const [key] = path;
  const first = call.arguments[0];
  if (first === undefined || key === undefined || isWild(key) || isIndex(key)) return false;
  const source = unwrapped(first);
  return (
    isObjectLiteralExpression(source) &&
    !callees.nativeOpen('Object') &&
    source.properties.every((property) => {
      if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property)) return false;
      const name = memberName(property.name);
      return name !== undefined && name !== '__proto__';
    })
  );
}

/** Where `Reflect.construct` puts what its argument list holds inside the instance it makes. */
function constructedPath(call: CallExpression, path: Keys, callees: Callees): Keys {
  const [made] = call.arguments;
  const target =
    made === undefined || isSpreadElement(made) ? undefined : callees.nativePathOf(made);
  if (target === 'Array') return [undefined, ...path.slice(1)];
  return target !== undefined && CONSTRUCTED_CONTAINERS.has(target) ? path.slice(1) : [];
}

/**
 * Whether `value`, what a call of the language's `native` is handed, is the `thisArg` it runs its
 * mapper with, which may answer it, or a part of it, into an element (`answersReceiver`).
 */
function mappedThis(call: CallExpression, value: Node, callees: Callees): boolean {
  const [, mapper, thisArg] = call.arguments;
  if (mapper === undefined || !sameNode(thisArg, value)) return false;
  return answersReceiver(callees.functionsOf(mapper, []));
}
