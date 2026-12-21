import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isBindingElement,
  isCallExpression,
  isDeleteExpression,
  isElementAccessExpression,
  isIdentifier,
  isParameterDeclaration,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isSpreadElement,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { eitherOf } from './closed-immutable.ts';
import {
  globalCallee,
  isMember,
  isWrittenFunction,
  memberName,
  sourcesOf,
} from './closed-kept-carried.ts';
import { ANSWERS, ITERATING } from './closed-kept-lists.ts';
import { functionOf, namedBy } from './closed-kept-names.ts';
import { usedPerCall, writingCall } from './closed-kept.ts';
import { targetsOf } from './kept-code.ts';
import { insideOf, useOf } from './uses.ts';

/**
 * Whether a write the rules of sharing find is plainly one of what the module holds (`writesPlainly`),
 * and runs again once the module loaded (`runsAgain`), as the closed rule of a `shared` module asks
 * (`closed-settled.ts`). Those rules take a doubt for a write, as it costs a route its sharing alone:
 * `state.seen.push(id)` is one of `ROWS`, an import, of `const state = { rows: ROWS, seen: [] }`. Here
 * it would refuse an application that worked. What is written is the module's where it is reached by
 * this list alone, of which those rules tell a copy, written by no one else, from what it is of:
 *
 * - what a name of its top level holds, an import or a global, and any member of that; what a method
 *   answers of it that answers an element (`find`, `get`), or itself (`sort`); and an element of a
 *   list of its elements, `[...ROWS]`, `ROWS.filter(…)`, `Object.values(BY)`;
 * - what a function holds by a name given one of these once — a default is a giving too — where it is
 *   declared, by a pattern too, or by an assignment or a loop; a parameter is given what each call
 *   hands it, but of a function written in place that a list's method hands each element, its
 *   element, though not a reduction's first, which the function answered last;
 * - either of two values a condition answers where it is written, `(given ?? ROWS).push(row)`, and
 *   what `&&` and `,` answer there, their right, below a member or in a method's answer too,
 *   `(given ?? DEFAULTS).rows.push(row)`: a name given a choice is a doubt, as it may hold either;
 * - of an import's (`Lean`), what a reduction of no start answers too, an element of what it is
 *   called on, as the function it is handed may answer its first.
 */

/**
 * Of whose value a write is asked: the module's own, of which a doubt is no write, or an import's,
 * of which a doubt is one, as nothing heals it (`closed-settled-imports.ts`).
 */
type Lean = 'import' | 'own';

/** What a name a function declares is given, and the steps from that to its value. */
type Source = ReturnType<typeof sourcesOf>[number];

/**
 * The operators whose left is not what is written into where they stand: `&&`'s is falsy there,
 * `,`'s is not answered.
 */
const RIGHT: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.CommaToken,
]);

/** The language's functions that answer a list of what the one value they are given holds. */
const LISTING: ReadonlySet<string> = new Set(['Array.from', 'Object.values']);

/** A function's `call` and `apply`, which call it as a method of what they are given first. */
export const BORROWING: ReadonlySet<string> = new Set(['apply', 'call']);

/**
 * The methods of the language's own prototypes that write nothing of what they are called for,
 * borrowed by `call` or `apply`, by their names: they change none of it, call no function the code
 * hands them, and answer a truth, a number or text, nothing of what it holds — `has`, `includes`,
 * `indexOf`, `join`, `toString` and their kin; and a pattern's `exec` and `test`, which move a
 * pattern of the flag `g` or `y` alone, as `ownWrittenAt` reads it (`closed-settled-imports.ts`).
 */
const READING: ReadonlySet<string> = new Set([
  'exec',
  'has',
  'hasOwnProperty',
  'includes',
  'indexOf',
  'isPrototypeOf',
  'join',
  'lastIndexOf',
  'propertyIsEnumerable',
  'test',
  'toLocaleString',
  'toString',
]);

