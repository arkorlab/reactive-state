import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isCallExpression,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isNamespaceImport,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  type Node,
} from 'typescript/ast';

import { carriedBy, globalCallee, isMember, memberName } from './closed-kept-carried.ts';
import { CHANGING } from './closed-kept-lists.ts';
import { topDeclarationOf } from './closed-kept-names.ts';
import { writingCall } from './closed-kept.ts';
import {
  madeOf,
  madeWrites,
  MOVING,
  ownMethodWrites,
  staticWrites,
  STICKY_MOVING,
} from './closed-settled-made.ts';
import { BORROWING, firstsOf, isPlainlyOf, symbolOf } from './closed-settled-writes.ts';
import { targetsOf } from './kept-code.ts';
import { insideOf } from './uses.ts';

/**
 * Whether the code at a node writes, by a form the rule of what a module keeps names none of, an
 * import of a `shared` module's (`importWrittenAt`), or a value the module made of the platform's
 * classes as it loaded (`ownWrittenAt`), as the closed rule of a `shared` module asks
 * (`closed-settled.ts`). What the authority writes into a module's export stays for the next
 * session's render, and nothing heals it, so of an import the rule is no looser than the analysis
 * before it was. By
 * names of the language's classes and the platform's alone, of what is plainly the import, or a
 * member of it (`closed-settled-writes.ts`), and no copy of it (`carriedBy`, `closed-kept-carried.ts`):
 *
 * - a method that writes what it is called on (`WRITERS`) — a date's setters, `append` of a query, of
 *   headers or of a form, an iterator's and a generator's `next`, `return` and `throw`, a data view's
 *   setters, an event's, an event target's, a controller's, a stream's and a buffer's, a pattern's
 *   `compile`, a map's `getOrInsert` — called on it, or borrowed for it (`call`, `apply`,
 *   `Reflect.apply`, of the rule of what a module keeps's own methods too), but of a module imported
 *   whole, of which it calls a function the module exports;
 * - a function of the language's that writes what it is given first (`WRITING`): the extensibility
 *   of an object, an element of a shared array; and the receiver `Reflect.set` is given, which it
 *   writes where the target holds no setter;
 * - a method that fills a buffer it is given, by its place (`FILLING`): `getRandomValues(bytes)`,
 *   `encodeInto(text, bytes)`;
 * - a transfer list, of `structuredClone` and `postMessage`, which detaches each buffer it holds;
 * - `dispatchEvent`, which writes the event it is handed: its target, its phase, whether it was
 *   cancelled;
 * - a target of a loop, `for (x.y of …)`, `for (x.y in …)`.
 *
 * What a call is given first is read through a spread of a list written there, and past a spread of
 * anything else, which may be empty (`firstsOf`). A method of one of those names that an object of the
 * module's holds of its own, `pager.next(page)`, is read as the language's, as the checks here read a
 * method named as the language's (the package's notes, "How the checks read code").
 *
 * Of the module's own value a doubt is no write, as it would refuse an application that worked: a
 * method of `WRITERS` called on, or borrowed for, what the module plainly made of a class that holds
 * one, `const QUERY = new URLSearchParams()` and `QUERY.append(key, value)`; `dispatchEvent` handed
 * such an event; such a value in a transfer list, as of an import; `test` or `exec` of a pattern of
 * the flag `g` or `y`, and, borrowed, `[Symbol.match]` or `[Symbol.replace]` of one of `y` and no
 * `g` (`STICKY_MOVING`); a method of its own that writes its `this`, of an object written there, of
 * an instance of a class it declares, or of that class, as the rule of what a module keeps reads a
 * class's static method, `ids.next()` of `const ids = new
 * Ids()`, and such a method borrowed by `call` or `apply` for what the module plainly holds,
 * `helpers.bump.call(ROWS[0])` (`lentWrite`); and a method of the rule of what a module keeps
 * borrowed by `Reflect.apply`, which that rule reads not, for what the module plainly holds. What
 * the module made, and what writes it, `closed-settled-made.ts` says (`madeOf`, `madeWrites`,
 * `ownMethodWrites`, `staticWrites`).
 */

