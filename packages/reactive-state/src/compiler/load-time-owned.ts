import {
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isElementAccessExpression,
  isEnumDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isModuleDeclaration,
  isNewExpression,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrimitive, isWrittenInPlace, type Reading } from './language-values.ts';
import type { Names } from './load-time-names.ts';

/**
 * Whether what a write that runs as a module loads writes into is the module's own value, as an
 * assignment of what is not inert is read (`load-time-runs.ts`): what a name the module or a walked
 * function declares holds itself, where that is a value made there — a literal, an array, an object
 * or a function written there, a `new` of the language's but of `Proxy` and `Object`, a call of
 * the language's that makes a value anew — and a name itself, assigned again. Not a value an import, a global, a parameter, a
 * loop's name or a `catch`'s holds, nor what a call of any other answers, nor what a name that
 * holds another, or a member of it, holds: the module may share it. Nor what a member of a value
 * made there holds — `registry.s.orm = orm`, `list[0].orm = orm`,
 * `Object.assign(registry.container, more)` — which the module may have written another module's
 * value into before (`registry.s = services`), or made the value of (`[getContainer()]`,
 * `HANDLES.filter(Boolean)`): the code is not followed to tell, and such a value is written where
 * the name is declared instead. One member is the module's own whatever is written of it: the
 * prototype of a class it declares, which nothing replaces —
 * `Repository.prototype.load = function () { … }`.
 */

/** What a write's target is read of: the names of the top level, and the frames of walked functions. */
type OwnedNames = Pick<Names, 'holders' | 'reading' | 'sources'>;

/** Calls of the language's that answer a value they make anew, of a global by its name. */
const MADE_BY: ReadonlySet<string> = new Set([
  'Array.from',
  'Array.of',
  'JSON.parse',
  'Object.create',
  'Object.entries',
  'Object.fromEntries',
  'Object.keys',
  'Object.values',
  'structuredClone',
]);

/** The methods of an array that answer an array they make anew, whatever they are called on. */
const NEW_ARRAYS: ReadonlySet<string> = new Set([
  'concat',
  'filter',
  'flat',
  'flatMap',
  'map',
  'slice',
  'toReversed',
  'toSorted',
  'toSpliced',
  'with',
]);

/**
 * The globals whose `new` answers what it is handed, or writes into it: `new Object(services)` is
 * `services`, and a `Proxy` writes through to its target.
 */
const ANSWERS_HANDED: ReadonlySet<string> = new Set(['Object', 'Proxy']);

/** Whether `node` is a name of the language's: a global no scope declares and no import binds. */
function isGlobal(node: Expression, reading: Reading): boolean {
  return (
    isIdentifier(node) &&
    reading.free.has(node) &&
    !reading.imports.has(node.text) &&
    !reading.declared.has(node.text)
  );
}

/** The name of the language's a call is of, `Object.create` or `structuredClone`, where it is one. */
function globalCallee(callee: Expression, reading: Reading): string | undefined {
  if (isGlobal(callee, reading) && isIdentifier(callee)) {
    return callee.text;
  }
  if (!isPropertyAccessExpression(callee)) {
    return undefined;
  }
  const held = unwrapped(callee.expression);
  return isGlobal(held, reading) && isIdentifier(held)
    ? `${held.text}.${callee.name.text}`
    : undefined;
}

