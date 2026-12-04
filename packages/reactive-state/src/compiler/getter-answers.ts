import {
  type ArrowFunction,
  type ConstructorDeclaration,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type GetAccessorDeclaration,
  isArrowFunction,
  isAsExpression,
  isBlock,
  isClassDeclaration,
  isClassExpression,
  isComputedPropertyName,
  isConstructorDeclaration,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSatisfiesExpression,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isVariableDeclaration,
  isYieldExpression,
  type MethodDeclaration,
  type Node,
  type PropertyName,
  SyntaxKind,
  type VariableDeclaration,
  type YieldExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { constantOf, readsOf } from './declared-names.ts';
import { standing } from './primitive-writes.ts';
import { trapsFor } from './proxy-handlers.ts';
import { memberName } from './write-member-names.ts';

/**
 * What the getters the code writes answer, as the walk of what holds a value reads them
 * (`written-aliases.ts`, `write-members.ts`, `described-answers.ts`): of an object's literal's member
 * `get inner() { … }`, and of a descriptor's literal, `{ get: () => … }`, `{ get() { … } }` — what each
 * `return` of its own answers, not one of a function within it; and so what a function a call runs
 * answers (`written-aliases.ts`), and what a generator yields (`yieldsOf`). Within a getter a walk
 * follows, `this` is what it is told of (`withSelf`, `selfOf`): of an object's literal's, the
 * literal; of a descriptor's, what the function of descriptors answers.
 */

/** A function a descriptor's literal gives for its getter: `get() { … }`, `get: () => …`. */
export type Getter = ArrowFunction | FunctionExpression | MethodDeclaration;

/**
 * What gives the code within it a `this` of its own: a function but an arrow, which takes the one
 * around it, a class's body, and the module.
 */
const OWN_THIS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ClassDeclaration,
  SyntaxKind.ClassExpression,
  SyntaxKind.ClassStaticBlockDeclaration,
  SyntaxKind.Constructor,
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.FunctionExpression,
  SyntaxKind.GetAccessor,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.SetAccessor,
  SyntaxKind.SourceFile,
]);

/** The getters a walk follows as it goes, and what `this` is within each, the innermost last. */
const SELVES: { readonly getter: Node; readonly self: Expression }[] = [];

/** A function a getter's body may hold, whose `return`s are its own. */
function opensFunction(node: Node): boolean {
  return (
    isArrowFunction(node) ||
    isFunctionExpression(node) ||
    isFunctionDeclaration(node) ||
    isMethodDeclaration(node) ||
    isGetAccessorDeclaration(node) ||
    isSetAccessorDeclaration(node) ||
    isConstructorDeclaration(node) ||
    isClassExpression(node) ||
    isClassDeclaration(node)
  );
}

/** The getter whose own `return` `node` is, where it stands in one: none in another function. */
export function enclosingGetter(node: Node): GetAccessorDeclaration | undefined {
  let at = node.parent;
  while (!opensFunction(at)) {
    at = at.parent;
  }
  return isGetAccessorDeclaration(at) ? at : undefined;
}

/** What `getter`, or a function, answers: an arrow's expression, or each `return` of its own. */
export function returnsOf(
  getter:
    | ArrowFunction
    | ConstructorDeclaration
    | FunctionDeclaration
    | FunctionExpression
    | GetAccessorDeclaration
    | MethodDeclaration,
): readonly Expression[] {
  const { body } = getter;
  if (body === undefined) {
    return [];
  }
  if (!isBlock(body)) {
    return [body];
  }
  const answers: Expression[] = [];
  const visit = (node: Node): void => {
    if (isReturnStatement(node) && node.expression !== undefined) {
      answers.push(node.expression);
    }
    if (!opensFunction(node)) {
      node.forEachChild(visit);
    }
  };
  body.forEachChild(visit);
  return answers;
}

/** Whether `fn` has a `return` of its own that answers nothing, `return;`: not one of a function within it. */
export function returnsNothing(
  fn: ArrowFunction | FunctionDeclaration | FunctionExpression | MethodDeclaration,
): boolean {
  // An arrow's expression is its answer: no `return` of its own, but of a function it may be.
  if (fn.body === undefined || !isBlock(fn.body)) {
    return false;
  }
  let found = false;
  const visit = (node: Node): void => {
    found ||= isReturnStatement(node) && node.expression === undefined;
    if (!found && !opensFunction(node)) {
      node.forEachChild(visit);
    }
  };
  fn.body.forEachChild(visit);
  return found;
}

/** The `yield`s of a generator's (`fn`) own body: not of a function within it. */
export function yieldsOf(
  fn: FunctionDeclaration | FunctionExpression | MethodDeclaration,
): readonly YieldExpression[] {
  const yields: YieldExpression[] = [];
  const visit = (node: Node): void => {
    if (isYieldExpression(node)) {
      yields.push(node);
    }
    if (!opensFunction(node)) {
      node.forEachChild(visit);
    }
  };
  fn.body?.forEachChild(visit);
  return yields;
}

/** The getter a descriptor's literal (`descriptor`) gives; none of any other. */
export function gettersOf(descriptor: Expression): readonly Getter[] {
  const literal = unwrapped(descriptor);
  if (!isObjectLiteralExpression(literal)) {
    return [];
  }
  return literal.properties.flatMap((member): readonly Getter[] => {
    if (isMethodDeclaration(member)) {
      return memberName(member.name) === 'get' ? [member] : [];
    }
    if (!isPropertyAssignment(member) || memberName(member.name) !== 'get') {
      return [];
    }
    const fn = unwrapped(member.initializer);
    return isArrowFunction(fn) || isFunctionExpression(fn) ? [fn] : [];
  });
}