/** The methods of the language's and the platform's classes that write what they are called on (see above). */
const WRITERS: ReadonlySet<string> = new Set([
  '__defineGetter__',
  '__defineSetter__',
  'abort',
  'addEventListener',
  'append',
  'compile',
  'dispatchEvent',
  'enqueue',
  'getOrInsert',
  'getOrInsertComputed',
  'getReader',
  'getWriter',
  'grow',
  'initEvent',
  'next',
  'pipeThrough',
  'pipeTo',
  'prepend',
  'preventDefault',
  'releaseLock',
  'removeEventListener',
  'resize',
  'return',
  'setBigInt64',
  'setBigUint64',
  'setDate',
  'setFloat16',
  'setFloat32',
  'setFloat64',
  'setFullYear',
  'setHours',
  'setInt8',
  'setInt16',
  'setInt32',
  'setMilliseconds',
  'setMinutes',
  'setMonth',
  'setSeconds',
  'setTime',
  'setUint8',
  'setUint16',
  'setUint32',
  'setUTCDate',
  'setUTCFullYear',
  'setUTCHours',
  'setUTCMilliseconds',
  'setUTCMinutes',
  'setUTCMonth',
  'setUTCSeconds',
  'setYear',
  'stopImmediatePropagation',
  'stopPropagation',
  'tee',
  'throw',
  'transfer',
  'transferToFixedLength',
]);

/** The language's functions that write what they are given first: its extensibility, an element. */
const WRITING: ReadonlySet<string> = new Set([
  'Atomics.add',
  'Atomics.and',
  'Atomics.compareExchange',
  'Atomics.exchange',
  'Atomics.or',
  'Atomics.store',
  'Atomics.sub',
  'Atomics.xor',
  'Object.freeze',
  'Object.preventExtensions',
  'Object.seal',
  'Reflect.preventExtensions',
]);

/** The methods of the platform's that write a buffer they are given, by the place of it. */
const FILLING: ReadonlyMap<string, number> = new Map([
  ['encodeInto', 1],
  ['getRandomValues', 0],
]);

/** The places of the arguments the rule reads by place: the receiver `Reflect.set` is given. */
const PLACES = { receiver: 3 } as const;

/** A method a call calls, by its name, and what it calls it on. */
interface Called {
  readonly method: string;
  readonly on: Expression;
}

/**
 * Whether `value` is `name` itself, a module imported whole (`import * as cart`), of which a call
 * calls a function the module exports.
 */
function isWhole(value: Expression, name: Identifier): boolean {
  const declared = insideOf(value) === name ? topDeclarationOf(name) : undefined;
  return declared !== undefined && isNamespaceImport(declared.parent);
}

/**
 * Whether `value`, what a call writes, is plainly the import `name` read there, or a member of it: no
 * copy, as the rule of what a module keeps tells one (`carriedBy`).
 */
function isWritten(value: Expression | undefined, name: Identifier, ofWhole: boolean): boolean {
  return (
    value !== undefined &&
    isPlainlyOf(value, name) &&
    carriedBy(value, (each) => each.depth === 0 && each.name === name) !== undefined &&
    (ofWhole || !isWhole(value, name))
  );
}

/** What the options `node` writes give `transfer`, of each entry of that key, through what they spread. */
function transferOf(node: Expression): readonly Expression[] {
  const value = insideOf(node);
  if (!isObjectLiteralExpression(value)) {
    return [];
  }
  return value.properties.flatMap((each): readonly Expression[] => {
    if (isSpreadAssignment(each)) {
      return transferOf(each.expression);
    }
    if (!isPropertyAssignment(each)) {
      return [];
    }
    const key = each.name;
    const isTransfer = (isIdentifier(key) || isStringLiteral(key)) && key.text === 'transfer';
    return isTransfer ? [each.initializer] : [];
  });
}

/**
 * The transfer lists `call` hands on: of `structuredClone(value, { transfer })`, and of
 * `postMessage(message, transfer)`, `postMessage(message, { transfer })` and
 * `postMessage(message, origin, transfer)`, of any receiver.
 */
