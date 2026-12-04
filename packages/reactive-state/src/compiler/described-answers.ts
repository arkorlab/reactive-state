import {
  type Expression,
  isCallExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  type Node,
  type ObjectLiteralElementLike,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedDescriptorDataCandidates } from './framed-descriptor-entries.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { gettersOf, returnsOf, withSelf } from './getter-answers.ts';
import { cutWalk } from './returned-answers.ts';
import { keyName, memberName } from './write-member-names.ts';
import { ANY, entered, isItself, left, type Path } from './write-paths.ts';
import { directlyCopied, shadowsPrototype } from './write-prototype-results.ts';

/**
 * What the language's functions that make or read an object's members by their descriptors answer
 * of what they are given, where a write lands in the answer (`language-answers.ts`): what
 * `Object.create` makes — a member of the prototype, read through it, and one its descriptors give,
 * their `value` — what `Object.defineProperty` and `Object.defineProperties` answer, the object they
 * are handed with a member a descriptor gives it; and the descriptors
 * `Object.getOwnPropertyDescriptors` and `Object.getOwnPropertyDescriptor` answer, whose `value` is
 * the member of what they are handed. A getter a descriptor gives answers, of `this`, what the
 * function answers (`self`), which it is a getter of (`withSelf`).
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** The key a value's prototype is read by, as `Object.getPrototypeOf` reads it. */
const PROTOTYPE = '__proto__';

/** The function of the language's that defines members of what it is handed by their descriptors. */
const DEFINING_MANY = 'Object.defineProperties';

/** The language's functions of descriptors and of prototypes whose answers are read here. */
export const DESCRIBING: ReadonlySet<string> = new Set([
  DEFINING_MANY,
  'Object.create',
  'Object.defineProperty',
  'Object.getOwnPropertyDescriptor',
  'Object.getOwnPropertyDescriptors',
  'Object.getPrototypeOf',
  'Object.setPrototypeOf',
  'Reflect.getOwnPropertyDescriptor',
  'Reflect.getPrototypeOf',
]);

/**
 * What the getter `descriptor` gives answers where `path` lands in it (`gettersOf`), of `this`, what
 * it is a getter of (`self`).
 */
function gottenBy<Reach>(
  descriptor: Expression,
  self: Expression,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  return gettersOf(descriptor).flatMap((getter) =>
    withSelf(getter, self, () => returnsOf(getter).flatMap((answer) => parts(answer, path))),
  );
}

/** `path`, of a value whose members `keys`, outermost first, the code reads in turn (`entered`). */
function enteredThrough(keys: readonly string[], path: Path): Path {
  let reached = path;
  for (const key of keys.toReversed()) {
    reached = entered(key, reached);
  }
  return reached;
}

/**
 * What a descriptor (`descriptor`) holds as its `value` where the call that reads it (`point`) does,
 * where `within` lands in that: of a name of the frame's, what it holds as the code leaves it at the
 * call (`framedHeldValues`) — an assignment before the call replaces what came before it, and one
 * after holds nothing the call read; of anything else, its `value` as the walk reads it. The value
 * is the member itself, reached as `within` says of it.
 */
function valueAt<Reach>(
  descriptor: Expression,
  within: Path,
  parts: Parts<Reach>,
  point: Expression,
): readonly Reach[] {
  const at = unwrapped(descriptor);
  const held = isIdentifier(at) ? framedHeldValues(at, ['value'], point) : undefined;
  if (held === undefined) {
    return parts(descriptor, entered('value', within));
  }
  const values = held.initial === undefined ? held.held : [held.initial, ...held.held];
  return values.flatMap(({ keys, value }) => parts(value, enteredThrough(keys, within)));
}

/**
 * The descriptors of `key` (any, of `ANY`) a map written there gives, of one of plain members —
 * each a value under a name the code spells, none a prototype; none of another map.
 */
