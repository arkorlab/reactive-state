import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isArrowFunction,
  isCallExpression,
  isElementAccessExpression,
  isForOfStatement,
  isIdentifier,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isReturnStatement,
  isSourceFile,
  isSpreadElement,
  isStringLiteral,
  isTemplateExpression,
  isVariableDeclaration,
  type Node,
  type VariableDeclaration,
  type NewExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { constantInitializer, constantOrigin } from './framed-sources.ts';
import { literalHasNoOwnBody } from './multipart-descriptors.ts';
import { nativeArgumentAt } from './native-call-arguments.ts';
import { TYPED_ARRAY_CONSTRUCTORS } from './native-constructor-ancestors.ts';
import { assignedTo } from './write-declarations.ts';
import {
  answersThis,
  changesThis,
  changesThisUnanswered,
  outermost,
  readsThis,
} from './write-handed-bound.ts';
import {
  type Callable,
  type Callees,
  type Resolved,
  sameNode,
  type Written,
} from './write-handed-formals.ts';
import { nativeWritten } from './write-handed-native-writes.ts';
import { loopAssigned } from './write-handed-patterns.ts';
import { referencesOf } from './write-handed-references.ts';
import { ownedBy, scopeOf } from './write-handed-syntax.ts';
import { membersGiven, prototypesGiven } from './write-members.ts';
import { methodOf } from './written.ts';

/**
 * How a call of one of the language's globals uses what a formal holds, as an argument of it
 * (`write-handed-climb.ts`): it writes it where it changes it or a part of it, may consume a body
 * of it, or runs a function that may write it — one it is also given that may write what it is
 * handed, which it may call with it, or one it runs with it as `this` that may change that; it
 * reads it alone where what it answers is new; and otherwise what it answers may hold it. And
 * whether what a method stores it in is a container of the language's (`writtenContainer`), which
 * functions a call of the language's runs, and how (`nativeHanded`, `nativeReceivers`), and
 * whether one a call borrows may change what it runs with as `this` (`changesReceiver`).
 */

/** How a call of one of the language's globals uses an argument: reads it, answers what holds it, writes it. */
export type NativeUse = 'reads' | 'answers' | 'writes';

/** The language's `JSON.stringify`, whose answer is new text, and which runs a replacer it is given. */
const STRINGIFY = 'JSON.stringify';

/** The language's `Reflect.apply`, which runs what it is given first with what it is given next. */
const REFLECT_APPLY = 'Reflect.apply';

/** The language's `Reflect.construct`, whose native target constructor `nativeUse` reads. */
const REFLECT_CONSTRUCT = 'Reflect.construct';

/** Constructors of the language's whose `Reflect.construct` may run arbitrary code or traps. */
const UNSAFE_CONSTRUCTORS: ReadonlySet<string> = new Set(['Function', 'Proxy']);

/**
 * The functions of the language's globals whose answer is new and holds nothing it is given — text,
 * a number, a boolean, a parsed copy — and that change nothing they are given; and `Math` and
 * `Intl`, of every function.
 */
const FRESH: ReadonlySet<string> = new Set([
  'Array.isArray',
  'BigInt',
  'Boolean',
  'console.debug',
  'console.error',
  'console.info',
  'console.log',
  'console.warn',
  'Date',
  'Date.parse',
  'Date.UTC',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'Headers',
  'isFinite',
  'isNaN',
  'JSON.parse',
  'Number',
  'Number.isFinite',
  'Number.isInteger',
  'Number.isNaN',
  'Number.isSafeInteger',
  'Number.parseFloat',
  'Number.parseInt',
  'Object.getOwnPropertyNames',
  'Object.getOwnPropertySymbols',
  'Object.hasOwn',
  'Object.is',
  'Object.isExtensible',
  'Object.isFrozen',
  'Object.isSealed',
  'Object.keys',
  'parseFloat',
  'parseInt',
  'Reflect.has',
  'Reflect.ownKeys',
  'RegExp',
  'String',
  STRINGIFY,
  'TextDecoder',
  'TextEncoder',
  'URL',
  'URLSearchParams',
]);