/**
 * The symbols of a pattern's methods that write nothing of the pattern, borrowed: `[Symbol.search]`
 * puts back where it starts, `[Symbol.split]` and `[Symbol.matchAll]` copy it; and
 * `[Symbol.match]` and `[Symbol.replace]`, which move a pattern of the flag `y` and no `g` alone,
 * as `ownWrittenAt` reads it.
 */
const PATTERN_SYMBOLS: ReadonlySet<string> = new Set([
  'Symbol.match',
  'Symbol.matchAll',
  'Symbol.replace',
  'Symbol.search',
  'Symbol.split',
]);

/** The methods that answer a list of elements of what they are called on, and of nothing else. */
const COPYING: ReadonlySet<string> = new Set([
  'filter',
  'slice',
  'toReversed',
  'toSorted',
  'values',
]);

/**
 * The name each name a function declares is plainly given a value of, read once a lean: `null` of
 * none.
 */
const NAMES: Readonly<Record<Lean, WeakMap<Identifier, Identifier | null>>> = {
  import: new WeakMap(),
  own: new WeakMap(),
};

/** The names each value is plainly of (`plainOf`), read once a lean, of the choices written there. */
const PLAIN: Readonly<Record<Lean, WeakMap<Expression, readonly Identifier[]>>> = {
  import: new WeakMap(),
  own: new WeakMap(),
};

/** The names each write is plainly of what it writes into, read once a lean. */
const WRITTEN: Readonly<Record<Lean, WeakMap<Node, ReadonlySet<Identifier>>>> = {
  import: new WeakMap(),
  own: new WeakMap(),
};

/**
 * Whether `name` is a parameter, or a name a parameter's pattern binds, and so holds what each call
 * hands it beside what the code assigns it: none of a function written in place that a list's
 * method hands each element, but its first of a reduction, which the function answered last. A
 * default, and what the code assigns, are each a source of its own (`sourcesOf`).
 */
function isHanded(name: Identifier): boolean {
  let at: Node = name.parent;
  while (isBindingElement(at)) {
    at = at.parent.parent;
  }
  if (!isParameterDeclaration(at)) {
    return false;
  }
  const fn: Node = at.parent;
  const { parent: call } = useOf(fn);
  if (!isWrittenFunction(fn) || !isCallExpression(call)) {
    return true;
  }
  const handing = ITERATING.get(memberName(insideOf(call.expression)) ?? '');
  return handing === undefined || (handing.accumulates === true && fn.parameters[0] === at);
}

/**
 * What `local`, a name `scope` declares in a function, is plainly given, once: none of a parameter
 * that holds what each call hands it (`isHanded`), nor of a name given twice.
 */
export function givenOnce(local: Identifier, scope: Node): Source | undefined {
  const [source, other] = isHanded(local) ? [] : sourcesOf(local, scope);
  return other === undefined ? source : undefined;
}

/**
 * The name `read` plainly stands for: itself, of the module's top level, an import or a global; of a
 * function's, the name it is given a value of once (`givenOnce`), of no choice.
 */
function plainName(read: Identifier, lean: Lean): Identifier | undefined {
  const named = namedBy(read);
  if (named === undefined || 'held' in named) {
    return named && read;
  }
  const { local, scope } = named;
  const names = NAMES[lean];
  let given = names.get(local);
  if (given === undefined) {
    // None of a name given itself.
    names.set(local, null);
    const source = givenOnce(local, scope);
    const [plain] = source === undefined ? [] : plainOf(source.value, lean, false);
    given = plain ?? null;
    names.set(local, given);
  }
  return given ?? undefined;
}

