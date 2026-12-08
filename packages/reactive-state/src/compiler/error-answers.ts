import {
  type Expression,
  isArrayLiteralExpression,
  isSpreadElement,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { ANY, inElement, isItself, type Path, under, WITHIN } from './write-paths.ts';

/**
 * What an error the language's constructors make holds of what they are handed, as the walk of what
 * holds a value reads a global of the language's (`language-answers.ts`), called or constructed —
 * by `Reflect.construct` too, of a list an array's literal writes: its `cause`, what the options
 * handed hold of it — `new Error(message, { cause: box }).cause` — of an `AggregateError`, its
 * `errors`, an array made for it of the elements of what it is handed first, and of a
 * `SuppressedError`, its `error` and its `suppressed`, what it is handed first and second; nothing
 * else of it, its message text. A spread at or before the place of what it holds hands anything
 * within it, and so may an argument after it, which the spread's length may bring to the place.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** The language's constructors of errors whose options, handed second, may give a `cause`. */
const CAUSED: ReadonlySet<string> = new Set([
  'DOMException',
  'Error',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
]);

/** Of each other constructor of errors, its members of what it is handed, by place. */
const HANDED: ReadonlyMap<string, ReadonlyMap<string, number>> = new Map([
  ['AggregateError', new Map([['cause', 2]])],
  [
    'SuppressedError',
    new Map([
      ['error', 0],
      ['suppressed', 1],
    ]),
  ],
]);

/** Whether `path`, landing in an error, may land in its member `name`: by it, any, anywhere within. */
function landsIn(path: Path, name: string): boolean {
  const [key] = path.keys;
  return key === name || key === ANY || (key === undefined && path.below);
}

/** The members of what `global` makes of what it is handed, by place; none of another global. */
function membersOf(global: string): ReadonlyMap<string, number> | undefined {
  return CAUSED.has(global) ? new Map([['cause', 1]]) : HANDED.get(global);
}

/**
 * What `given` holds at `place` where `path` lands within it: what stands there, of a member `name`
 * of options (`within` a member of it), or, of a spread at or before it, anything within the spread
 * and each argument after it that a spread's length may bring to the place — one stands as many
 * places before its own as spreads stand before it.
 */
function handedAt<Reach>(
  given: readonly Expression[],
  place: number,
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const first = given.findIndex((each, index) => index <= place && isSpreadElement(each));
  if (first === -1) {
    const at = given[place];
    return at === undefined ? [] : parts(at, path);
  }
  const found: Reach[] = [];
  let spreads = 0;
  for (const [index, each] of given.entries()) {
    if (index >= first && index - spreads <= place) {
      found.push(...(isSpreadElement(each) ? parts(each.expression, WITHIN) : parts(each, path)));
    }
    spreads += isSpreadElement(each) ? 1 : 0;
  }
  return found;
}

/**
 * What `Reflect.construct` makes of what it is given (`given`) holds where `path` lands in it, of a
 * constructor of errors it is handed first: of a list an array's literal writes, as that constructor
 * makes it (`erroredOf`); of another list, anything within it; none of another constructor.
 */
function reflectedOf<Reach>(
  given: readonly Expression[],
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] | undefined {
  const [made, list] = given;
  const named = made === undefined ? undefined : globalPathOf(unwrapped(made));
  const maker = named?.join('.');
  const listed = list === undefined ? undefined : unwrapped(list);
  if (listed === undefined || maker === undefined || membersOf(maker) === undefined) {
    return undefined;
  }
  return isArrayLiteralExpression(listed)
    ? erroredOf(maker, listed.elements, path, parts)
    : parts(listed, WITHIN);
}

/**
 * What an error `global` makes of what it is given (`given`) holds where `path` lands in it (see
 * above); none of a global no constructor of errors.
 */
export function erroredOf<Reach>(
  global: string,
  given: readonly Expression[],
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] | undefined {
  if (global === 'Reflect.construct') {
    return reflectedOf(given, path, parts);
  }
  const members = membersOf(global);
  if (members === undefined) {
    return undefined;
  }
  const past = inElement(path);
  const found: Reach[] = [];
  for (const [member, place] of members) {
    // The options of a `cause`: what they hold at it.
    const at = member === 'cause' ? under('cause', past) : past;
    found.push(...(landsIn(path, member) ? handedAt(given, place, at, parts) : []));
  }
  if (global === 'AggregateError' && !isItself(past) && landsIn(path, 'errors')) {
    // Of `errors`, an element of what it is handed first.
    const element = under(ANY, inElement(past));
    found.push(...handedAt(given, 0, element, parts));
  }
  return found;
}