/** The functions of the language's globals that may consume a body they are given, or its stream. */
const CONSUMING: ReadonlySet<string> = new Set(['fetch', 'Request', 'Response']);

/**
 * The arguments the language's functions call with what they are given, by their global paths: a
 * mapper — of a typed array's `from` too — a replacer, a reviver, what groups; a timer's function,
 * handed what the timer is given past its delay, and a microtask's, both run later; and
 * `Promise.try`'s, handed what it is given past the function.
 */
const CALLED_BY_PATH: ReadonlyMap<string, readonly number[]> = new Map<string, readonly number[]>([
  ['Array.from', [1]],
  ['Array.fromAsync', [1]],
  ['JSON.parse', [1]],
  ['Map.groupBy', [1]],
  ['Object.groupBy', [1]],
  ['Promise', [0]],
  ['Promise.try', [0]],
  ['queueMicrotask', [0]],
  ['setImmediate', [0]],
  ['setInterval', [0]],
  ['setTimeout', [0]],
  [REFLECT_APPLY, [0]],
  [STRINGIFY, [1]],
  ...[...TYPED_ARRAY_CONSTRUCTORS].map((name) => [`${name}.from`, [1]] as const),
]);

/** The methods of the language's arrays, `Map`s and `Set`s that call the function they are given first with what they hold. */
export const CALLBACKS: ReadonlySet<string> = new Set([
  'every',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'flatMap',
  'forEach',
  'map',
  'reduce',
  'reduceRight',
  'some',
  'sort',
  'toSorted',
]);

/** The first argument alone. */
const FIRST: readonly number[] = [0];

/** The arguments the language's methods call with what they hold or are given, by their names. */
const CALLED_BY_METHOD: ReadonlyMap<string, readonly number[]> = new Map([
  ...[...CALLBACKS, 'catch', 'finally'].map((name) => [name, FIRST] as const),
  ['replace', [1]],
  ['replaceAll', [1]],
  ['then', [0, 1]],
]);

/** Where a function of the language's runs one it is given with what it is given elsewhere as `this`: their positions. */
interface Receiving {
  readonly called: number;
  readonly receiver: number;
}

/** A mapper, given second, run with what is given third as `this`. */
const MAPPER: Receiving = { called: 1, receiver: 2 };

/** A callback, given first, run with what is given next as `this`. */
const CALLBACK: Receiving = { called: 0, receiver: 1 };

/**
 * The functions of the language's that run a function they are given with what they are given
 * elsewhere as `this`, by their global paths: `JSON.stringify`'s replacer, run on each object that
 * holds a key it writes — one around what it is given first, that, and each object within it;
 * `Array.from`'s mapper and a typed array's, on the `thisArg` they are given. `JSON.parse`'s reviver
 * runs on what the parse makes, new.
 */
const RECEIVING_BY_PATH: ReadonlyMap<string, Receiving> = new Map<string, Receiving>([
  ['Array.from', MAPPER],
  ['Array.fromAsync', MAPPER],
  [STRINGIFY, { called: 1, receiver: 0 }],
  ...[...TYPED_ARRAY_CONSTRUCTORS].map((name) => [`${name}.from`, MAPPER] as const),
]);

/** The methods of the language's arrays, `Map`s and `Set`s that run the function they are given first with the `thisArg` they are given next as `this`. */
const RECEIVING_BY_METHOD: ReadonlySet<string> = new Set([
  'every',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'flatMap',
  'forEach',
  'map',
  'some',
]);

/** The language's containers whose methods store what they are given: arrays, `Map`s and `Set`s. */
const CONTAINERS: ReadonlySet<string> = new Set(['Array', 'Map', 'Set', 'WeakMap', 'WeakSet']);

/**
 * Whether `receiver`, which a call of its method `name` is made on, is a container of the
 * language's the file writes, whose `name` is the language's own: a variable no code assigns again,
 * initialized with an array or a construction of an array, a `Map` or a `Set`, of which no code
 * assigns a member `name`, one by a key the compile cannot read, or its prototype — `__proto__`,
 * `Object.setPrototypeOf`, `Reflect.setPrototypeOf` (`prototypesGiven`). Not a formal's, which the
 * caller holds, nor one of the application's.
 */
