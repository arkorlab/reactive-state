import {
  type ClassElement,
  type ClassLikeDeclaration,
  type Expression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isExpression,
  isFunctionLike,
  isIdentifier,
  isSourceFile,
  isVariableDeclaration,
  type Node,
  type SourceFile,
  SyntaxKind,
} from 'typescript/ast';

import { membersWritten } from './closed-held.ts';
import { GIVING, globalCallee, isMember, memberName } from './closed-kept-carried.ts';
import { CHANGING, WRITING_FUNCTIONS } from './closed-kept-lists.ts';
import { declarationOf } from './closed-kept-names.ts';
import { type Parts } from './closed-parts.ts';
import { firstIn } from './first-runs.ts';
import { readsBinding } from './scope.ts';
import { insideOf } from './uses.ts';

/**
 * What gives a member a value whose uses no rule follows — a function, a class, a component a
 * library's function made — as the closed rule of what a module keeps between calls asks it
 * (`closed-kept-declared.ts`). Its declaration shows no state, and what it holds by a member may be
 * handed on anywhere: `remember(viewerName.cache, id)` beside `viewerName.cache = new Map()`.
 *
 * - **The module's top level** (`givesState`): what is given one is state, but where that is a
 *   primitive, a function, a component or an element, or a literal declared immutable that holds
 *   none of those, which hold nothing code changes: `Button.displayName = 'Button'`, `Card.Title =
 *   Title`, `Button.sizes = Object.freeze({ sm: 'h-8' })`.
 * - **A function of the application's**, handed one as the module loads, may give it a member:
 *   `closed-kept-handed.ts`.
 * - **The class itself** (`keepsItself`): a static method or accessor that writes a member of `this`,
 *   or of `super`, writes the class — `static getInstance() { if (!this.instance) this.instance =
 *   new Cart(); … }` — whose declaration shows no static field (`module-state.ts`); so does one that
 *   names `this` by a variable, `const self = this`; and fail closed, any code of a member that
 *   writes a member of a `constructor`, whatever it is read off, `this.constructor`,
 *   `self.constructor`. What `this` is handed to is a known limit, as what a class is handed to is.
 *
 * The closed rule of a `shared` module asks the same reading of a method's `this` of any method of
 * an object, a class or an instance the module holds, and besides a member of `this` named by a
 * variable, `const map = this.map`, and a changing method of the language's called of `this` or of
 * a member of it, `this.items.push(item)` (`writesItself`).
 */

/** Whether each member's code writes its `this` (`writesItself`), read once. */
const ITSELF = new WeakMap<Node, boolean>();

/** Whether `node` is a class, declared or written in place. */
function isClass(node: Node): node is ClassLikeDeclaration {
  return isClassDeclaration(node) || isClassExpression(node);
}

/**
 * Whether a function written within `value` reads a name that a block of the module's top level, or
 * a function called in place there, declares: what it holds is no name's of the module's, and is
 * read by no rule.
 */
function readsBlock(value: Expression): boolean {
  const isOfBlock = (node: Node): boolean => {
    const scope = isIdentifier(node) && readsBinding(node) ? declarationOf(node)?.scope : undefined;
    return scope !== undefined && !isSourceFile(scope) && scope.pos < value.pos;
  };
  return (
    firstIn(
      [value],
      (node) => (isOfBlock(node) ? 'read' : undefined),
      () => false,
    ) !== undefined
  );
}

/** Whether `value` holds nothing that code changes; of one `copied`, nothing by a member. */
function isBare(value: Expression, parts: Parts, copied: boolean): boolean {
  return parts.holdsNone(value, copied) && !readsBlock(value);
}

/** Whether `node`, a write of a member as the module loads, gives it a value that may change (see above). */
export function givesState(node: Node, parts: Parts): boolean {
  if (isBinaryExpression(node)) {
    // What a pattern takes apart is an object or a list: so is what it gives one, for all it shows.
    return GIVING.has(node.operatorToken.kind) && !isBare(node.right, parts, false);
  }
  if (!isCallExpression(node)) {
    return false;
  }
  // `Object.assign(Card, { Title })`. A method that changes a value, `library.add(icon)`, is of one
  // that was given, or is a package's.
  const global = globalCallee(node.expression) ?? '';
  const [, ...given] = node.arguments;
  return (
    WRITING_FUNCTIONS.has(global) &&
    given.some((each) => !isBare(each, parts, global !== 'Reflect.set'))
  );
}

/** Whether `node` is `this`, or `super`. */
function isItself(node: Node): boolean {
  const value = isExpression(node) ? insideOf(node) : node;
  return value.kind === SyntaxKind.ThisKeyword || value.kind === SyntaxKind.SuperKeyword;
}

/**
 * Whether `target`, written, is `this` or `super`, or a member of either, as many down as it is: of a
 * static member, the class it is of. A member `constructor` read off anything is asked apart
 * (`isConstructed`).
 */
