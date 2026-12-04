import {
  type CallExpression,
  type ClassLikeDeclaration,
  type Expression,
  type Identifier,
  isArrowFunction,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isForOfStatement,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  type Node,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
} from 'typescript/ast';

import { lentArguments, lentOf } from './borrowed-paths.ts';
import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { gettersOf, returnsOf } from './getter-answers.ts';
import { setterPuts } from './literal-setters.ts';
import { standing } from './primitive-writes.ts';
import { keySpelled } from './spelled-keys.ts';
import { spreadOf } from './spread-held.ts';
import { declaringOf, type Keys, memberName } from './write-declarations.ts';
import { keyName } from './write-member-names.ts';
import { memberPatternTargets } from './write-member-patterns.ts';

/**
 * What code puts into a receiver it names besides assigning a member of it, as the index of member
 * assignments reads it (`write-members.ts`): what `Object.assign` copies, what a descriptor gives
 * and `Reflect.set` sets, the prototype `Object.setPrototypeOf` installs, what a method of the
 * language's puts in what it is called of, `list.push(box)`; and what a loop assigns a member of
 * each element, `for (local.held of items)`.
 */

/** A member put into a receiver the code names, from its root outward, and the value put there. */
export interface Put {
  readonly root: Identifier;
  readonly path: Keys;
  readonly value: Expression;
  readonly keys: Keys;
  /** Of what a getter answers, the getter and what it is a getter of: its `this`. */
  readonly gotten?: { readonly getter: Node; readonly self: Expression } | undefined;
  /** Of what a descriptor gives, that a native definition gives it, as the base's are marked. */
  readonly defined?: true;
  /** Of what a method of the language's puts in as an element, `list.push(box)`, that it is one. */
  readonly filled?: true;
}

/**
 * The lexical root a value reads its members off, and the keys it reads (`write-members.ts`); none
 * of a call's answer.
 */
export type Rooted = (
  value: Expression,
) => { readonly root: Identifier | ClassLikeDeclaration; readonly path: Keys } | undefined;

/**
 * The language's functions that put members into the object they are handed first, beside those
 * that define them (`DEFINING`): what `Object.assign` copies (`assignedInto`), what `Reflect.set`
 * sets (`definedInto`), and the prototype `setPrototypeOf` installs (`prototypedInto`).
 */
const PUTTING_IN: ReadonlySet<string> = new Set([
  'Object.assign',
  'Object.setPrototypeOf',
  'Reflect.set',
  'Reflect.setPrototypeOf',
]);

/** The language's functions that install a prototype in what they are handed (`prototypedInto`). */
const PROTOTYPING: ReadonlySet<string> = new Set([
  'Object.setPrototypeOf',
  'Reflect.setPrototypeOf',
]);

/**
 * The language's methods that put what they are handed into what they are called of, from the place
 * of the first: `list.push(box)`, `seen.add(box)`, `list.splice(0, 0, box)` — of `add` and `fill`,
 * the first alone; of `grow`, what a WebAssembly table fills its new places with, the second,
 * `table.grow(1, box)`; and of a map's `set` and `getOrInsert`, its value and its key, and of
 * `getOrInsertComputed`, what its callback answers and the key (`filledInto`).
 */
const FILLING: ReadonlyMap<string, { readonly from: number; readonly to?: number }> = new Map([
  ['add', { from: 0, to: 1 }],
  ['fill', { from: 0, to: 1 }],
  ['getOrInsert', { from: 0, to: 2 }],
  ['getOrInsertComputed', { from: 0, to: 2 }],
  ['grow', { from: 1, to: 2 }],
  ['push', { from: 0 }],
  ['set', { from: 0, to: 2 }],
  ['splice', { from: 2 }],
  ['unshift', { from: 0 }],
]);