export function writtenContainer(receiver: Expression, name: string, callees: Callees): boolean {
  const at = unwrapped(receiver);
  if (!isIdentifier(at)) return false;
  const declaration = frameDeclarationOf(at);
  if (declaration === undefined || !isVariableDeclaration(declaration)) return false;
  const { initializer } = declaration;
  if (initializer === undefined || !isIdentifier(declaration.name)) return false;
  // One the code assigns again may come to hold anything.
  if (assignedTo(declaration, at).length > 0 || loopAssigned(declaration)) return false;
  const made = unwrapped(initializer);
  const container =
    isArrayLiteralExpression(made) ||
    (isNewExpression(made) && CONTAINERS.has(callees.nativePathOf(made.expression) ?? ''));
  return (
    container &&
    confined(declaration.name, declaration, new Set()) &&
    prototypesGiven(at).length === 0 &&
    membersGiven(at).every((given) => {
      const [key] = given.path;
      if (key !== undefined) return key !== name && key !== '__proto__';
      // An assignment inside an unread element cannot replace this method unless it installs a
      // member by its name or changes a prototype. A direct unread write is still open.
      const last = given.path.at(-1);
      return last !== undefined && last !== name && last !== '__proto__' && last !== 'prototype';
    })
  );
}

/**
 * Whether the container `name` binds stays where the code reads it: each read of it is a member's
 * receiver — read, called or written, which `membersGiven` vets — an iteration of it, its answer by
 * the function that declares it, or a `const` alias of it read so in turn. None hands it on, or puts
 * it where other code may replace a method of it.
 */
function confined(name: Identifier, declaration: VariableDeclaration, seen: Set<Node>): boolean {
  if (seen.has(declaration)) return true;
  seen.add(declaration);
  const scope = declaration.getSourceFile();
  const around = scopeOf(declaration);
  return referencesOf({ name, declaration, scope }).every((use) => {
    const at = outermost(use);
    const { parent } = at;
    const member = isPropertyAccessExpression(parent) || isElementAccessExpression(parent);
    if ((member && parent.expression === at) || isSpreadElement(parent)) return true;
    if (isForOfStatement(parent) && parent.expression === at) return true;
    if (isReturnStatement(parent))
      return !isSourceFile(around) && ownedBy(parent, around as Callable);
    return isVariableDeclaration(parent) && aliasConfined(parent, at, seen);
  });
}

/** Whether `alias`, a declaration `at` initializes, is a `const` alias that stays where the code reads it (`confined`). */
function aliasConfined(alias: VariableDeclaration, at: Node, seen: Set<Node>): boolean {
  const { name } = alias;
  if (!sameNode(alias.initializer, at) || !isIdentifier(name)) return false;
  return constantInitializer(name) !== undefined && confined(name, alias, seen);
}

/** Whether `fn`, as `written` reads it, may write what it is handed at any formal. */
export function writesAny(fn: Node, written: (fn: Node) => Written): boolean {
  const formals = written(fn);
  return formals.positions.size > 0 || formals.returned.size > 0 || formals.from !== undefined;
}

/**
 * How `node`, where it is a call of one of the language's globals — by itself, an alias or an
 * import of one (`nativePathOf`) — that `value` is an argument of, uses it; `undefined` of
 * another node.
 */
export function nativeUse(
  node: Node,
  value: Node,
  callees: Callees,
  written: (fn: Node) => Written,
): NativeUse | undefined {
  if (!isCallExpression(node) && !isNewExpression(node)) return undefined;
  const given: readonly Node[] = node.arguments ?? [];
  if (node.expression === value || !given.includes(value)) return undefined;
  const direct = callees.nativePathOf(node.expression);
  // `Reflect.construct` of code of the application's falls through to `handedUse` (`invocationsOf`).
  const path = direct === REFLECT_CONSTRUCT ? constructedNative(node, value, callees) : direct;
  if (path === undefined) return undefined;
  const changed = nativeWritten(node);
  if (consumesBody(node, value, path, callees) || changed.some((each) => containsNode(value, each)))
    return 'writes';
  // What `Reflect.apply` hands its target as `this`, the target may change.
  const [target, receiver] = given;
  if (
    path === REFLECT_APPLY &&
    receiver === value &&
    target !== undefined &&
    changesReceiver(callees.functionsOf(target as Expression, []))
  )
    return 'writes';
  if (runsWriting(node, value, callees, written)) return 'writes';
  return CONSUMING.has(path) || freshNative(path) ? 'reads' : 'answers';
}

