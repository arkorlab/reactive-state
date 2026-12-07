import {
  type Expression,
  type Identifier,
  type Node,
  SyntaxKind,
  isArrayLiteralExpression,
  isAssignmentOperator,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isDeleteExpression,
  isExpression,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isIfStatement,
  isObjectBindingPattern,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isVariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { constantKey, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { argumentAt, globalPath } from './native-prototype-write-calls.ts';
import { isTakenApart, useOf } from './uses.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';

/**
 * The read and write uses of a native prototype: the lending scan
 * (`native-prototype-lending.ts`) reads these when a prototype is reached. A use that
 * answers a member of the prototype asks for the names it reads, which the scan checks against what
 * the application lends once every module is read (`lendsAny`). A member write may store a
 * specific value, derive one, or keep its origin unresolved (`storedValue`).
 */

/** The assignments that store the value they are given: `=` and the logical ones. */
const STORING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.EqualsToken,
  SyntaxKind.QuestionQuestionEqualsToken,
]);

/** What holds a target an assignment or a loop takes a value into: a pattern's parts. */
export const TARGET_HOLDERS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ArrayLiteralExpression,
  SyntaxKind.ObjectLiteralExpression,
  SyntaxKind.PropertyAssignment,
  SyntaxKind.ShorthandPropertyAssignment,
  SyntaxKind.SpreadAssignment,
  SyntaxKind.SpreadElement,
]);

/** The names a use of a prototype asks the members of, or every one of them. */
interface Asks {
  readonly names: readonly string[];
  readonly every: boolean;
}

/** A use that asks no member of what the application lends. */
const NOTHING: Asks = { names: [], every: false };

/** A use that asks every member, by a key the compile cannot read. */
const EVERY: Asks = { names: [], every: true };

/** The natives that answer what they are asked of the first value they are given: names, or whether. */
const ASKING: ReadonlySet<string> = new Set([
  'Object.getOwnPropertyNames',
  'Object.getOwnPropertySymbols',
  'Object.getPrototypeOf',
  'Object.keys',
  'Reflect.getPrototypeOf',
  'Reflect.ownKeys',
]);

/** The natives that read a member's value, descriptor or presence by a key. */
const ANSWERING: ReadonlySet<string> = new Set([
  'Object.getOwnPropertyDescriptor',
  'Object.hasOwn',
  'Reflect.get',
  'Reflect.getOwnPropertyDescriptor',
  'Reflect.has',
]);

/** The natives that answer what a value inherits. */
const ANSWERING_INHERITED: ReadonlySet<string> = new Set([
  'Object.getPrototypeOf',
  'Reflect.getPrototypeOf',
]);

/** The natives that set the prototype of their first argument to their second: a link, no member. */
const LINKING: ReadonlySet<string> = new Set(['Object.setPrototypeOf', 'Reflect.setPrototypeOf']);

/**
 * What a use of the prototype `at`, in `parent`, asks of what the application lends — none, where
 * it writes no member of it and reads no value of it; names or every one, where it answers a value
 * of it; and `undefined` where it may write the prototype or hand it on:
 * - it replaces, counts or deletes the link `at` reads — `value.__proto__ = other`, `F.prototype =
 *   other` — which changes no member of a native prototype;
 * - it restores the prototype a value had, `Object.setPrototypeOf(T, old)` of `const old =
 *   Object.getPrototypeOf(T)`, which links nothing new;
 * - it is tested by `instanceof` against a global, whose `Symbol.hasInstance` is the language's, or
 *   for truth alone (`if (proto)`, `proto ? a : b`, `!proto`);
 * - it is the first argument of a native that answers names, or whether (`ASKING`);
 * - it is what an object pattern with no rest takes apart, or the first argument of a native that
 *   answers the value of a member by a key (`ANSWERING`) — the keys it reads, or every one.
 */