/** A member `Object.assign` puts past `path` of `root`, of any key: `value`'s, read by `keys`. */
function anyMember(
  { path, root }: { readonly path: Keys; readonly root: Identifier },
  value: Expression,
  keys: Keys,
): Put {
  return { keys, path: [...path, undefined], root, value };
}

/** What `Reflect.set` hands a setter that may put anything in its receiver (`putsUnseen`). */
const UNSEEN = new WeakSet<Expression>();

/** Whether a member put of `value` is one a setter may put anything in: the walk reads it not. */
export function putsUnseen(value: Expression): boolean {
  return UNSEEN.has(value);
}

/**
 * The members `Object.assign(target, …sources)` puts into `target`, of a receiver the code names:
 * each member a source's literal spells, by its key — a method, the literal's own — and any member
 * of what else a source is — a spread array's elements each.
 */
function assignedInto(given: readonly Expression[], rootOf: Rooted): readonly Put[] {
  const [target, ...sources] = given;
  const into = target === undefined ? undefined : rootOf(target);
  if (into === undefined || !isIdentifier(into.root)) {
    return [];
  }
  const { path, root } = into;
  const receiver = { path, root };
  return sources.flatMap((source): readonly Put[] => {
    if (isSpreadElement(source)) {
      return [anyMember(receiver, source.expression, [undefined, undefined])];
    }
    const literal = unwrapped(source);
    return isObjectLiteralExpression(literal)
      ? literalPuts(literal, receiver)
      : [anyMember(receiver, source, [undefined])];
  });
}

/** The members `member`, of a source's literal (`literal`), gives a receiver as `Object.assign` copies it. */
function memberPuts(
  member: ObjectLiteralElementLike,
  literal: ObjectLiteralExpression,
  receiver: { readonly path: Keys; readonly root: Identifier },
): readonly Put[] {
  const { path, root } = receiver;
  if (isPropertyAssignment(member)) {
    const key = memberName(member.name);
    return [{ keys: [], path: [...path, key], root, value: member.initializer }];
  }
  if (isGetAccessorDeclaration(member)) {
    // What `Object.assign` copies of a getter: what it answers as it copies, of `this`, the literal.
    const at = {
      gotten: { getter: member, self: literal },
      path: [...path, memberName(member.name)],
    };
    return returnsOf(member).map((value) => ({ ...at, keys: [], root, value }));
  }
  if (isShorthandPropertyAssignment(member) && isIdentifier(member.name)) {
    return [{ keys: [], path: [...path, member.name.text], root, value: member.name }];
  }
  if (isMethodDeclaration(member)) {
    // A method copied: what the literal's own member of its name holds.
    const key = memberName(member.name);
    return [{ keys: [key], path: [...path, key], root, value: literal }];
  }
  return isSpreadAssignment(member) ? [anyMember(receiver, member.expression, [undefined])] : [];
}

/**
 * The members a source's literal gives a receiver as `Object.assign` copies it, in its order: a
 * literal it spreads, by its own members; a member at a key the code spells, in place of what one
 * before it gave there — `{ ...{ box }, box: {} }` gives `box` none of `box` — any other kept.
 */
function literalPuts(
  literal: ObjectLiteralExpression,
  receiver: { readonly path: Keys; readonly root: Identifier },
): readonly Put[] {
  const keyed = new Map<string, readonly Put[]>();
  const loose: Put[] = [];
  for (const member of literal.properties) {
    const spread = isSpreadAssignment(member) ? unwrapped(member.expression) : undefined;
    const puts =
      spread !== undefined && isObjectLiteralExpression(spread)
        ? literalPuts(spread, receiver)
        : memberPuts(member, literal, receiver);
    const byKey = new Map<string, Put[]>();
    for (const put of puts) {
      const key = put.path[receiver.path.length];
      if (key === undefined) {
        loose.push(put);
      } else {
        byKey.set(key, [...(byKey.get(key) ?? []), put]);
      }
    }
    for (const [key, given] of byKey) {
      keyed.set(key, given);
    }
  }
  return [...[...keyed.values()].flat(), ...loose];
}