/** Only a body argument, Request input or options that may supply a body can be consumed. */
function consumesBody(
  call: CallExpression | NewExpression,
  value: Node,
  path: string,
  callees: Callees,
): boolean {
  if (!CONSUMING.has(path)) return false;
  if (callees.nativePathOf(call.expression) === REFLECT_CONSTRUCT) return true;
  const given = call.arguments ?? [];
  const first = nativeArgumentAt(call, given, 0);
  if (
    first.some(
      (each) => containsNode(value, each) && (path === 'Response' || !urlInput(each, callees)),
    )
  )
    return true;
  return (
    path !== 'Response' &&
    nativeArgumentAt(call, given, 1).some(
      (each) => containsNode(value, each) && optionsMayHaveBody(each),
    )
  );
}

/** Ordinary URL strings and source-known URL objects carry no body. */
function urlInput(value: Expression, callees: Callees): boolean {
  const at = constantOrigin(value) ?? unwrapped(value);
  return (
    isStringLiteral(at) ||
    isNoSubstitutionTemplateLiteral(at) ||
    isTemplateExpression(at) ||
    (isNewExpression(at) && callees.nativePathOf(at.expression) === 'URL')
  );
}

/** Unread options or a literal with an explicit prototype may supply an inherited body. */
function optionsMayHaveBody(value: Expression): boolean {
  const at = unwrapped(value);
  return (
    !isObjectLiteralExpression(at) ||
    at.properties.some((each) => isPrototypeEntry(each)) ||
    !literalHasNoOwnBody(at)
  );
}

/** Whether `inner` lies within `outer`, in the same file. */
function containsNode(outer: Node, inner: Node): boolean {
  return (
    inner.getSourceFile() === outer.getSourceFile() &&
    inner.pos >= outer.pos &&
    inner.end <= outer.end
  );
}

/**
 * The global path of the language's constructor `call` runs through `Reflect.construct`, where
 * `value` is its argument list and any third constructor argument names the same constructor:
 * `undefined` where it constructs code of the application's or what this cannot tell.
 */
function constructedNative(call: Node, value: Node, callees: Callees): string | undefined {
  if (!isCallExpression(call)) return undefined;
  const [made, list, prototypeFrom, ...rest] = call.arguments;
  if (made === undefined || isSpreadElement(made)) return undefined;
  if (list === undefined || value !== list || isSpreadElement(list)) return undefined;
  if (rest.some((each) => isSpreadElement(each))) return undefined;
  const target = callees.nativePathOf(made);
  if (target === undefined || UNSAFE_CONSTRUCTORS.has(target)) return undefined;
  return safePrototypeTarget(prototypeFrom, target, callees) ? target : undefined;
}

/** Whether `prototypeFrom`, of `Reflect.construct`, is omitted or names `target` itself. */
function safePrototypeTarget(
  prototypeFrom: Expression | undefined,
  target: string,
  callees: Callees,
): boolean {
  if (prototypeFrom === undefined) return true;
  if (isSpreadElement(prototypeFrom)) return false;
  return callees.nativePathOf(prototypeFrom) === target;
}

/**
 * Whether a call of the language's that is given `value` runs a function that may write it: one it
 * is also given that may write what it is handed, or one it calls that the compile does not read
 * (`argumentWrites`); one the code does not write out (`nativeHanded`); one it runs with `value` —
 * or a list that holds it — as `this` that may change that (`nativeReceivers`).
 */
function runsWriting(
  call: Node,
  value: Node,
  callees: Callees,
  written: (fn: Node) => Written,
): boolean {
  const handed = nativeHanded(call, callees);
  if (handed === undefined) return true;
  const writing = handed.some(
    ({ node, called }) => node !== value && argumentWrites(node, called, callees, written),
  );
  if (writing) return true;
  return nativeReceivers(call, callees).some(
    ({ callback, receiver }) =>
      receiver === value && changesReceiver(callees.functionsOf(callback, [])),
  );
}