export function readOnlyUse(parent: Node, at: Node): Asks | undefined {
  if (
    linkChanged(parent, at) ||
    restoresLink(parent, at) ||
    testedAgainstGlobal(parent, at) ||
    testedForTruth(parent, at)
  ) {
    return NOTHING;
  }
  return destructuredKeys(parent, at) ?? answeredByNative(parent, at);
}

/**
 * Whether the names `asked`, or every one, reach a member the application lends: a name written by
 * that name on any prototype of `lent`.
 */
export function lendsAny(
  asked: { readonly names: ReadonlySet<string>; readonly every: boolean },
  lent: ReadonlyMap<string, ReadonlyMap<string, unknown>>,
): boolean {
  for (const names of lent.values()) {
    if (asked.every && names.size > 0) return true;
    for (const name of asked.names) if (names.has(name)) return true;
  }
  return false;
}

/** Whether `parent` assigns, counts or deletes `at`, a member the link of a prototype is read by. */
function linkChanged(parent: Node, at: Node): boolean {
  if (isBinaryExpression(parent))
    return parent.left === at && isAssignmentOperator(parent.operatorToken.kind);
  if (isDeleteExpression(parent)) return true;
  return (
    (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) &&
    (parent.operator === SyntaxKind.PlusPlusToken || parent.operator === SyntaxKind.MinusMinusToken)
  );
}

/** The keys an object pattern with no rest takes `at` apart by: every, where one is unreadable. */
function destructuredKeys(parent: Node, at: Node): Asks | undefined {
  if (!isVariableDeclaration(parent) || !isObjectBindingPattern(parent.name)) return undefined;
  const initializer: Node | undefined = parent.initializer;
  const { elements } = parent.name;
  if (initializer !== at || elements.some((element) => element.dotDotDotToken !== undefined)) {
    return undefined;
  }
  const names: string[] = [];
  for (const element of elements) {
    const name = frameMemberName(element);
    if (name === undefined) return EVERY;
    names.push(name);
  }
  return { names, every: false };
}

/** What a call of a native asks of `at`, the first argument it is given (`ASKING`, `ANSWERING`). */
function answeredByNative(parent: Node, at: Node): Asks | undefined {
  if (!isCallExpression(parent) || !isExpression(at) || argumentAt(parent, 0) !== at) {
    return undefined;
  }
  const native = nativeOf(parent);
  if (native === undefined) return undefined;
  if (ASKING.has(native)) return NOTHING;
  if (native === 'Object.getOwnPropertyDescriptors') return EVERY;
  if (!ANSWERING.has(native)) return undefined;
  const key = argumentAt(parent, 1);
  const name = key === undefined ? undefined : constantKey(key);
  return name === undefined ? EVERY : { names: [name], every: false };
}

/** Whether `at` restores a link: `Object.setPrototypeOf(T, old)` of `const old = Object.getPrototypeOf(T)`. */
function restoresLink(parent: Node, at: Node): boolean {
  if (!isCallExpression(parent) || !isIdentifier(at) || argumentAt(parent, 1) !== at) return false;
  if (!LINKING.has(nativeOf(parent) ?? '')) return false;
  const saved = savedPrototypeOf(at);
  const target = argumentAt(parent, 0);
  return saved !== undefined && target !== undefined && sameLinkTarget(saved, target);
}

/** The value `Object.getPrototypeOf` is asked of, where `name` is a constant that holds its answer. */
function savedPrototypeOf(name: Identifier): Expression | undefined {
  const variable = declaringOf(name)?.variable;
  if (variable === undefined || !isVariableDeclaration(variable)) return undefined;
  if (variable.initializer === undefined || assignedTo(variable).length > 0) return undefined;
  const saved = unwrapped(variable.initializer);
  return isCallExpression(saved) && ANSWERING_INHERITED.has(nativeOf(saved) ?? '')
    ? argumentAt(saved, 0)
    : undefined;
}