/**
 * What a descriptor (`descriptor`) gives the member of `root` at `path` it describes, of what it is
 * put in (`self`): its `value`, and what a getter of a literal's answers (`gettersOf`), of `this`,
 * what it is put in.
 */
function describedAt(
  {
    path,
    root,
    self,
  }: { readonly path: Keys; readonly root: Identifier; readonly self: Expression },
  descriptor: Expression,
): readonly Put[] {
  return [
    { defined: true, keys: ['value'], path, root, value: descriptor },
    ...gettersOf(descriptor).flatMap((getter) =>
      returnsOf(getter).map((value) => ({ gotten: { getter, self }, keys: [], path, root, value })),
    ),
  ];
}

/**
 * The member `Object.defineProperty(target, key, descriptor)` or `Reflect`'s puts into `self`, past
 * `path` of `root` — `setting`, of `Reflect.set`, the value it is handed — at the key the code
 * shows: of a spread at the key, `Object.defineProperty(local, ...entry)`, a member of any key.
 */
function definedAtKey(
  [target, second, third]: readonly (Expression | undefined)[],
  setting: boolean,
  {
    path,
    root,
    self,
  }: { readonly path: Keys; readonly root: Identifier; readonly self: Expression },
  receiving = false,
): readonly Put[] {
  if (second === undefined) {
    return [];
  }
  if (third === undefined) {
    return isSpreadElement(second)
      ? [anyMember({ path, root }, second.expression, [undefined, 'value'])]
      : [];
  }
  const key = keyName(second);
  // What `Reflect.set` sets through a setter of the literal it is handed runs that setter in place
  // of a member it puts: of one that reads its `this`, a member of any key of anything, which the
  // walk reads not (`literal-setters.ts`, `putsUnseen`).
  const through = setting && target !== undefined ? setterPuts(target, key, receiving) : undefined;
  if (through !== undefined) {
    if (through === 'setter') {
      UNSEEN.add(third);
    }
    return through === 'setter' ? [anyMember({ path, root }, third, [])] : [];
  }
  const at = { path: [...path, key], root, self };
  return setting ? [{ ...at, keys: [], value: third }] : describedAt(at, third);
}

/**
 * The members `Object.defineProperty(target, key, descriptor)` and `Reflect`'s (`global`) put into
 * `target`, of a receiver the code names — or `Object.defineProperties(target, descriptors)`: the
 * `value` of each descriptor, by its key where the code shows it; and the value `Reflect.set` puts in.
 */
function definedInto(given: readonly Expression[], global: string, rootOf: Rooted): readonly Put[] {
  const [target, second, third, receiver] = given;
  const setting = global === 'Reflect.set';
  // What `Reflect.set` is handed a receiver for lands on the receiver.
  const holder = setting && receiver !== undefined ? receiver : target;
  const into = holder === undefined ? undefined : rootOf(holder);
  if (
    second === undefined ||
    holder === undefined ||
    into === undefined ||
    !isIdentifier(into.root)
  ) {
    return [];
  }
  const { path, root } = into;
  if (global !== 'Object.defineProperties') {
    const receiving = setting && receiver !== undefined;
    return definedAtKey([target, second, third], setting, { path, root, self: holder }, receiving);
  }
  const literal = unwrapped(second);
  if (!isObjectLiteralExpression(literal)) {
    return [anyMember({ path, root }, second, [undefined, 'value'])];
  }
  return literal.properties.flatMap((member): readonly Put[] => {
    if (isPropertyAssignment(member)) {
      const at = { path: [...path, memberName(member.name)], root, self: holder };
      return describedAt(at, member.initializer);
    }
    if (isShorthandPropertyAssignment(member) && isIdentifier(member.name)) {
      return [{ keys: ['value'], path: [...path, member.name.text], root, value: member.name }];
    }
    // A spread's members are descriptors themselves.
    return isSpreadAssignment(member)
      ? [anyMember({ path, root }, member.expression, [undefined, 'value'])]
      : [];
  });
}