/** Whether what a call of the language's global `path` answers is new and holds nothing it is given (`FRESH`). */
export function freshNative(path: string): boolean {
  return FRESH.has(path) || path.startsWith('Math.') || path.startsWith('Intl.');
}

/**
 * A function of the language's a call runs, and what it hands it in turn: its global path and its
 * name; what it is given, `undefined` of a list the code does not write out; the list, where what
 * it is given is what that holds.
 */
interface Run {
  readonly path: string | undefined;
  readonly name: string | undefined;
  readonly given: readonly Expression[] | undefined;
  readonly list: Expression | undefined;
}

/**
 * The functions of the language's `call` runs: what it calls, and what `call`, `apply` or
 * `Reflect.apply` borrows — `Array.prototype.map.call(list, run)` — given what follows the
 * receiver, or what the list holds, from the first on.
 */
function runsOf(call: Node, callees: Callees): readonly Run[] {
  if (!isCallExpression(call) && !isNewExpression(call)) return [];
  const direct: Run = {
    path: callees.nativePathOf(call.expression),
    name: isCallExpression(call) ? methodOf(call) : undefined,
    given: call.arguments ?? [],
    list: undefined,
  };
  const lent = isCallExpression(call) ? lentRun(call, direct, callees) : undefined;
  return lent === undefined ? [direct] : [direct, lent];
}

/** What `call` borrows and runs — of `call`, `apply` and `Reflect.apply` — and what it gives it. */
function lentRun(call: CallExpression, direct: Run, callees: Callees): Run | undefined {
  const [first, second, third] = call.arguments;
  if (direct.path === REFLECT_APPLY) return listRun(first, third, callees);
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  if (
    first !== undefined &&
    (direct.name === 'call' || direct.name === 'apply') &&
    isSpreadElement(first)
  )
    return { ...namedRun(callee.expression, callees), given: undefined, list: undefined };
  if (direct.name === 'call') {
    const named = namedRun(callee.expression, callees);
    return { ...named, given: call.arguments.slice(1), list: undefined };
  }
  return direct.name === 'apply' ? listRun(callee.expression, second, callees) : undefined;
}

/** What runs `fn` with what `list` holds: its elements, where the code writes it out as an array; none this can read of another. */
function listRun(
  fn: Expression | undefined,
  list: Expression | undefined,
  callees: Callees,
): Run | undefined {
  if (fn === undefined) return undefined;
  const named = namedRun(fn, callees);
  if (list === undefined) return { ...named, given: [], list: undefined };
  const at = unwrapped(list);
  return { ...named, given: isArrayLiteralExpression(at) ? at.elements : undefined, list: at };
}

/** The function `fn` names: its global path, and its name — the last of its path, or the member it reads. */
function namedRun(fn: Expression, callees: Callees): Pick<Run, 'name' | 'path'> {
  const path = callees.nativePathOf(fn);
  return { path, name: path?.split('.').at(-1) ?? frameMemberName(unwrapped(fn)) };
}

/** The positions at which `run` calls what it is given (`CALLED_BY_PATH`, `CALLED_BY_METHOD`). */
function calledIn(run: Run): readonly number[] {
  const byPath = CALLED_BY_PATH.get(run.path ?? '') ?? [];
  return [...byPath, ...(CALLED_BY_METHOD.get(run.name ?? '') ?? [])];
}

/** A function a call of the language's is given, and whether it calls it. */
export interface HandedFunction {
  readonly node: Expression;
  readonly called: boolean;
}

/**
 * What a call of the language's is given that it may run (`runsOf`) — each argument, and each
 * element of a list `apply` or `Reflect.apply` hands on — with whether it calls it: a mapper, a
 * replacer, what groups, a timer's function, an array's or a Promise's callback, the replacer
 * `replace` is given; none of a hole. `undefined` where it may call one the code does not write
 * out: in a list of another kind, or at or past a spread.
 */
