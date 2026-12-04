import {
  type ArrayLiteralExpression,
  type ArrowFunction,
  type Expression,
  type FunctionExpression,
  isArrayLiteralExpression,
  isArrowFunction,
  isClassExpression,
  isFunctionExpression,
  isNewExpression,
  isNumericLiteral,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPrefixUnaryExpression,
  isSpreadElement,
  isStringLiteral,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { keyName } from './write-member-names.ts';
import { ANY, entered, INDEX, left, type Path } from './write-paths.ts';

/**
 * What the language's steps that select elements of what they are handed answer of an array's
 * literal written there that spreads nothing, where a write lands in it (`language-answers.ts`):
 * `at`, the element of the index the code spells — counted from the end too, `at(-1)` — itself,
 * which nothing moves before `at` reads it; `slice`, an element of the places the bounds the code
 * spells copy; what iterating it hands at a place, of a set the language makes of it too, where no
 * element before the place may drop out as one the set holds already; and whether a callback `find`
 * is handed matches none. Of anything else, an element of the index the code spells, or any.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** The element a place of a list holds: none of a place past its end or of a hole. */
interface Placed {
  readonly element: Expression | undefined;
}

/** `source` where it is an array's literal written there that spreads nothing; none of another. */
function listOf(source: Expression): ArrayLiteralExpression | undefined {
  const at = unwrapped(source);
  return isArrayLiteralExpression(at) && !at.elements.some((each) => isSpreadElement(each))
    ? at
    : undefined;
}

/** The element `list` holds at `place`: none past its end or of a hole. */
function elementAt(list: ArrayLiteralExpression, place: number): Expression | undefined {
  const element = list.elements[place];
  return element === undefined || isOmittedExpression(element) ? undefined : element;
}

/** How far from the end a place `index` counts, `-1` of the last: none of anything else. */
function fromEnd(index: Expression): number | undefined {
  return isPrefixUnaryExpression(index) &&
    index.operator === SyntaxKind.MinusToken &&
    isNumericLiteral(index.operand) &&
    INDEX.test(index.operand.text)
    ? Number(index.operand.text)
    : undefined;
}

/**
 * The place `index` names, as `at` reads it, of `list` where the code shows its length: counted from
 * the start; from the end, of a literal that spreads nothing — `at(-0)` the first; none of another.
 */
function placeOf(index: Expression, list: ArrayLiteralExpression | undefined): number | undefined {
  const named = keyName(index);
  if (named !== undefined && INDEX.test(named)) {
    return Number(named);
  }
  const back = list === undefined ? undefined : fromEnd(index);
  if (list === undefined || back === undefined) {
    return undefined;
  }
  const place = back === 0 ? 0 : list.elements.length - back;
  return place >= 0 ? place : undefined;
}

/** What `at`, called of `receiver` and handed `given`, answers where `path` lands in it (see above). */
export function pickedOf<Reach>(
  receiver: Expression,
  given: readonly Expression[],
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] {
  const [first] = given;
  const list = listOf(receiver);
  const place =
    first === undefined || isSpreadElement(first) ? undefined : placeOf(unwrapped(first), list);
  if (place === undefined) {
    return parts(receiver, entered(ANY, path));
  }
  if (list === undefined) {
    return parts(receiver, entered(String(place), path));
  }
  const element = elementAt(list, place);
  return element === undefined ? [] : parts(element, path);
}

/**
 * The place a bound `slice` is handed names of a list of `length` elements, as `slice` reads it:
 * `fallback` where it is handed none; counted from the end of one the code spells so, `-0` the
 * first; none of a bound the code does not spell.
 */
function boundOf(
  bound: Expression | undefined,
  length: number,
  fallback: number,
): number | undefined {
  if (bound === undefined) {
    return fallback;
  }
  const at = unwrapped(bound);
  const named = keyName(at);
  if (named !== undefined && INDEX.test(named)) {
    return Math.min(Number(named), length);
  }
  const back = fromEnd(at);
  if (back === undefined) {
    return undefined;
  }
  return back === 0 ? 0 : Math.max(length - back, 0);
}

/**
 * What `slice`, called of `receiver` and handed `given`, answers where `path` lands in an element of
 * it, of an array's literal and bounds the code spells (see above): of the place `path` names, the
 * element copied there alone, none past what it copies; of any place, each it copies. `undefined`
 * where the code shows neither, or `path` lands in no element: the caller reads every element.
 */
export function slicedOf<Reach>(
  receiver: Expression,
  given: readonly Expression[],
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] | undefined {
  const list = listOf(receiver);
  const [key] = path.keys;
  if (
    list === undefined ||
    key === undefined ||
    (key !== ANY && !INDEX.test(key)) ||
    given.some((each) => isSpreadElement(each))
  ) {
    return undefined;
  }
  const { length } = list.elements;
  const [first, second] = given;
  const start = boundOf(first, length, 0);
  const end = boundOf(second, length, length);
  if (start === undefined || end === undefined) {
    return undefined;
  }
  const places = key === ANY ? [...list.elements.keys()].slice(start, end) : [start + Number(key)];
  const rest = left(path);
  return places.flatMap((place) => {
    const element = place < end ? elementAt(list, place) : undefined;
    return element === undefined ? [] : parts(element, rest);
  });
}

/** Whether `element`, an element of a list, makes an object of its own, which no other one is. */
function makesOwn(element: Expression | undefined): boolean {
  const at = element === undefined ? undefined : unwrapped(element);
  return (
    at !== undefined &&
    (isObjectLiteralExpression(at) ||
      isArrayLiteralExpression(at) ||
      isArrowFunction(at) ||
      isFunctionExpression(at) ||
      isClassExpression(at))
  );
}

/**
 * The list a set the language makes is made of, `new Set([…])`, where the code shows it whole: an
 * array's literal written there that spreads nothing.
 */
function setListOf(source: Expression): ArrayLiteralExpression | undefined {
  const at = unwrapped(source);
  if (!isNewExpression(at) || globalPathOf(unwrapped(at.expression))?.join('.') !== 'Set') {
    return undefined;
  }
  const [list] = at.arguments ?? [];
  return list === undefined || isSpreadElement(list) ? undefined : listOf(list);
}

/**
 * The element iterating `source` hands at the place `path` names (see above): of an array's literal
 * written there, its element of the place; of a set made of one, the same where each element before
 * it makes an object of its own, so that none drops out. `undefined` where the code shows neither,
 * or `path` names no place.
 */
export function iteratedAt(source: Expression, path: Path): Placed | undefined {
  const [key] = path.keys;
  if (key === undefined || !INDEX.test(key)) {
    return undefined;
  }
  const place = Number(key);
  const list = listOf(source);
  if (list !== undefined) {
    return { element: elementAt(list, place) };
  }
  const made = setListOf(source);
  const kept = made?.elements.slice(0, place).every((each) => makesOwn(each));
  return made === undefined || kept !== true ? undefined : { element: elementAt(made, place) };
}

/** The literals that match nothing as they stand: `false`, `null`, what `void` answers. */
const FALSY: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.FalseKeyword,
  SyntaxKind.NullKeyword,
  SyntaxKind.VoidExpression,
]);

/** Whether `answer`, what a callback answers, is one that matches nothing: a falsy literal. */
function falsyAt(answer: Expression): boolean {
  const at = unwrapped(answer);
  return (
    FALSY.has(at.kind) ||
    (isNumericLiteral(at) && Number(at.text) === 0) ||
    (isStringLiteral(at) && at.text === '') ||
    globalPathOf(at)?.join('.') === 'undefined'
  );
}

/**
 * Whether `fn`, a callback written where `find` is handed it, of the answers of its own `answers`,
 * matches none: no `async` function nor a generator, which answer an object, and each answer a falsy
 * literal — of none, falling off its end, `undefined`.
 */
export function matchesNone(
  fn: ArrowFunction | FunctionExpression,
  answers: readonly Expression[],
): boolean {
  const asynchronous = fn.modifiers?.some((each) => each.kind === SyntaxKind.AsyncKeyword) === true;
  const generator = isFunctionExpression(fn) && fn.asteriskToken !== undefined;
  return !asynchronous && !generator && answers.every((each) => falsyAt(each));
}