/**
 * Whether `name` is a parameter of a function the code declares, whose caller hands it what it holds
 * — what a function puts in what it is handed is not followed — rather than of a callback written
 * where a call is handed it, which the language's method lends what it holds (`reduce`'s start).
 */
function ownParameter(name: Identifier): boolean {
  const declared = declaringOf(name)?.variable;
  if (declared === undefined || !isParameterDeclaration(declared)) {
    return false;
  }
  const fn = declared.parent;
  const lent =
    (isArrowFunction(fn) || isFunctionExpression(fn)) &&
    isCallExpression(fn.parent) &&
    fn.parent.arguments.includes(fn);
  return !lent;
}

/**
 * What a map's method puts as a pair (`filledBy`): each of `values` what a key holds and a pair's
 * second place, and `key` a pair's first.
 */
function pairPuts(
  { element, root }: { readonly element: Keys; readonly root: Identifier },
  key: Expression | undefined,
  values: readonly Expression[],
): readonly Put[] {
  const places = [element, [...element, '1']];
  const held = values.flatMap((value) =>
    places.map((at) => ({ filled: true as const, keys: [], path: at, root, value })),
  );
  const keyed = { filled: true as const, keys: [], path: [...element, '0'], root };
  return [...held, ...(key === undefined ? [] : [{ ...keyed, value: key }])];
}

/**
 * What a method (`method`) puts of `given`, from a spread that may hand any place it reads by place
 * (`filledBy`): anything within each, as an element and as either place of a pair — of
 * `getOrInsertComputed`, a callback among them, which the walk reads not (`putsUnseen`).
 */
function spreadPuts(
  { element, root }: { readonly element: Keys; readonly root: Identifier },
  given: readonly Expression[],
  method: string,
): readonly Put[] {
  return given.flatMap((each) => {
    const value = spreadOf(each);
    const keys = isSpreadElement(each) ? [undefined] : [];
    if (method === 'getOrInsertComputed') {
      UNSEEN.add(value);
    }
    const put = { filled: true as const, keys, root, value };
    return [element, [...element, '0'], [...element, '1']].map((path) => ({ ...put, path }));
  });
}

/**
 * What `getOrInsertComputed` puts in for its key, what `callback` answers: of a function written
 * there, each of its answers; of another, anything, which the walk reads not (`putsUnseen`).
 */
function computedValues(callback: Expression | undefined): readonly Expression[] {
  if (callback === undefined) {
    return [];
  }
  const fn = unwrapped(callback);
  if (isArrowFunction(fn) || isFunctionExpression(fn)) {
    return returnsOf(fn);
  }
  UNSEEN.add(callback);
  return [callback];
}

/**
 * What a method of `FILLING` (`method`), or `set`, called of `receiver` and handed `given`, puts into
 * a receiver the code names: each value an element of it, `list.push(box)`, `seen.add(box)` — of
 * `set` and `getOrInsert`, the value what a key holds, and the key a key of the map, each a member
 * of any key, `byId.set(id, box)`, and of `getOrInsertComputed`, what its callback answers in place
 * of the value — of a receiver no parameter names: what a function puts in what it is handed is not
 * followed.
 */