export function nativeHanded(call: Node, callees: Callees): readonly HandedFunction[] | undefined {
  const handed: HandedFunction[] = [];
  for (const run of runsOf(call, callees)) {
    const called = calledIn(run);
    const { given } = run;
    const hidden =
      given === undefined ||
      called.some((at) => given.slice(0, at + 1).some((each) => isSpreadElement(each)));
    if (hidden && called.length > 0) return undefined;
    const listed = given ?? [];
    for (const [index, each] of listed.entries())
      if (!isSpreadElement(each) && !isOmittedExpression(each))
        handed.push({ node: each, called: called.includes(index) });
  }
  return handed;
}

/** A function a call of the language's runs with what it is given elsewhere as `this`, and that: the receiver, or a list it lies in. */
export interface HandedReceiver {
  readonly callback: Expression;
  readonly receiver: Expression;
}

/**
 * The functions a call of the language's runs with what it is given elsewhere as `this`
 * (`runsOf`): `JSON.stringify`'s replacer, `Array.from`'s and a typed array's mapper, an array's,
 * a `Map`'s or a `Set`'s callback given a `thisArg` — with what each runs on: the receiver, or a
 * list `apply` or `Reflect.apply` hands on, wherever it lies in it.
 */
export function nativeReceivers(call: Node, callees: Callees): readonly HandedReceiver[] {
  return runsOf(call, callees).flatMap((run) => {
    const byMethod = RECEIVING_BY_METHOD.has(run.name ?? '') ? CALLBACK : undefined;
    return [RECEIVING_BY_PATH.get(run.path ?? ''), byMethod].flatMap((receiving) => {
      if (receiving === undefined) return [];
      const callback = run.given?.[receiving.called];
      const receiver = run.given?.[receiving.receiver];
      if (callback === undefined || receiver === undefined) return [];
      if (isSpreadElement(callback) || isOmittedExpression(callback)) return [];
      return [{ callback, receiver: run.list ?? receiver }];
    });
  });
}

/**
 * Whether `argument`, which a call of the language's is given, may write what it is handed: a
 * function the compile reads that writes a formal; where the call calls it (`called`), one it does
 * not read too.
 */
export function argumentWrites(
  argument: Expression,
  called: boolean,
  callees: Callees,
  written: (fn: Node) => Written,
): boolean {
  const { functions, unread } = callees.functionsOf(argument, []);
  return (called && unread) || functions.some((fn) => writesAny(fn, written));
}

/**
 * Whether what a call borrows, `resolved`, may change what it runs with as `this`: it may be
 * unread, or change it (`changesThis`) as it runs — not an arrow, whose `this` is the code's
 * around it, nor a generator, whose body runs as what the call answers is iterated.
 */
export function changesReceiver(resolved: Resolved): boolean {
  return resolved.unread || resolved.functions.some((fn) => runsWith(fn) && changesThis(fn));
}

/**
 * Whether what a call of the language's runs with what it is given elsewhere as `this`, `resolved`,
 * may change that but by answering it, or a part of it, which what the call answers then holds
 * (`changesThisUnanswered`): one the compile does not read, or one that changes it otherwise — not
 * an arrow, nor a generator, as `changesReceiver` reads them.
 */
export function writesReceiver(resolved: Resolved): boolean {
  return (
    resolved.unread || resolved.functions.some((fn) => runsWith(fn) && changesThisUnanswered(fn))
  );
}

/**
 * Whether what a call borrows, `resolved`, may answer what it runs with as `this`, or a part of it
 * (`answersThis`): a generator that reads `this` answers it in what it iterates.
 */
export function answersReceiver(resolved: Resolved): boolean {
  return resolved.functions.some((fn) => {
    if (generates(fn)) return readsThis(fn);
    return runsWith(fn) && answersThis(fn);
  });
}

/** Whether `fn` runs its body with what a call hands it as `this` as the call runs: no arrow, no generator. */
function runsWith(fn: Node): boolean {
  return !isArrowFunction(fn) && !generates(fn);
}

/** Whether `fn` is a generator, whose call answers what runs its body as it is iterated. */
function generates(fn: Node): boolean {
  const { asteriskToken } = fn as { readonly asteriskToken?: Node };
  return asteriskToken !== undefined;
}