/** Whether `source`, what a name is declared of, is a value made there (above). */
function isMadeHere(source: Node | undefined, reading: Reading): boolean {
  if (source === undefined) {
    return false;
  }
  if (
    isFunctionDeclaration(source) ||
    isClassDeclaration(source) ||
    isEnumDeclaration(source) ||
    isModuleDeclaration(source)
  ) {
    return true;
  }
  const value = unwrapped(source as Expression);
  if (
    isPrimitive(value) ||
    isArrayLiteralExpression(value) ||
    isObjectLiteralExpression(value) ||
    isWrittenInPlace(value)
  ) {
    return true;
  }
  const callee =
    isCallExpression(value) || isNewExpression(value) ? unwrapped(value.expression) : undefined;
  if (callee === undefined) {
    return false;
  }
  if (isNewExpression(value)) {
    return isGlobal(callee, reading) && isIdentifier(callee) && !ANSWERS_HANDED.has(callee.text);
  }
  if (isPropertyAccessExpression(callee) && NEW_ARRAYS.has(callee.name.text)) {
    return true;
  }
  const named = globalCallee(callee, reading);
  return named !== undefined && MADE_BY.has(named);
}

/**
 * What `name`, of the top level, is declared of, where what it holds is the module's own to tell
 * of that: no import's, no global's, and of no name that holds another, or a member of it
 * (`holdersOf`).
 */
function ownSource(name: string, names: OwnedNames): Node | undefined {
  const { reading } = names;
  if (reading.imports.has(name) || !reading.declared.has(name) || names.holders.has(name)) {
    return undefined;
  }
  return names.sources.get(name);
}

/**
 * What `name`, which a walked function declares, is declared of, where what it holds is the
 * function's own to tell of that: no parameter, nor of a loop or a `catch`, nor of a name that
 * holds another, or a member of it.
 */
function localSource(name: string, reading: Reading): Node | undefined {
  const frame = reading.frames.findLast((each) => each.kinds.has(name));
  if (frame === undefined || frame.parameters.has(name) || frame.holders.has(name)) {
    return undefined;
  }
  return frame.sources.get(name);
}

/** Whether `source`, what a name is declared of, is a class, declared or written in place. */
function isClassHere(source: Node | undefined): boolean {
  if (source === undefined || isClassDeclaration(source)) {
    return source !== undefined;
  }
  return isClassExpression(unwrapped(source as Expression));
}

/** Whether `node` names a class the module, or a walked function, declares itself: `Logger` of `new Logger()`. */
export function isOwnClass(node: Expression, names: OwnedNames): boolean {
  if (!isIdentifier(node)) {
    return false;
  }
  return isClassHere(
    names.reading.free.has(node)
      ? ownSource(node.text, names)
      : localSource(node.text, names.reading),
  );
}

/**
 * Whether `target`, what a write writes into, is the module's own (above). An assignment writes
 * into what its target's last member is read of, `box` of `box.client = orm`; the language's — a
 * changing method, `Object.assign` — into what its target holds, `box` of
 * `Object.assign(box, more)` and `registry.list` of `registry.list.push(Made)`. That is the
 * module's own where it is what a name of its own holds, a value made there (`isMadeHere`) — or a
 * name of its own an assignment assigns again (`assigned`) — and, of what a member of such a name
 * holds, the prototype of a class alone.
 */
export function isOwnTarget(target: Node, names: OwnedNames, assigned: boolean): boolean {
  const { reading } = names;
  const read: Expression[] = [];
  let root = unwrapped(target as Expression);
  while (isPropertyAccessExpression(root) || isElementAccessExpression(root)) {
    read.push(root);
    root = unwrapped(root.expression);
  }
  if (!isIdentifier(root)) {
    return false;
  }
  const { text } = root;
  const free = reading.free.has(root);
  if (assigned && read.length === 0) {
    return free
      ? reading.declared.has(text) && !reading.imports.has(text)
      : reading.frames.some((each) => each.kinds.has(text));
  }
  const source = free ? ownSource(text, names) : localSource(text, reading);
  // The members read of the name before what is written into: `prototype` of `C.prototype.m = …`.
  const within = assigned ? read.slice(1) : read;
  if (within.length === 0) {
    return isMadeHere(source, reading);
  }
  const [member] = within;
  return (
    within.length === 1 &&
    member !== undefined &&
    isPropertyAccessExpression(member) &&
    member.name.text === 'prototype' &&
    isClassHere(source)
  );
}