function filledBy(
  {
    given,
    method,
    receiver,
  }: {
    readonly given: readonly Expression[];
    readonly method: string;
    readonly receiver: Expression;
  },
  rootOf: Rooted,
): readonly Put[] {
  const filling = FILLING.get(method);
  const into = filling === undefined ? undefined : rootOf(receiver);
  if (
    filling === undefined ||
    into === undefined ||
    !isIdentifier(into.root) ||
    ownParameter(into.root)
  ) {
    return [];
  }
  const { path, root } = into;
  const element = [...path, undefined];
  const spreadAt = given.findIndex((each) => isSpreadElement(each));
  if (spreadAt !== -1 && spreadAt < (filling.to ?? given.length)) {
    return spreadPuts({ element, root }, given.slice(Math.min(spreadAt, filling.from)), method);
  }
  const [key, value] = given;
  if (method === 'set' || method === 'getOrInsert') {
    return pairPuts({ element, root }, key, value === undefined ? [] : [value]);
  }
  if (method === 'getOrInsertComputed') {
    return pairPuts({ element, root }, key, computedValues(value));
  }
  return given.slice(filling.from, filling.to).map((each) => {
    return isSpreadElement(each)
      ? { filled: true, keys: [undefined], path: element, root, value: each.expression }
      : { filled: true, keys: [], path: element, root, value: each };
  });
}

/** How what a method of a key the code does not spell puts may be read: an element, a map's pair. */
const UNSPELLED: readonly string[] = ['getOrInsertComputed', 'push', 'set'];

/**
 * What a call of a method of `FILLING` puts into what it is called of (`filledBy`): by its name,
 * `list.push(box)`, or by a key, `list['push'](box)`; of a key the code does not spell, which may be
 * any of them, as each way of putting reads (`UNSPELLED`).
 */
function filledInto(call: CallExpression, rootOf: Rooted): readonly Put[] {
  const callee = unwrapped(call.expression);
  if (isPropertyAccessExpression(callee)) {
    return filledBy(
      { given: call.arguments, method: callee.name.text, receiver: callee.expression },
      rootOf,
    );
  }
  if (!isElementAccessExpression(callee)) {
    return [];
  }
  const spelled = keySpelled(callee.argumentExpression);
  return (spelled === undefined ? UNSPELLED : [spelled]).flatMap((method) =>
    filledBy({ given: call.arguments, method, receiver: callee.expression }, rootOf),
  );
}

/** Where a path of a method of a prototype ends, from its last: `Array.prototype.push`. */
const BORROWED_PATH = { method: -1, prototype: -2 } as const;

/**
 * What a method of `FILLING` of a prototype of the language's, borrowed by its path for a `this` the
 * code shows — `Array.prototype.push.call(local, box)`, `Reflect.apply(Set.prototype.add, seen,
 * [box])`, `WebAssembly.Table.prototype.grow.call(table, 1, box)`, of a namespace's class — puts
 * into that `this` (`filledBy`, `lentOf`).
 */
function borrowedFilledInto(call: CallExpression, rootOf: Rooted): readonly Put[] {
  const lent = lentOf(call);
  const method = lent?.path.at(BORROWED_PATH.method);
  if (
    method === undefined ||
    lent?.path.at(BORROWED_PATH.prototype) !== 'prototype' ||
    lent.self === undefined ||
    lent.given === undefined
  ) {
    return [];
  }
  return filledBy({ given: lent.given, method, receiver: lent.self }, rootOf);
}

/**
 * The prototype a function of `PROTOTYPING` installs in a receiver the code names, as what its
 * `__proto__` holds, `Object.setPrototypeOf(local, base)`.
 */
function prototypedInto(given: readonly Expression[], rootOf: Rooted): readonly Put[] {
  const [target, prototype] = given;
  const into = target === undefined ? undefined : rootOf(target);
  if (prototype === undefined || into === undefined || !isIdentifier(into.root)) {
    return [];
  }
  return [{ keys: [], path: [...into.path, '__proto__'], root: into.root, value: prototype }];
}

/** The functions of the language's that define members, which a definition `bind` made is one of. */
const DEFINING: ReadonlySet<string> = new Set([
  'Object.defineProperties',
  'Object.defineProperty',
  'Reflect.defineProperty',
]);

