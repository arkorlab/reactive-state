import {
  type CallExpression,
  type Expression,
  type Identifier,
  isAssignmentOperator,
  isBinaryExpression,
  isCallExpression,
  isDeleteExpression,
  isExpression,
  isIdentifier,
  isLiteralExpression,
  isNamespaceImport,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyDeclaration,
  isVariableDeclaration,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { BUILT_INS, PLATFORM_ALIKE } from './built-ins.ts';
import {
  type Carried,
  carriedBy,
  globalCallee,
  handedBeside,
  isMember,
  memberName,
  readOff,
} from './closed-kept-carried.ts';
import {
  CHANGING,
  DRIZZLE_CHANGING,
  KEYED_WRITES,
  SETTLING,
  WRITING_FUNCTIONS,
} from './closed-kept-lists.ts';
import { namedBy, topDeclarationOf } from './closed-kept-names.ts';
import { constantOf } from './declared-names.ts';
import { runsPerCall, targetsOf } from './kept-code.ts';
import type { KnownKind } from './known-exports.ts';
import { insideOf } from './uses.ts';

/**
 * What the code at a node writes in place of what a module holds (`writtenAtNode`, `writesAt`), as
 * the closed rules of what a module keeps between calls (`closed-kept-declared.ts`), of what one
 * module writes of another's (`closed-writes.ts`) and of what a shell's holds a value by
 * (`closed-held.ts`) read it: a value the module holds is a name its top level declares or imports, a
 * global's (`closed-kept-names.ts`), or what a name a function declares stands for of one
 * (`closed-kept-carried.ts`); and it is written, following no call, by
 *
 * - an assignment of it, or of a member of it, `delete`, `++` and `--`;
 * - a method of the language's that changes it (`CHANGING`), its functions that write what they are
 *   given first (`WRITING_FUNCTIONS`), and a changing method borrowed,
 *   `Array.prototype.push.call(…)`.
 *
 * A constant of a primitive and an enum are written by none; of Drizzle's, a value a builder made or
 * the application's database (`KeptReading`) is written by a write of a member, or a method of a
 * builder's that changes it (`DRIZZLE_CHANGING`), alone, and a member of a module's whole that
 * a builder made, `fragments.COUNTED`, by a method of either list; and a member of the language's
 * or the platforms' own globals called (`BUILT_INS`, `PLATFORM_ALIKE`) — `Reflect.set`,
 * `console.clear` — is a function's call, of no value they hold. Which of it runs each time a
 * function is called is `usedPerCall`'s to say.
 */

/** What the rule is told of Drizzle, and of the exports the compile has read, beside the code. */
export interface KeptReading {
  /**
   * Whether `name`, of `file`'s top level or an import of it, is what a builder of Drizzle's made —
   * or, where `member` is given, whether the member `member` read off it is, `name` being the whole
   * of a module.
   */
  readonly built: (file: string, name: string, member?: string) => boolean;
  /** The names `sourceFile` holds the application's database by. */
  readonly handlesOf: (sourceFile: SourceFile) => ReadonlySet<string>;
  /** The names `sourceFile` holds the application's Drizzle of the database by. */
  readonly clientsOf: (sourceFile: SourceFile) => ReadonlySet<string>;
  /**
   * What the export `name` of `specifier`, as `file` imports it by its name, is by the list of
   * known exports: none of one the list does not name, nor where what is installed is none it read
   * (`SharingContext.known`). Where no one tells, of none.
   */
  readonly known?:
    | ((specifier: string, name: string, file: string) => KnownKind | undefined)
    | undefined;
}

/**
 * How a write is read: what the rules are told of Drizzle, of which values a module holds the reader
 * asks, and what their declarations show.
 */
export interface UseReading extends KeptReading {
  /** Whether the reader asks of `carried`: of every value, where none is given. */
  readonly asks?: ((carried: Carried) => boolean) | undefined;
  /**
   * Whether `carried` is of a constant the code writes whole, each use of which is followed
   * (`closed-part-uses.ts`): a method it is called on is read there, which tells a function the
   * constant holds by the name from the language's.
   */
  readonly isFollowed?: ((carried: Carried) => boolean) | undefined;
}

/** Whether the reader asks of `carried` (`UseReading.asks`). */
function asked(carried: Carried, reading: UseReading): boolean {
  return reading.asks?.(carried) ?? true;
}

/** How the rule reads a use of one kind of node: the value it keeps. */
type Use = (node: Node, reading: UseReading) => Carried | undefined;

/** A function's `call` and `apply`, which call it as a method of what they are given first. */
const BORROWING: ReadonlySet<string> = new Set(['apply', 'call']);

/**
 * Whether `carried` is Drizzle's: a value a builder made, or the application's database — a name
 * the module holds it by, or a constant of a member of one, `const rows = db.todos`.
 */
export function isDrizzle(carried: Carried, reading: KeptReading): boolean {
  if (carried.held.kind === 'global') {
    return false;
  }
  const sourceFile = carried.name.getSourceFile();
  const { text } = carried.name;
  const handles = reading.handlesOf(sourceFile);
  const of = carried.held.of?.text;
  return (
    handles.has(text) ||
    (of !== undefined && handles.has(of)) ||
    reading.built(sourceFile.fileName, text)
  );
}

/** Whether `carried` is the value or a part of it, of no copy's: a write of it writes the value. */
function isTop(carried: Carried): boolean {
  return carried.depth === 0;
}

/**
 * `carried`, a value written into, of the key `key` names where it is written itself: a literal's
 * text, `null` of any other key, or of none given.
 */
function writtenKey(carried: Carried, key: Expression | undefined): Carried {
  const named = key === undefined ? undefined : insideOf(key);
  const text = named !== undefined && isLiteralExpression(named) ? named.text : null;
  return readOff(carried, text);
}

/**
 * The value the module holds that a write of `target` writes: the name of one, given another value
 * itself (`Carried.given`), or a member of what holds it — of each value what holds it may carry,
 * one of no copy's (`isTop`) — of the member's key (`Carried.key`).
 */
function writtenAt(target: Node, reading: UseReading): Carried | undefined {
  const value = isExpression(target) ? insideOf(target) : target;
  if (isIdentifier(value)) {
    const named = namedBy(value);
    const held: Carried | undefined =
      named !== undefined && 'held' in named && !named.held.settled
        ? { depth: 0, given: true, held: named.held, name: value, whole: true }
        : undefined;
    return held !== undefined && asked(held, reading) ? held : undefined;
  }
  if (!isMember(value)) {
    return undefined;
  }
  // Of the value itself, the member written; what the reader asks of is the value of its key.
  const key = memberName(value) ?? null;
  const keyed = (each: Carried): Carried => readOff(each, key);
  const carried = carriedBy(value.expression, (each) => isTop(each) && asked(keyed(each), reading));
  return carried === undefined ? undefined : keyed(carried);
}

/**
 * The value the module holds that `target`, a value a function writes into, is — none of a copy —
 * of the key the function is given (`writtenKey`).
 */
function writtenInto(
  target: Expression | undefined,
  key: Expression | undefined,
  reading: UseReading,
): Carried | undefined {
  const carried =
    target === undefined
      ? undefined
      : carriedBy(target, (each) => isTop(each) && asked(writtenKey(each, key), reading));
  return carried === undefined ? undefined : writtenKey(carried, key);
}

/** Of an assignment, the value it writes (`writtenAt`), of each of its targets. */
function assignedTo(node: Node, reading: UseReading): Carried | undefined {
  if (!isBinaryExpression(node) || !isAssignmentOperator(node.operatorToken.kind)) {
    return undefined;
  }
  for (const target of targetsOf(node.left)) {
    const written = writtenAt(target, reading);
    if (written !== undefined) {
      return written;
    }
  }
  return undefined;
}

/** Of `++` and `--`, the value they write. */
function stepKept(node: Node, reading: UseReading): Carried | undefined {
  if (!isPrefixUnaryExpression(node) && !isPostfixUnaryExpression(node)) {
    return undefined;
  }
  const counts =
    node.operator === SyntaxKind.PlusPlusToken || node.operator === SyntaxKind.MinusMinusToken;
  return counts ? writtenAt(node.operand, reading) : undefined;
}

/** Of `delete`, the value it writes. */
function deleteKept(node: Node, reading: UseReading): Carried | undefined {
  return isDeleteExpression(node) ? writtenAt(node.expression, reading) : undefined;
}

/**
 * Whether `carried` is of a global of the language's or the platforms' alike (`BUILT_INS`,
 * `PLATFORM_ALIKE`) — `Reflect`, `console` — whose members are its own functions: a call of one,
 * `Reflect.set(target, …)`, calls a function of no value the global holds.
 */
function isOwnGlobal(carried: Carried): boolean {
  const { text } = carried.name;
  return carried.held.kind === 'global' && (BUILT_INS.has(text) || PLATFORM_ALIKE.has(text));
}

/** The name that `declared`, a constant of the module's top level, is given alone: `cart` of `const ops = cart`. */
function renamedOf(declared: Identifier): Identifier | undefined {
  const { parent } = declared;
  const constant =
    isVariableDeclaration(parent) && parent.name === declared && constantOf(parent)
      ? parent.initializer
      : undefined;
  const value = constant === undefined ? undefined : insideOf(constant);
  return value !== undefined && isIdentifier(value) ? topDeclarationOf(value) : undefined;
}

/**
 * The import of the whole of a module, `cart` of `import * as cart from './cart'`, that `name`
 * reads, by the import's name or by a constant given that name alone, `const ops = cart`: none of a
 * name that may hold another value, a condition's or a `let`'s.
 */
function namespaceOf(name: Identifier): Identifier | undefined {
  const seen = new Set<Identifier>();
  let declared = topDeclarationOf(name);
  while (declared !== undefined && !seen.has(declared)) {
    if (isNamespaceImport(declared.parent)) {
      return declared;
    }
    seen.add(declared);
    declared = renamedOf(declared);
  }
  return undefined;
}

/** Whether `carried` is the whole of a module an import names (`namespaceOf`). */
function isNamespace(carried: Carried): boolean {
  return carried.whole && namespaceOf(carried.name) !== undefined;
}

/**
 * Whether `carried` is a member read off the whole of a module by its name (`namespaceOf`) that a
 * builder of Drizzle's made, as the module that declares it shows: `fragments.COUNTED` of
 * `import * as fragments`, as `COUNTED` of `import { COUNTED }` is.
 */
function isBuiltMember(carried: Carried, reading: KeptReading): boolean {
  const { key } = carried;
  if (typeof key !== 'string') {
    return false;
  }
  const whole = namespaceOf(carried.name);
  return whole !== undefined && reading.built(whole.getSourceFile().fileName, whole.text, key);
}

/**
 * Whether a call of the method `name` of `carried` writes it: where the method changes it — of
 * Drizzle's, where it is a method of a builder's that does, and of a member of a module's whole a
 * builder made, where it is either, `fragments.COUNTED.mapWith(Number)`. None of a copy's, which
 * changes the copy, nor of a module's whole, `cart.add(id)` of `import * as cart`, which calls a
 * function the module exports, nor of a constant whose uses are followed, `api.delete(id)`
 * (`UseReading.isFollowed`).
 */
function methodWrites(carried: Carried, name: string, reading: UseReading): boolean {
  if (
    !isTop(carried) ||
    isOwnGlobal(carried) ||
    isNamespace(carried) ||
    reading.isFollowed?.(carried) === true
  ) {
    return false;
  }
  if (isDrizzle(carried, reading)) {
    return DRIZZLE_CHANGING.has(name);
  }
  return CHANGING.has(name) || (DRIZZLE_CHANGING.has(name) && isBuiltMember(carried, reading));
}

/**
 * Of a call of a method of a value the module holds, that value, of each value what the method is
 * called on may carry, where the call writes it (`methodWrites`).
 */
function methodKept(call: CallExpression, reading: UseReading): Carried | undefined {
  const method = insideOf(call.expression);
  const name = memberName(method);
  if (name === undefined || !isMember(method)) {
    return undefined;
  }
  return carriedBy(
    method.expression,
    (each) => methodWrites(each, name, reading) && asked(each, reading),
  );
}

/**
 * Of a call of the language's that writes what it is given first — `Object.assign(target, …)`, a
 * changing method borrowed, `Array.prototype.push.call(target, …)` — that target, and the key it
 * is given second where it writes one member (`KEYED_WRITES`).
 */
export function writingCall(
  call: CallExpression,
): { readonly target: Expression | undefined; readonly key: Expression | undefined } | undefined {
  const callee = insideOf(call.expression);
  const [first, second] = call.arguments;
  const global = globalCallee(callee);
  if (global !== undefined && WRITING_FUNCTIONS.has(global)) {
    return { key: KEYED_WRITES.has(global) ? second : undefined, target: first };
  }
  const borrowed =
    isMember(callee) &&
    BORROWING.has(memberName(callee) ?? '') &&
    CHANGING.has(memberName(insideOf(callee.expression)) ?? '');
  return borrowed ? { key: undefined, target: first } : undefined;
}

/** Of a call of the language's that writes what it is given first (`writingCall`), the value it writes. */
function functionKept(call: CallExpression, reading: UseReading): Carried | undefined {
  const writing = writingCall(call);
  return writing === undefined ? undefined : writtenInto(writing.target, writing.key, reading);
}

/**
 * Of a call that hands the function it is handed first what a module holds, that value, of whatever
 * depth, taken as written: what a promise's `then`, `catch` or `finally` is called of, what a timer
 * is handed after its delay and the `this` a list's method is handed (`handedBeside`) — the
 * function may give it a member or write into it, which the rule does not follow, so it fails
 * closed, `setTimeout((fn) => { fn.last = id; }, 0, viewerName)` each time a function is called.
 */
function handedOnKept(call: CallExpression, reading: UseReading): Carried | undefined {
  const callee = insideOf(call.expression);
  const settles = isMember(callee) && SETTLING.has(memberName(callee) ?? '');
  const handed = [...(settles ? [callee.expression] : []), ...handedBeside(callee, call.arguments)];
  for (const each of handed) {
    const found = carriedBy(each, (carried) => asked(carried, reading));
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** Of a call, what it writes or changes of what a module holds, or hands on to be written. */
function callWrites(node: Node, reading: UseReading): Carried | undefined {
  return isCallExpression(node)
    ? (methodKept(node, reading) ?? functionKept(node, reading) ?? handedOnKept(node, reading))
    : undefined;
}

/** How the rule reads each kind of node that writes in place what a module holds. */
const WRITES: ReadonlyMap<SyntaxKind, Use> = new Map<SyntaxKind, Use>([
  [SyntaxKind.BinaryExpression, assignedTo],
  [SyntaxKind.CallExpression, callWrites],
  [SyntaxKind.DeleteExpression, deleteKept],
  [SyntaxKind.PostfixUnaryExpression, stepKept],
  [SyntaxKind.PrefixUnaryExpression, stepKept],
]);

/**
 * The value a module holds that the code at `node` writes in place — an assignment, `++` and `--`,
 * `delete`, a changing method, a function of the language's that writes — wherever it runs: none it
 * hands on.
 */
export function writtenAtNode(node: Node, reading: UseReading): Carried | undefined {
  return WRITES.get(node.kind)?.(node, reading);
}

/** Whether `one` and `other` are one value read alike: by the same name read, of the same keys. */
function isAlike(one: Carried, other: Carried): boolean {
  return one.name === other.name && one.key === other.key && one.nextKey === other.nextKey;
}

/**
 * Each value a module holds that the code at `node` uses as `use` reads it, each once — by the name
 * the code reads it by and the key written of it — in the order it finds them: asked again, of what
 * it has not answered yet, until it answers none.
 */
function eachAt(node: Node, reading: UseReading, use: Use): readonly Carried[] {
  const found: Carried[] = [];
  const known = (each: Carried): boolean => found.some((other) => isAlike(other, each));
  const unasked: UseReading = { ...reading, asks: (each) => !known(each) && asked(each, reading) };
  for (let next = use(node, unasked); next !== undefined; next = use(node, unasked)) {
    found.push(next);
  }
  return found;
}

/** Each value a module holds that the code at `node` writes in place (`writtenAtNode`). */
export function writesAt(node: Node, reading: UseReading): readonly Carried[] {
  return eachAt(node, reading, writtenAtNode);
}

/**
 * Whether the code at `node`, a use of what a module holds, runs each time a function is called: of
 * a field, its initializer.
 */
export function usedPerCall(node: Node): boolean {
  if (isPropertyDeclaration(node)) {
    return node.initializer !== undefined && runsPerCall(node.initializer);
  }
  return runsPerCall(node);
}