/** A restore keeps the same unmodified lexical target or the same native global path. */
function sameLinkTarget(left: Expression, right: Expression): boolean {
  const saved = unwrapped(left);
  const target = unwrapped(right);
  if (isIdentifier(saved) && isIdentifier(target)) {
    const binding = frameDeclarationOf(saved);
    const other = frameDeclarationOf(target);
    if (binding !== undefined || other !== undefined)
      return binding !== undefined && binding === other && assignedTo(binding, saved).length === 0;
  }
  const path = globalPath(saved);
  const targetPath = globalPath(target);
  return (
    path !== undefined &&
    path.length === targetPath?.length &&
    path.every((key, index) => key === targetPath[index])
  );
}

/** Whether `at` is only tested for truth by `parent`, which runs nothing of it. */
function testedForTruth(parent: Node, at: Node): boolean {
  if (isIfStatement(parent)) return parent.expression === at;
  if (isConditionalExpression(parent)) return parent.condition === at;
  return isPrefixUnaryExpression(parent) && parent.operator === SyntaxKind.ExclamationToken;
}

/** Whether `at` is the value `instanceof` tests against a global, `RegExp.prototype instanceof Object`. */
function testedAgainstGlobal(parent: Node, at: Node): boolean {
  return (
    isBinaryExpression(parent) &&
    parent.operatorToken.kind === SyntaxKind.InstanceOfKeyword &&
    parent.left === at &&
    globalPath(unwrapped(parent.right)) !== undefined
  );
}

/** The global path a call's callee reads, as a native is named: `Reflect.get`. */
function nativeOf(call: Node): string | undefined {
  return isCallExpression(call) ? globalPath(unwrapped(call.expression))?.join('.') : undefined;
}

/**
 * What a write stores: the value of a plain or a logical assignment, none known of a pattern's or a
 * loop's (`value` left out); or what it derives of the value there (`derived`), of a count, a
 * compound assignment or a delete, which is no object written there.
 */
interface Stored {
  readonly value?: Expression;
  readonly derived?: true;
}

/** What a write of `member` stores (`Stored`); nothing where it is not written. */
export function storedValue(member: Node): Stored | undefined {
  let { at, parent } = useOf(member);
  let pattern = false;
  while (holdsTarget(parent, at)) {
    pattern = true;
    ({ at, parent } = useOf(parent));
  }
  if (isBinaryExpression(parent) && parent.left === at) {
    const kind = parent.operatorToken.kind;
    if (!isAssignmentOperator(kind)) return undefined;
    if (pattern || (kind === SyntaxKind.EqualsToken && patternDefault(parent))) return {};
    return STORING.has(kind) ? { value: parent.right } : { derived: true };
  }
  if (isForOfStatement(parent) || isForInStatement(parent)) {
    const initializer: Node = parent.initializer;
    return initializer === at ? {} : undefined;
  }
  return pattern ? undefined : otherWrite(parent);
}

/** A pattern property holds its target in its binding position. */
function holdsTarget(parent: Node, target: Node): boolean {
  if (isPropertyAssignment(parent)) return parent.initializer === target;
  if (isShorthandPropertyAssignment(parent)) return parent.name === target;
  return TARGET_HOLDERS.has(parent.kind);
}

/** The right side of a default is only one possible value of an assignment-pattern target. */
function patternDefault(assignment: Node): boolean {
  const { at, parent } = useOf(assignment);
  if (isPropertyAssignment(parent)) return parent.initializer === at && isTakenApart(parent.parent);
  return isArrayLiteralExpression(parent) && isTakenApart(parent);
}

/** What a count or a delete stores (`Stored`); nothing of another use. */
function otherWrite(parent: Node): Stored | undefined {
  const counted =
    (isPrefixUnaryExpression(parent) || isPostfixUnaryExpression(parent)) &&
    (parent.operator === SyntaxKind.PlusPlusToken ||
      parent.operator === SyntaxKind.MinusMinusToken);
  return counted || isDeleteExpression(parent) ? { derived: true } : undefined;
}