/** What `node` reads a method of `FILLING` of, by its name or a key the code spells; none of another. */
function fillingReceiver(node: Node): Expression | undefined {
  if (isPropertyAccessExpression(node)) {
    return FILLING.has(node.name.text) ? node.expression : undefined;
  }
  if (!isElementAccessExpression(node)) {
    return undefined;
  }
  const key = keySpelled(node.argumentExpression);
  return key !== undefined && FILLING.has(key) ? node.expression : undefined;
}

/**
 * What a method of `FILLING` read of a receiver the code names and not called there may put in it:
 * borrowed, `list.push.call(list, box)`, `list['push'].call(list, box)`, bound,
 * `list.push.bind(list)`, a tag — anything, which the walk reads not (`putsUnseen`).
 */
function uncalledFilling(node: Node, rootOf: Rooted): readonly Put[] {
  const receiver = fillingReceiver(node);
  if (receiver === undefined) {
    return [];
  }
  const at = standing(node);
  const { parent } = at;
  const into = isCallExpression(parent) && parent.expression === at ? undefined : rootOf(receiver);
  if (into === undefined || !isIdentifier(into.root) || ownParameter(into.root)) {
    return [];
  }
  const value = node as Expression;
  UNSEEN.add(value);
  const { path, root } = into;
  return [{ filled: true, keys: [undefined], path: [...path, undefined], root, value }];
}

/**
 * What `node` puts into a receiver the code names (`rootOf`), where it calls a function of
 * `PUTTING_IN` or `DEFINING` (`assignedInto`, `definedInto`, `prototypedInto`) — or borrows one by its path,
 * `Object.defineProperty.call(undefined, local, 'push', …)`, `Reflect.apply(Object.assign,
 * undefined, [local, …])`, handing it what the code shows (`lentArguments`) — or a method of
 * `FILLING`, called of it or borrowed for it (`filledInto`, `borrowedFilledInto`).
 */
export function puttingOf(node: Node, rootOf: Rooted): readonly Put[] {
  if (!isCallExpression(node)) {
    return uncalledFilling(node, rootOf);
  }
  const called = globalPathOf(unwrapped(node.expression))?.join('.');
  const direct = called !== undefined && (PUTTING_IN.has(called) || DEFINING.has(called));
  const borrowed = direct ? undefined : lentArguments(node);
  // A definition `bind` made and called at once is the members given's, no call of what it puts in
  // (`closedBoundDefinition`); any other function bound so is read as called.
  const lent = borrowed?.bound === true && DEFINING.has(borrowed.global) ? undefined : borrowed;
  const global = lent?.global ?? called;
  const given = lent?.given ?? node.arguments;
  if (global === undefined || !(PUTTING_IN.has(global) || DEFINING.has(global))) {
    return [...filledInto(node, rootOf), ...borrowedFilledInto(node, rootOf)];
  }
  if (PROTOTYPING.has(global)) {
    return prototypedInto(given, rootOf);
  }
  return global === 'Object.assign'
    ? assignedInto(given, rootOf)
    : definedInto(given, global, rootOf);
}

/**
 * The members a loop at `node` assigns each element of what it loops over, of a receiver the code
 * names (`memberOf`): `for (local.held of items)`, and through a pattern, by its keys and its
 * defaults, `for ({ box: local.held = fallback } of items)`.
 */
export function loopedOf(node: Node, memberOf: Rooted): readonly Put[] {
  if (!isForOfStatement(node) || !isExpression(node.initializer)) {
    return [];
  }
  const items = node.expression;
  return memberPatternTargets(node.initializer, items).flatMap((selected): readonly Put[] => {
    const target = memberOf(selected.target);
    if (target === undefined || !isIdentifier(target.root)) {
      return [];
    }
    const { path, root } = target;
    // Of what the loop iterates, an element of it, by the pattern's keys; a default, as it is.
    return selected.values.map(({ keys, value }) => {
      const taken = value === items ? [undefined, ...keys] : keys;
      return { keys: taken, path, root, value };
    });
  });
}