function transferredBy(call: CallExpression): readonly Expression[] {
  const callee = insideOf(call.expression);
  const name = isIdentifier(callee) ? callee.text : memberName(callee);
  const [, second, third] = call.arguments;
  if (name === 'structuredClone') {
    return second === undefined ? [] : transferOf(second);
  }
  if (name !== 'postMessage') {
    return [];
  }
  return [second, third].flatMap((each) => {
    const given = each === undefined ? undefined : insideOf(each);
    if (given === undefined) {
      return [];
    }
    return isArrayLiteralExpression(given) ? [given] : transferOf(given);
  });
}

/** Whether `call` transfers the import `name` read there: a buffer of it, or each of a list of it. */
function isTransferred(call: CallExpression, name: Identifier): boolean {
  return transferredBy(call).some((list) => {
    const value = insideOf(list);
    return (
      isArrayLiteralExpression(value) &&
      value.elements.some((element) => {
        const held = isSpreadElement(element) ? element.expression : element;
        return isWritten(held, name, true);
      })
    );
  });
}

/**
 * Each method `call` calls, by its name, and what it calls it on: of `value.method(…)`, `value`; of
 * one borrowed — `Class.prototype.method.call(value, …)`, `….apply(value, …)`,
 * `Reflect.apply(Class.prototype.method, value, …)` — what it is called for, and of one borrowed by
 * `call` or `apply` of a symbol of the language's, by the symbol's name, `Symbol.match`.
 */
function calledOn(call: CallExpression): readonly Called[] {
  const callee = insideOf(call.expression);
  if (globalCallee(callee) === 'Reflect.apply') {
    const [borrowed, on] = call.arguments;
    const lent = borrowed === undefined ? undefined : insideOf(borrowed);
    const method = lent !== undefined && isMember(lent) ? memberName(lent) : undefined;
    return method === undefined || on === undefined ? [] : [{ method, on }];
  }
  const name = isMember(callee) ? memberName(callee) : undefined;
  if (name === undefined || !isMember(callee)) {
    return [];
  }
  const of = insideOf(callee.expression);
  const borrowed =
    BORROWING.has(name) && isMember(of) ? (memberName(of) ?? symbolOf(of)) : undefined;
  if (borrowed === undefined) {
    return [{ method: name, on: callee.expression }];
  }
  return firstsOf(call.arguments).map((on) => ({ method: borrowed, on }));
}

/** Of a call of `dispatchEvent`, the event it is handed (see above). */
function dispatchedBy(call: CallExpression): readonly Called[] {
  const isDispatch = memberName(insideOf(call.expression)) === 'dispatchEvent';
  return isDispatch ? firstsOf(call.arguments).map((on) => ({ method: 'dispatchEvent', on })) : [];
}

/** Whether `call` hands the import `name` read there to a method that fills it (`FILLING`). */
function isFilled(call: CallExpression, name: Identifier): boolean {
  const callee = insideOf(call.expression);
  const place = isMember(callee) ? FILLING.get(memberName(callee) ?? '') : undefined;
  return place !== undefined && isWritten(call.arguments[place], name, false);
}

/** Whether `call` writes the import `name` read there (see above). */
function callWrites(call: CallExpression, name: Identifier): boolean {
  const global = globalCallee(insideOf(call.expression)) ?? '';
  const writesFirst = WRITING.has(global) || writingCall(call) !== undefined;
  if (writesFirst && firstsOf(call.arguments).some((each) => isWritten(each, name, false))) {
    return true;
  }
  if (global === 'Reflect.set' && isWritten(call.arguments[PLACES.receiver], name, true)) {
    return true;
  }
  const isCalled = calledOn(call).some(
    ({ method, on }) => (WRITERS.has(method) || CHANGING.has(method)) && isWritten(on, name, false),
  );
  const isDispatched = dispatchedBy(call).some(({ on }) => isWritten(on, name, true));
  return isCalled || isDispatched || isFilled(call, name) || isTransferred(call, name);
}

/**
 * Whether the code at `node`, around `name`, an import of a `shared` module's read there, writes it by
 * a form the rule of what a module keeps names none of (see above).
 */