/** What gives a `this` (`node`) its own: the function — past the arrows — class or module it is in. */
export function thisOwnerOf(node: Node): Node {
  let owner = node.parent;
  while (!OWN_THIS.has(owner.kind)) {
    owner = owner.parent;
  }
  return owner;
}

/**
 * What `read` answers, `this` within `getter` read as `self` as it runs (`selfOf`) — none of a
 * getter a walk follows already, within itself.
 */
export function withSelf<Reach>(
  getter: Node,
  self: Expression,
  read: () => readonly Reach[],
): readonly Reach[] {
  if (SELVES.some((each) => each.getter === getter)) {
    return [];
  }
  SELVES.push({ getter, self });
  try {
    return read();
  } finally {
    SELVES.pop();
  }
}

/**
 * The methods the language calls of an object of its own accord: as it makes the object text or a
 * number, JSON, takes it on as a promise, steps it as an iterator — and, by a well-known symbol
 * (`IMPLICIT_SYMBOLS`), as it makes it a primitive, iterates it, asks `instanceof` of it, or a method
 * of text it is handed to as a pattern, `'x'.replace(pattern, '')`, calls it.
 */
const IMPLICIT: ReadonlySet<string> = new Set([
  'next',
  'return',
  'then',
  'throw',
  'toJSON',
  'toLocaleString',
  'toString',
  'valueOf',
]);
const IMPLICIT_SYMBOLS: ReadonlySet<string> = new Set([
  'asyncIterator',
  'hasInstance',
  'iterator',
  'match',
  'matchAll',
  'replace',
  'search',
  'split',
  'toPrimitive',
]);

/**
 * Whether `name`, a member's, names a method the language calls of its own accord (see above): by
 * its text, written as a key too, `['toString']`, or a well-known symbol.
 */
function runsImplicitly(name: PropertyName | undefined): boolean {
  if (name === undefined) {
    return false;
  }
  const key = isComputedPropertyName(name) ? unwrapped(name.expression) : undefined;
  if (
    key !== undefined &&
    isPropertyAccessExpression(key) &&
    isIdentifier(key.expression) &&
    key.expression.text === 'Symbol'
  ) {
    return IMPLICIT_SYMBOLS.has(key.name.text);
  }
  const text = memberName(name);
  return text !== undefined && IMPLICIT.has(text);
}

/** The member a function expression (`fn`) is the value of, past parentheses and assertions. */
function memberOf(fn: Node): Node {
  let at = fn;
  while (
    isParenthesizedExpression(at.parent) ||
    isAsExpression(at.parent) ||
    isSatisfiesExpression(at.parent)
  ) {
    at = at.parent;
  }
  return isPropertyAssignment(at.parent) && at.parent.initializer === at ? at.parent : fn;
}

/**
 * What a `this` (`node`) is, outside a walk that follows the function (`selfOf`), in a getter of
 * an object's literal, which a read of its member runs, `local.value`, and in a method of one the
 * language calls of its own accord — `${local}` runs `toString`, `await local` its `then` (see
 * above), a trap of a proxy's handler (`trapsFor`), a member's function expression as a method: the
 * literal; none of another `this`. A setter runs only where a write of the member reaches it, which
 * the checks of what a write runs follow apart; another method, where a call of it does
 * (`held-methods.ts`).
 */
export function accessorSelfOf(node: Node): Expression | undefined {
  const owner = thisOwnerOf(node);
  const member = isFunctionExpression(owner) ? memberOf(owner) : owner;
  // A `this` of no such member — of a module, a class — reads nothing here: its owner has no
  // object's literal around it.
  const runs =
    isGetAccessorDeclaration(member) ||
    ((isMethodDeclaration(member) || isPropertyAssignment(member)) &&
      (runsImplicitly(member.name) || trapsFor(member)));
  return runs && isObjectLiteralExpression(member.parent) ? member.parent : namedBy(owner);
}

/**
 * The literal that names `owner`, a function the code declares or a `const` is given, as a member
 * the language calls of its own accord — `[Symbol.split]: split`, `{ set: write }` — where one
 * literal alone names it so; none of another function.
 */
function namedBy(owner: Node): Expression | undefined {
  const declaration = isFunctionDeclaration(owner) ? owner : constHolding(owner);
  if (declaration === undefined) {
    return undefined;
  }
  const literals = readsOf(declaration).flatMap((read): readonly Expression[] => {
    const at = standing(read);
    const member = at.parent;
    const named =
      (isPropertyAssignment(member) && member.initializer === at) ||
      (isShorthandPropertyAssignment(member) && member.name === read);
    return named &&
      isObjectLiteralExpression(member.parent) &&
      (runsImplicitly(member.name) || trapsFor(member))
      ? [member.parent]
      : [];
  });
  return literals.length === 1 ? literals[0] : undefined;
}

/** The `const` a function written as a value (`fn`) is the value of; none of another. */
function constHolding(fn: Node): VariableDeclaration | undefined {
  if (!isFunctionExpression(fn)) {
    return undefined;
  }
  const declaration = standing(fn).parent;
  return isVariableDeclaration(declaration) && constantOf(declaration) ? declaration : undefined;
}

/** What a `this` (`node`) is within a getter a walk follows (`withSelf`); none of any other. */
export function selfOf(node: Node): Expression | undefined {
  const owner = thisOwnerOf(node);
  for (let at = SELVES.length - 1; at >= 0; at -= 1) {
    const each = SELVES[at];
    if (each?.getter === owner) {
      return each.self;
    }
  }
  return undefined;
}
