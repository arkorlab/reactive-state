import {
  type CallExpression,
  type Expression,
  isAccessExpression,
  isArrayLiteralExpression,
  isArrowFunction,
  isAwaitExpression,
  isCallExpression,
  isExpression,
  isIdentifier,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isVariableDeclaration,
  type Node,
  type ObjectLiteralElementLike,
} from 'typescript/ast';

import { literalName, unwrapped } from './bounded.ts';
import { ANSWERS, CHANGING, ITERATING } from './closed-kept-lists.ts';
import { mayMakeCollection } from './collection-values.ts';
import { useOf } from './uses.ts';
import { branchArms } from './write-branch-arms.ts';
import { writeOf } from './write-targets.ts';

/**
 * How the closed rule of what both parts of a route middleware bind (`closed-middleware.ts`) reads a
 * value both parts hold, of its own syntax: what an initializer may make where it is evaluated, and
 * whether a read of a value is of a member of it at a time — as `params` is read, past an `await`
 * too, as Next.js hands a page its `params` as a promise and a value that is none answers itself.
 */

/** What a literal both parts read makes of primitives alone: a list, or an object. */
type Primitives = 'list' | 'object';

/**
 * Whether `value` may answer an object or a list it makes: itself, an arm's, or read off another;
 * or a name of `rests`, which a rest of the context's pattern binds a list or an object of, made anew
 * in each part that binds it — `tail` of `{ params: { slug: [first, ...tail] } }`.
 */
export function mayBeMade(value: Expression, rests: ReadonlySet<string>): boolean {
  const made = unwrapped(value);
  if (isIdentifier(made)) {
    return rests.has(made.text);
  }
  const within = isAccessExpression(made) ? [made.expression] : branchArms(made);
  return within === undefined
    ? mayMakeCollection(made)
    : within.some((each) => mayBeMade(each, rests));
}

/** Whether `member`, of an object written there, holds no object or list made there. */
function holdsPrimitive(member: ObjectLiteralElementLike, rests: ReadonlySet<string>): boolean {
  if (isShorthandPropertyAssignment(member)) {
    return (
      member.objectAssignmentInitializer === undefined &&
      isIdentifier(member.name) &&
      !rests.has(member.name.text)
    );
  }
  return isPropertyAssignment(member) && !mayBeMade(member.initializer, rests);
}

/** What the arms of a branch make of primitives alone: an object where one does; none where one holds more. */
function primitivesOfArms(
  arms: readonly Expression[],
  rests: ReadonlySet<string>,
): Primitives | undefined {
  let kind: Primitives = 'list';
  for (const arm of arms) {
    const ofArm = primitivesOf(arm, rests);
    if (ofArm === undefined) {
      return undefined;
    }
    if (ofArm === 'object') {
      kind = 'object';
    }
  }
  return kind;
}

/**
 * What `value`, which may make an object or a list (`mayBeMade`), makes of primitives alone, as the
 * literal writes it, of each answer it may give: a list where none is an object; none where one holds
 * an object or a list made there, a spread, a method or an accessor, or is read off one made there.
 * An answer may be no literal — a name, text, `params.items` — which a constant both parts read, or a
 * name of the context, is that the rule asks of on its own; a name of `rests` is a list each part
 * makes; and what else a member may hold the split refuses itself, but literals and the params
 * (`checkComputedOnce`).
 */
export function primitivesOf(
  value: Expression,
  rests: ReadonlySet<string>,
): Primitives | undefined {
  const made = unwrapped(value);
  const arms = branchArms(made);
  if (arms !== undefined) {
    return primitivesOfArms(arms, rests);
  }
  if (isArrayLiteralExpression(made)) {
    const primitive = made.elements.every(
      (each) => !isSpreadElement(each) && !mayBeMade(each, rests),
    );
    return primitive ? 'list' : undefined;
  }
  if (isObjectLiteralExpression(made)) {
    const primitive = made.properties.every((member) => holdsPrimitive(member, rests));
    return primitive ? 'object' : undefined;
  }
  return isAccessExpression(made) && mayBeMade(made, rests) ? undefined : 'list';
}