function plainDescriptors(descriptors: Expression, key: string): readonly Expression[] | undefined {
  const literal = unwrapped(descriptors);
  if (!isObjectLiteralExpression(literal)) {
    return undefined;
  }
  const found: Expression[] = [];
  for (const member of literal.properties) {
    const descriptor = heldDescriptor(member);
    const named =
      descriptor === undefined || isSpreadAssignment(member) ? undefined : memberName(member.name);
    if (descriptor === undefined || named === undefined || named === PROTOTYPE) {
      return undefined;
    }
    if (key === ANY || named === key) {
      found.push(descriptor);
    }
  }
  return found;
}

/** The descriptor a plain member of a map holds: the value written there, or the name it holds. */
function heldDescriptor(member: ObjectLiteralElementLike): Expression | undefined {
  if (isPropertyAssignment(member)) {
    return member.initializer;
  }
  return isShorthandPropertyAssignment(member) && isIdentifier(member.name)
    ? member.name
    : undefined;
}

/**
 * What `descriptors`, each a member's by its key, give an object (`self`, the call that makes or
 * defines it) where `path` lands: a `value` — of a plain map's, as each descriptor holds it at the
 * call (`valueAt`) — and what a getter of a literal's answers (`gottenBy`), of descriptors written
 * there.
 */
function givenBy<Reach>(
  descriptors: Expression,
  path: Path,
  parts: Parts<Reach>,
  self: Expression,
): readonly Reach[] {
  const [key = ANY] = path.keys;
  const within = left(path);
  const shown = plainDescriptors(descriptors, key);
  const values =
    shown === undefined
      ? parts(descriptors, entered(key, entered('value', within)))
      : shown.flatMap((descriptor) => valueAt(descriptor, within, parts, self));
  const literal = unwrapped(descriptors);
  if (!isObjectLiteralExpression(literal)) {
    return values;
  }
  const gotten = literal.properties.flatMap((member) => {
    if (!isPropertyAssignment(member)) {
      return [];
    }
    const named = memberName(member.name);
    return named === undefined || key === ANY || named === key
      ? gottenBy(member.initializer, self, within, parts)
      : [];
  });
  return [...values, ...gotten];
}

/**
 * What a call of a function of `DESCRIBING` (`global`, `call`) answers of what it is given (`given`):
 * of `Object.getPrototypeOf`, the prototype of what it is handed (`PROTOTYPE`) — of `Object.create`'s,
 * the one it was handed; of `Object.setPrototypeOf`, what it is handed, as it is, and the prototype it
 * installs, as `Object.create`'s.
 */
export function describedOf<Reach>(
  global: string,
  {
    call,
    given,
  }: { readonly call: Expression; readonly given: readonly [Expression, ...Expression[]] },
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const [first, second] = given;
  switch (global) {
    case 'Object.create': {
      return createdOf(given, path, parts, call);
    }
    case DEFINING_MANY:
    case 'Object.defineProperty': {
      return definedOf(global, { call, given }, path, parts);
    }
    case 'Object.getPrototypeOf':
    case 'Reflect.getPrototypeOf': {
      // What it is handed it reads, not settles: its own, the prototype reached as the answer is.
      return parts(first, entered(PROTOTYPE, path));
    }
    case 'Object.setPrototypeOf': {
      // None of the prototype where a spread copies the target's own members, or a member the
      // target's literal holds of its own hides it (`write-prototype-results.ts`).
      const [key] = path.keys;
      const hidden =
        isCallExpression(call) &&
        (directlyCopied(call) || shadowsPrototype(call, first, key === ANY ? undefined : key));
      const inherited =
        second === undefined || hidden ? [] : createdOf([second], path, parts, call);
      return [...parts(first, path), ...inherited];
    }
    default: {
      return descriptorsOf(global, given, path, parts);
    }
  }
}

/**
 * What `Object.create` makes of what it is given (`given`) — what its call answers (`made`): a member
 * of the prototype, read through what it makes, and one its descriptors give, their `value` and what
 * their getters answer of it — and of its prototype (`PROTOTYPE`), the one it is handed, reached as
 * the path says of the prototype (`left`).
 */