export function importWrittenAt(node: Node, name: Identifier): boolean {
  if (isCallExpression(node)) {
    return callWrites(node, name);
  }
  if (!isForOfStatement(node) && !isForInStatement(node)) {
    return false;
  }
  // A declaration of the loop's binds names alone, no member.
  return targetsOf(node.initializer).some((target) => {
    const value = insideOf(target as Expression);
    return isMember(value) && isWritten(value.expression, name, true);
  });
}

/**
 * Of `call`, a call of `Reflect.apply`, the name of what the module holds that it writes by a method
 * of the rule of what a module keeps (`CHANGING`), as that rule reads a write: no copy.
 */
function reflectedWrite(call: CallExpression): Identifier | undefined {
  const [reflected] = calledOn(call);
  if (reflected === undefined || !CHANGING.has(reflected.method) || !isPlainlyOf(reflected.on)) {
    return undefined;
  }
  return carriedBy(reflected.on, (each) => each.depth === 0)?.name;
}

/**
 * Of `call`, a method of an object or a class of the module's own that writes its `this`
 * (`ownMethodWrites`, `staticWrites`), borrowed by `call` or `apply` for another value, the name of
 * what the module holds that it plainly writes so, as the rule of what a module keeps reads a
 * write: no copy. `helpers.bump.call(ROWS[0])`.
 */
function lentWrite(call: CallExpression): Identifier | undefined {
  const callee = insideOf(call.expression);
  const isBorrowing = isMember(callee) && BORROWING.has(memberName(callee) ?? '');
  const lent = isBorrowing ? insideOf(callee.expression) : undefined;
  const method = lent !== undefined && isMember(lent) ? memberName(lent) : undefined;
  if (lent === undefined || method === undefined || !isMember(lent)) {
    return undefined;
  }
  const owner = lent.expression;
  const writes =
    madeOf(owner).some((each) => ownMethodWrites(each, method)) ||
    staticWrites(owner, method) !== undefined;
  const on = writes ? firstsOf(call.arguments).find((each) => isPlainlyOf(each)) : undefined;
  return on === undefined ? undefined : carriedBy(on, (each) => each.depth === 0)?.name;
}

/**
 * Of `called`, the methods a call calls and what it calls each on, the name of the module's top level
 * that holds the first value the module made that one writes (see above): by a method of the
 * platform's, or by a method of its own that writes its `this` (`ownMethodWrites`, `staticWrites`).
 */
function madeWritten(called: readonly Called[]): Identifier | undefined {
  for (const { method, on } of called) {
    const isWriting = WRITERS.has(method) || MOVING.has(method) || STICKY_MOVING.has(method);
    const found = madeOf(on).find((each) => {
      const writes = (isWriting && madeWrites(each, method)) || ownMethodWrites(each, method);
      return each.name !== undefined && writes;
    });
    const name = found?.name ?? staticWrites(on, method);
    if (name !== undefined) {
      return name;
    }
  }
  return undefined;
}

/** Of `call`, the name of the module's top level that holds a value it made that `call` transfers. */
function transferredMade(call: CallExpression): Identifier | undefined {
  for (const list of transferredBy(call)) {
    const value = insideOf(list);
    const elements = isArrayLiteralExpression(value) ? value.elements : [];
    for (const element of elements) {
      const held = isSpreadElement(element) ? element.expression : element;
      const found = madeOf(held).find((each) => each.name !== undefined);
      if (found?.name !== undefined) {
        return found.name;
      }
    }
  }
  return undefined;
}

/**
 * The name of the module's top level that holds what the call at `node` writes, of what the module
 * made, by a form the rule of what a module keeps names none of (see above).
 */
export function ownWrittenAt(node: Node): Identifier | undefined {
  if (!isCallExpression(node)) {
    return undefined;
  }
  const reflected =
    globalCallee(insideOf(node.expression)) === 'Reflect.apply' ? reflectedWrite(node) : undefined;
  return (
    reflected ??
    madeWritten(calledOn(node)) ??
    madeWritten(dispatchedBy(node)) ??
    lentWrite(node) ??
    transferredMade(node)
  );
}
