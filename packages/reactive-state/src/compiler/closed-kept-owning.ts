import {
  type BindingElement,
  type CallExpression,
  type Expression,
  type Identifier,
  isAwaitExpression,
  isBindingElement,
  isCallExpression,
  isClassExpression,
  isExpression,
  isFunctionLike,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  type NewExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { eitherOf } from './closed-immutable.ts';
import { declarationsOf } from './closed-imported.ts';
import { isMember, memberName } from './closed-kept-carried.ts';
import { declarationOf, topDeclarationOf } from './closed-kept-names.ts';
import { holdsPlace } from './closed-part-places.ts';
import { declaredOf, valueOf, valuesRead } from './closed-whole.ts';
import type { HolderReading } from './closed-writes-holders.ts';
import { insideOf } from './uses.ts';

/**
 * Whether a receiver the code hands what a module holds to a method of, of a reader's name
 * (`closed-part-calls.ts`: `includes`, `has`, `replace`), may hold a method of that name of its own,
 * as M2 of the closed rule of what a module keeps between calls reads it (`Parts.ownsHandedMethod`;
 * and of a function handed to such a method, `closed-part-answers.ts`). As the constants show it, a
 * value written whole owns what its literal shows (`Parts.ownsMethod`), and so does each object of
 * literals the reading reaches through names and members, and an element of a list by its index
 * (`isMadeOwning`); and fail closed, any method is owned by `this` and `super`, by a member of
 * either, by a member read off a class, a function or an instance of the application's
 * (`declaresMethods`, `closed-whole.ts`), by what a call or a construction of the application's
 * answers, a member of it, awaited, a name given one, and a member read off such a name
 * (`isMadeOwning`, `isNamedMade`), and by a name a pattern takes but a parameter's (`valueOwns`):
 * `this.value.replace(SPACES, ' ')`, `S.label.includes(X)`, `getApi().includes(LIST)`,
 * `fetchUser().catch(() => GUEST)`, `rows().map((key) => ({ key }))`, `HOLDER.api.includes(LIST)` of
 * `const HOLDER = make()`, `const { api } = HOLDER`. Of anything else the code does not show — a
 * parameter, a `let` given its value later, a member read off another name — the method is the
 * language's.
 */

/** What the reading of a receiver is told: the application's code, and what a value the code shows owns. */
export interface Owning {
  readonly reading: HolderReading;
  /** Whether `receiver` holds a method of the name `name` of its own as the constants show it (`Parts.ownsMethod`). */
  readonly owns: (receiver: Expression, name: string) => boolean;
}

/** Whether `node` is `this`, or `super`. */
function isItself(node: Node): boolean {
  return node.kind === SyntaxKind.ThisKeyword || node.kind === SyntaxKind.SuperKeyword;
}

/**
 * Whether `name`, read first of a callee, is of the application's code: declared there, but by a
 * package's import; of one the application's scripts hold and declare in no way the code shows, any.
 */
function isOfApplication(name: Identifier, reading: HolderReading): boolean {
  if (declarationOf(name) === undefined) {
    return false;
  }
  return topDeclarationOf(name) === undefined || (declarationsOf(name, reading)?.length ?? 1) > 0;
}

/**
 * Whether `made`, a call or a construction, is of the application's, which may answer anything: of a
 * function or a class written in place, of `this`, or of what a name of the application's code
 * declares, read first, `getApi()`; and of a method, where what it is called of is made so in turn
 * (`isMadeOwning`), or may own one of the name (`owns`), `api.make()` — not the language's method of
 * a value the code shows, `PATTERN.exec(text)`, `LIST.slice()`. None of the language's, the
 * platform's, a global's or a package's.
 */
function answersOwning(
  made: CallExpression | NewExpression,
  owning: Owning,
  seen: Set<Node>,
): boolean {
  const callee = insideOf(made.expression);
  if (isMember(callee)) {
    const name = memberName(callee);
    const receiver = callee.expression;
    return (
      name === undefined ||
      isMadeOwning(receiver, name, owning, seen) ||
      owning.owns(receiver, name)
    );
  }
  let at = callee;
  while (isCallExpression(at) || isNewExpression(at) || isAwaitExpression(at)) {
    at = insideOf(at.expression);
  }
  if (isFunctionLike(at) || isClassExpression(at) || isItself(at)) {
    return true;
  }
  return isMember(at) || (isIdentifier(at) && isOfApplication(at, owning.reading));
}

/**
 * Whether `receiver`, of a method `name`, may hold one of its own as it is made: an object of
 * literals that shows a member `name`, or one it does not name, a spread (`holdsPlace`),
 * `{ async load() { … }, ...overrides }`; and though no name shows one, read, itself or by a
 * member, of `this` or `super`, or of what a call or a construction of the application's answers
 * (`answersOwning`), `getApi().includes(LIST)`, `(await makeApi()).includes(LIST)`, either of two
 * that may be, `(cache ??= makeApi())`, and a member read off a name given one (`isNamedMade`),
 * `HOLDER.api` of `const HOLDER = make()`; and of a name, or a member an object of literals gives
 * it, what the code gives it so, each in turn (`valueOwns`), `alias` of `const alias = api` of
 * `const api = makeApi()`. Each value once (`seen`).
 */
function isMadeOwning(
  receiver: Expression,
  name: string,
  owning: Owning,
  seen: Set<Node>,
): boolean {
  const value = insideOf(receiver);
  if (isObjectLiteralExpression(value)) {
    return holdsPlace(value, name);
  }
  // Of either of two, `(cache ??= makeApi())`, a condition, either.
  const either = eitherOf(value);
  if (either !== undefined) {
    return either.some((each) => isMadeOwning(each, name, owning, seen));
  }
  let at = value;
  while (isMember(at) || isAwaitExpression(at)) {
    at = insideOf(at.expression);
  }
  if (isItself(at)) {
    return true;
  }
  if (isCallExpression(at) || isNewExpression(at)) {
    return answersOwning(at, owning, seen);
  }
  if (at !== value && isIdentifier(at) && isNamedMade(at, owning, seen)) {
    return true;
  }
  const values = isIdentifier(value)
    ? declaredOf(value, owning.reading).map((each) => valueOf(each))
    : valuesRead(value, owning.reading);
  return values.some((each) => valueOwns(each, name, owning, seen));
}

/**
 * Whether `name`, the start of a member read, is given what `this`, a call or a construction makes
 * (`isMade`): `HOLDER.api` of `const HOLDER = make()`, of
 * `const HOLDER = globalThis.holder ?? make()`. Each value once (`seen`), so a name given a call of a
 * member of itself, `var cursor = cursor.api.next()`, ends.
 */
function isNamedMade(name: Identifier, owning: Owning, seen: Set<Node>): boolean {
  return declaredOf(name, owning.reading).some((each) => {
    // The declaration, not the value `valueOwns` reads, so that the value is still read there:
    // `matcher` of `const { matcher } = options`, `(matcher.delegate ?? matcher).includes(ITEM)`.
    if (seen.has(each)) {
      return false;
    }
    seen.add(each);
    const given = valueOf(each);
    return isExpression(given) && isMade(given, owning, seen);
  });
}

/**
 * Whether `given` is what `this`, a call or a construction makes, a member of it or awaited, as
 * `answersOwning` reads one, or either of two of it, `globalThis.holder ?? make()`.
 */
function isMade(given: Expression, owning: Owning, seen: Set<Node>): boolean {
  let at = insideOf(given);
  const either = eitherOf(at);
  if (either !== undefined) {
    return either.some((each) => isMade(each, owning, seen));
  }
  while (isMember(at) || isAwaitExpression(at)) {
    at = insideOf(at.expression);
  }
  if (isItself(at)) {
    return true;
  }
  return (isCallExpression(at) || isNewExpression(at)) && answersOwning(at, owning, seen);
}

/**
 * Whether `each`, what a name or a member the owning reading follows is given, may hold a method
 * `name` of its own: as the constants show it (`owns`), `APIS[0]` of `const api = APIS[0]`, or as it
 * is made (`isMadeOwning`); and fail closed, any of a name a pattern takes, `const { api } = HOLDER`,
 * `const [api] = APIS`, `for (const { api } of HOLDERS)`, but of a parameter's, which is the
 * language's as a parameter is. Each value once (`seen`).
 */
function valueOwns(each: Node, name: string, owning: Owning, seen: Set<Node>): boolean {
  if (seen.has(each)) {
    return false;
  }
  seen.add(each);
  if (isBindingElement(each)) {
    return !isParameterPattern(each);
  }
  return isExpression(each) && (owning.owns(each, name) || isMadeOwning(each, name, owning, seen));
}

/** Whether `element`, a name a pattern takes, is of a parameter's pattern. */
function isParameterPattern(element: BindingElement): boolean {
  let at: Node = element;
  while (isBindingElement(at)) {
    at = at.parent.parent;
  }
  return isParameterDeclaration(at);
}

/**
 * Whether `receiver`, of a method `name` the code hands what a module holds, may hold one of its own:
 * as the constants show it (`owns`), or as it is made (`isMadeOwning`).
 */
export function receiverOwns(receiver: Expression, name: string, owning: Owning): boolean {
  return owning.owns(receiver, name) || isMadeOwning(receiver, name, owning, new Set());
}