function createdOf<Reach>(
  given: readonly [Expression, ...Expression[]],
  path: Path,
  parts: Parts<Reach>,
  made: Expression,
): readonly Reach[] {
  const [prototype, descriptors] = given;
  if (isItself(path)) {
    return [];
  }
  if (path.keys[0] === PROTOTYPE) {
    return parts(prototype, left(path));
  }
  const described = descriptors === undefined ? [] : givenBy(descriptors, path, parts, made);
  return [...parts(prototype, path), ...described];
}

/**
 * What a call of `Object.defineProperty` or `Object.defineProperties` (`global`, `call`) answers of
 * what it is given (`given`): the object it is handed first, as it is, with a member a descriptor
 * gives it — of `defineProperty`'s, of the key it is handed, where the code shows it — and what a
 * getter it gives answers of it.
 */
function definedOf<Reach>(
  global: string,
  {
    call,
    given,
  }: { readonly call: Expression; readonly given: readonly [Expression, ...Expression[]] },
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const [target, second, descriptor] = given;
  const own = parts(target, path);
  if (second === undefined || isItself(path)) {
    return own;
  }
  if (global === DEFINING_MANY) {
    return [...own, ...givenBy(second, path, parts, call)];
  }
  const [key = ANY] = path.keys;
  const named = keyName(second) ?? ANY;
  const reached = descriptor !== undefined && (named === ANY || key === ANY || key === named);
  if (!reached) {
    return own;
  }
  const within = left(path);
  return [
    ...own,
    ...valueAt(descriptor, within, parts, call),
    ...gottenBy(descriptor, call, within, parts),
  ];
}

/**
 * What a member `key` of `source` may hold as data, where the code shows every member of it: an
 * object literal written where its descriptors are read — which nothing writes into before — of no
 * spread and no key it cannot read (`framedDescriptorDataCandidates`); of an accessor, none: its
 * descriptor has no `value`. None (`undefined`) of anything else, a name's value among it, which
 * code may write a member of after it is made.
 */
function dataOf(source: Expression, key: string): readonly Expression[] | undefined {
  return framedDescriptorDataCandidates(source, key === ANY ? undefined : [key]);
}

/**
 * What a descriptor of the member `key` of `source` holds, where `path` lands in it: its `value`, the
 * member itself — of a source the code shows whole, the data the member may hold, none of an
 * accessor's (`dataOf`); of its `get` or `set`, a function the code installed, anything — the walk
 * is cut, as it is of a write that may land anywhere within the descriptor.
 */
function valueOf<Reach>(
  source: Expression,
  key: string,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const [field] = path.keys;
  // Its `get` and `set` are the functions the code installed, which the walk reads not: anything.
  if (field === 'get' || field === 'set' || field === ANY || (field === undefined && path.below)) {
    cutWalk();
  }
  if (field === undefined) {
    return path.below ? parts(source, { below: true, keys: [key] }) : [];
  }
  if (field !== 'value' && field !== ANY) {
    return [];
  }
  const data = dataOf(source, key);
  // The `value` is the member itself, reached as the path says of it.
  return data === undefined
    ? parts(source, entered(key, left(path)))
    : data.flatMap((each) => parts(each, left(path)));
}

/**
 * What `Object.getOwnPropertyDescriptors` (`global`) answers of what it is given (`given`) — of each
 * member, a descriptor — or `Object.getOwnPropertyDescriptor` of one, of the key it is handed where
 * the code shows it: a descriptor whose `value` is the member (`valueOf`).
 */
function descriptorsOf<Reach>(
  global: string,
  given: readonly [Expression, ...Expression[]],
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const [source, key] = given;
  if (global !== 'Object.getOwnPropertyDescriptors') {
    const named = key === undefined ? ANY : (keyName(key) ?? ANY);
    return valueOf(source, named, path, parts);
  }
  if (isItself(path)) {
    return [];
  }
  const [member = ANY] = path.keys;
  return valueOf(source, member, left(path), parts);
}