function isOfItself(target: Node): boolean {
  let at = isExpression(target) ? insideOf(target) : target;
  while (isMember(at)) {
    at = insideOf(at.expression);
  }
  return isItself(at);
}

/** Whether `target`, written, is a member `constructor` read off anything, or a member of one, as many down as it is. */
function isConstructed(target: Node): boolean {
  let at = isExpression(target) ? insideOf(target) : target;
  while (isMember(at)) {
    if (memberName(at) === 'constructor') {
      return true;
    }
    at = insideOf(at.expression);
  }
  return false;
}

/** Whether `node` names `this` by a variable: `const self = this`, `self = this`. */
function namesItself(node: Node): boolean {
  if (isVariableDeclaration(node)) {
    return node.initializer !== undefined && isItself(node.initializer);
  }
  return (
    isBinaryExpression(node) &&
    node.operatorToken.kind === SyntaxKind.EqualsToken &&
    isItself(node.right)
  );
}

/** Whether `node` writes a member of `this` or of `super`, or names `this` by a variable. */
function writesThis(node: Node): boolean {
  return membersWritten(node).some((target) => isOfItself(target)) || namesItself(node);
}

/**
 * Whether `node` calls a method of the language's that changes what it is called on (`CHANGING`), of
 * `this` or of a member of it: `this.items.push(item)`.
 */
function changesThis(node: Node): boolean {
  const callee = isCallExpression(node) ? insideOf(node.expression) : undefined;
  return (
    callee !== undefined &&
    isMember(callee) &&
    CHANGING.has(memberName(callee) ?? '') &&
    isOfItself(callee.expression)
  );
}

/**
 * Whether `node` names a member of `this` or of `super`, as many down as it is, by a variable:
 * `const map = this.map`, `map = this.map`.
 */
function namesPartOfItself(node: Node): boolean {
  let given: Node | undefined;
  if (isVariableDeclaration(node)) {
    given = node.initializer;
  } else if (isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken) {
    given = node.right;
  }
  const value = given !== undefined && isExpression(given) ? insideOf(given) : undefined;
  return value !== undefined && isMember(value) && isOfItself(value);
}

/**
 * Whether the code of `member` has a node `writes` holds of, but within a function other than an
 * arrow, and within a class, where `this` is another's.
 */
function writesOwnThis(member: Node, writes: (node: Node) => boolean): boolean {
  const skips = (node: Node): boolean =>
    node !== member && ((isFunctionLike(node) && !isArrowFunction(node)) || isClass(node));
  return firstIn([member], (node) => (writes(node) ? 'writes' : undefined), skips) !== undefined;
}

/**
 * Whether `member`, a method of an object's or a class's, an accessor, or the function a member of
 * one is given, writes its `this` as a static method writes its class (`writesClass`): a member of
 * `this` or of `super`, or `this` named by a variable, by a pattern too; or, beside that walk, a
 * member of `this` named by a variable (`namesPartOfItself`), fail closed as `this` named is, or a
 * method of the language's that changes what it is called on, of `this` or of a member of it
 * (`changesThis`). As the closed rule of a
 * `shared` module asks it of an object, a class or an instance the module holds
 * (`closed-settled-made.ts`), read once of each member (`ITSELF`).
 */
export function writesItself(member: Node): boolean {
  let writes = ITSELF.get(member);
  if (writes === undefined) {
    writes = writesOwnThis(
      member,
      (node) => writesThis(node) || namesPartOfItself(node) || changesThis(node),
    );
    ITSELF.set(member, writes);
  }
  return writes;
}

/** Whether `member`, of a class, writes the class (see above). */
function writesClass(member: ClassElement & { readonly modifiers?: readonly Node[] }): boolean {
  const isStatic =
    member.kind === SyntaxKind.ClassStaticBlockDeclaration ||
    member.modifiers?.some((each) => each.kind === SyntaxKind.StaticKeyword) === true;
  if (isStatic && writesOwnThis(member, writesThis)) {
    return true;
  }
  // A member of a `constructor`, whatever it is read off and in whatever function of the member's.
  const constructs = (node: Node): boolean =>
    membersWritten(node).some((each) => isConstructed(each));
  return (
    firstIn(
      [member],
      (node) => (constructs(node) ? 'writes' : undefined),
      () => false,
    ) !== undefined
  );
}

/** The first class `sourceFile` makes as it loads that writes itself (see above): none a function makes. */
export function keepsItself(sourceFile: SourceFile): ClassLikeDeclaration | undefined {
  let found: ClassLikeDeclaration | undefined;
  const at = (node: Node): string | undefined => {
    if (isClass(node) && node.members.some((member) => writesClass(member))) {
      found = node;
    }
    return found === undefined ? undefined : 'writes';
  };
  firstIn([sourceFile], at, (node) => isFunctionLike(node));
  return found;
}