/** The names `call` plainly answers a value of, or a list of the elements of one. */
function plainAnswer(call: CallExpression, lean: Lean, chooses: boolean): readonly Identifier[] {
  const callee = insideOf(call.expression);
  const global = globalCallee(callee);
  if (global !== undefined) {
    const [given, other] = call.arguments;
    const isListed = LISTING.has(global) && given !== undefined && other === undefined;
    return isListed ? plainOf(given, lean, chooses) : [];
  }
  const name = memberName(callee) ?? '';
  const answer = ANSWERS.get(name);
  const isReduced = lean === 'import' && answer === 'reduced' && call.arguments.length === 1;
  const answersIt = answer === 'element' || answer === 'same' || COPYING.has(name) || isReduced;
  return answersIt && isMember(callee) ? plainOf(callee.expression, lean, chooses) : [];
}

/** What `value` is a member of, or a list of the elements of: `ROWS` of `ROWS[0]` and of `[...ROWS]`. */
function ofWhat(value: Expression): Expression | undefined {
  if (isMember(value)) {
    return value.expression;
  }
  const [only, other] = isArrayLiteralExpression(value) ? value.elements : [];
  return other === undefined && only !== undefined && isSpreadElement(only)
    ? only.expression
    : undefined;
}

/**
 * The names of the module's top level, the imports and the globals that what `node` answers is
 * plainly a value of, or a list of the elements of one (see above), of each choice written there
 * where it `chooses` (`choicesOf`): none of a doubt.
 */
function plainOf(node: Expression, lean: Lean, chooses: boolean): readonly Identifier[] {
  const known = chooses ? PLAIN[lean].get(node) : undefined;
  if (known !== undefined) {
    return known;
  }
  const plain = plainOfAll(node, lean, chooses);
  if (chooses) {
    PLAIN[lean].set(node, plain);
  }
  return plain;
}

/** What `plainOf` reads of `node`, of none read before. */
function plainOfAll(node: Expression, lean: Lean, chooses: boolean): readonly Identifier[] {
  let value = insideOf(node);
  for (let of = ofWhat(value); of !== undefined; of = ofWhat(value)) {
    value = insideOf(of);
  }
  const [only, other] = chooses ? choicesOf(value) : [value];
  if (other !== undefined || only !== value) {
    return choicesOf(value).flatMap((each) => plainOf(each, lean, chooses));
  }
  if (isIdentifier(value)) {
    const name = plainName(value, lean);
    return name === undefined ? [] : [name];
  }
  return isCallExpression(value) ? plainAnswer(value, lean, chooses) : [];
}

/** What the code at `write` gives a value, steps or deletes: a name or a member, each of a pattern's. */
function targetsAt(write: Node): readonly Node[] {
  if (isBinaryExpression(write)) {
    return targetsOf(write.left);
  }
  if (isDeleteExpression(write)) {
    return [write.expression];
  }
  return [
    isPrefixUnaryExpression(write) || isPostfixUnaryExpression(write) ? write.operand : write,
  ];
}

/**
 * What may be given first of `given`, a call's arguments, through what they spread: of a list written
 * there, its first; of a spread of anything else, which may be empty, what it holds and what follows.
 */
export function firstsOf(given: readonly Expression[]): readonly Expression[] {
  const firsts: Expression[] = [];
  const left = [...given];
  for (let first = left.shift(); first !== undefined; first = left.shift()) {
    if (!isSpreadElement(first)) {
      firsts.push(first);
      break;
    }
    const spread = insideOf(first.expression);
    if (isArrayLiteralExpression(spread)) {
      left.unshift(...spread.elements);
    } else {
      firsts.push(spread);
    }
  }
  return firsts;
}

/** The symbol of the language's that `member`, a member read, is read by: `Symbol.match`. */
export function symbolOf(member: Expression): string | undefined {
  return isElementAccessExpression(member)
    ? globalCallee(insideOf(member.argumentExpression))
    : undefined;
}

/**
 * Whether `borrowed`, a function borrowed by `call` or `apply`, is a method of the language's own
 * prototypes that writes nothing of what it is called for (`READING`, `PATTERN_SYMBOLS`):
 * `Array.prototype.includes`, `RegExp.prototype[Symbol.search]`; none of the module's own,
 * whatever its name.
 */