/** What of `value`, of each answer it may give, is read off an object or a list made there, `{ … }[key]`; none of none. */
export function readOffMade(value: Expression, rests: ReadonlySet<string>): Expression | undefined {
  const made = unwrapped(value);
  if (isAccessExpression(made)) {
    return mayBeMade(made.expression, rests) ? made : undefined;
  }
  const arms = branchArms(made);
  if (arms === undefined) {
    return undefined;
  }
  for (const arm of arms) {
    const off = readOffMade(arm, rests);
    if (off !== undefined) {
      return off;
    }
  }
  return undefined;
}

/**
 * Where `read` is used past what wraps it alike (`useOf`), and past an `await`: of a value that is no
 * promise, it answers the value.
 */
function readAt(read: Node): { readonly at: Node; readonly parent: Node } {
  let use = useOf(read);
  while (isAwaitExpression(use.parent)) {
    use = useOf(use.parent);
  }
  return use;
}

/**
 * Whether `handed`, the function a list's method is handed first, is handed no list: an arrow written
 * there — of no `arguments` and no `this` of its own — of no rest, and of no parameter at `place`,
 * where the method hands the list (`ITERATING`).
 */
function handsNoList(handed: Expression | undefined, place: number): boolean {
  const given = handed === undefined ? undefined : unwrapped(handed);
  return (
    given !== undefined &&
    isArrowFunction(given) &&
    given.parameters.length <= place &&
    given.parameters.every((parameter) => parameter.dotDotDotToken === undefined)
  );
}

/**
 * The methods of the language's that answer none of what they are called on (`ANSWERS`) but a list
 * or an iterator of their own, of text: which a list's reading may not answer either.
 */
const ANSWERING_LISTS: ReadonlySet<string> = new Set(['match', 'matchAll', 'split']);

/**
 * Whether `call`, of the method `name` of a list of primitives, only reads it: a method of the
 * language's that changes nothing (`CHANGING`) and answers an element of it or none of it, but no
 * list, no object and no iterator (`ANSWERS`) — not a copy, nor what a reduction answers — and
 * hands no function it is given the list.
 */
function readsList(name: string | undefined, call: CallExpression): boolean {
  const answer = name === undefined ? undefined : ANSWERS.get(name);
  if (
    name === undefined ||
    (answer !== 'element' && answer !== 'none') ||
    CHANGING.has(name) ||
    ANSWERING_LISTS.has(name)
  ) {
    return false;
  }
  const place = ITERATING.get(name)?.list;
  return place === undefined || handsNoList(call.arguments[0], place);
}

/**
 * Whether `read`, of a value both parts hold, is of a member of it that is neither written nor
 * called — of a `list` of primitives, called but by a method that only reads it (`readsList`) — or of
 * a pattern of an object of no rest, past an `await`: `params.key`, `params['key']`, one by a key the
 * code computes, `const { key } = await params`.
 */
export function readsMember(read: Node, list = false): boolean {
  const { at, parent } = readAt(read);
  if (isAccessExpression(parent)) {
    const { at: member, parent: use } = useOf(parent);
    if (parent.expression !== at || !isExpression(member) || writeOf(member) !== undefined) {
      return false;
    }
    if (isTaggedTemplateExpression(use) && use.tag === member) {
      return false;
    }
    const name = isPropertyAccessExpression(parent) ? parent.name.text : literalName(parent);
    return !isCallExpression(use) || use.expression !== member || (list && readsList(name, use));
  }
  return (
    isVariableDeclaration(parent) &&
    isObjectBindingPattern(parent.name) &&
    parent.name.elements.every((each) => each.dotDotDotToken === undefined)
  );
}