function readsAlone(borrowed: Expression): boolean {
  const owner = isMember(borrowed) ? insideOf(borrowed.expression) : undefined;
  const isPrototype = owner !== undefined && globalCallee(owner)?.endsWith('.prototype') === true;
  const symbol = symbolOf(borrowed);
  const isReader =
    READING.has(memberName(borrowed) ?? '') ||
    (symbol !== undefined && PATTERN_SYMBOLS.has(symbol));
  return isPrototype && isReader;
}

/**
 * What the code at `write` writes, or writes into: of a call, what its method is called on, or is
 * given first; of any other, its targets, whose names are those of what holds them (`plainOf`). Of a
 * method borrowed by `call` or `apply`, `tools.append.call(LIST, n)`, what it is called for, fail
 * closed, but of a method of the language's that writes nothing of it (`readsAlone`),
 * `Array.prototype.includes.call(FILTERS, text)`, nothing: what writes a pattern there is
 * `ownWrittenAt`'s (`closed-settled-imports.ts`).
 */
function writtenInto(write: Node): readonly Expression[] {
  if (isCallExpression(write)) {
    if (writingCall(write) !== undefined) {
      return firstsOf(write.arguments);
    }
    const method = insideOf(write.expression);
    if (!isMember(method)) {
      return [];
    }
    const borrowed = BORROWING.has(memberName(method) ?? '')
      ? insideOf(method.expression)
      : undefined;
    if (borrowed === undefined || !isMember(borrowed)) {
      return [method.expression];
    }
    return readsAlone(borrowed) ? [] : firstsOf(write.arguments);
  }
  return targetsAt(write) as readonly Expression[];
}

/**
 * What `value`, written into where it stands, of no parentheses or assertion around it, may be:
 * either of a choice, the right of `&&` and of `,`.
 */
export function choicesOf(value: Expression): readonly Expression[] {
  return isBinaryExpression(value) && RIGHT.has(value.operatorToken.kind)
    ? [value.right]
    : (eitherOf(value) ?? [value]);
}

/**
 * Whether `node`, written into where it stands, is plainly of what the module holds (see above): of
 * `name`, an import read there, where one is given.
 */
export function isPlainlyOf(node: Expression, name?: Identifier): boolean {
  if (name === undefined) {
    return plainOf(node, 'own', true).length > 0;
  }
  return plainOf(node, 'import', true).includes(name);
}

/** The names `write` is plainly of what it writes into, of `lean`, read once. */
function writtenRoots(write: Node, lean: Lean): ReadonlySet<Identifier> {
  let roots = WRITTEN[lean].get(write);
  if (roots === undefined) {
    roots = new Set(writtenInto(write).flatMap((into) => plainOf(into, lean, true)));
    WRITTEN[lean].set(write, roots);
  }
  return roots;
}

/**
 * Whether `write`, a write the rules of sharing find, is plainly of what the module holds (see above):
 * of `name`, an import read where it stands, where one is given.
 */
export function writesPlainly(write: Node, name?: Identifier): boolean {
  return name === undefined
    ? writtenRoots(write, 'own').size > 0
    : writtenRoots(write, 'import').has(name);
}

/**
 * Whether the code at `node` runs each time a function is called: none in a function written in place
 * that a list's method is handed as the module loads, `IDS.forEach((id) => { BY.set(id, {}); })`.
 */
export function runsAgain(node: Node): boolean {
  let at = node;
  while (usedPerCall(at)) {
    const fn = functionOf(at);
    const call = fn === undefined ? at : useOf(fn).parent;
    const method = isCallExpression(call) ? memberName(insideOf(call.expression)) : undefined;
    if (call === at || !ITERATING.has(method ?? '')) {
      return true;
    }
    at = call;
  }
  return false;
}
