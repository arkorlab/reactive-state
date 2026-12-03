import {
  type ArrayLiteralExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isAwaitExpression,
  isCallExpression,
  isCatchClause,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSourceFile,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  type Node,
  type VariableDeclaration,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';
import { functionSources } from './cross-functions.ts';
import { framedQuietSource } from './framed-native-evaluation.ts';
import { isUnreadRest, literalMember } from './middleware-rest-copies.ts';
import { bindingIdentifiers, readsBinding } from './scope.ts';
import { branchArms } from './write-branch-arms.ts';
import { assignedTo, declaringOf, type Given, initializedBy } from './write-declarations.ts';
import { membersGiven } from './write-members.ts';
import { type LeafValues, tracedCall } from './write-traced-native-calls.ts';
import { unmutatedFormal } from './write-unmutated-formals.ts';

/**
 * Whether a function's answer may be what a call computes that the reader follows nothing of — no
 * source function, no import, no proven native — of the function's own bindings: a formal handed to
 * a callback formal, `read(state)`, a method no source declares, `box.read()`, or a native-named
 * method on an unproven receiver, `box.get()`. What that answers may be any argument the function's
 * caller hands it, which the caller then keeps whole.
 */

/** What a formal of `fn` stands for at a call site, where a caller supplies it. */
export type FormalValues = (name: Identifier) => readonly Expression[];

/** Whether `node` stands within `fn`, of its module. */
function within(node: Node, fn: Node): boolean {
  return node.getSourceFile() === fn.getSourceFile() && node.pos >= fn.pos && node.end <= fn.end;
}

/** Whether a `for … of`, a `for … in` or a `catch` within `fn` around `name` gives each pass it. */
function passName(name: Identifier, fn: Node): boolean {
  for (let at: Node = name.parent; at !== fn && !isSourceFile(at); at = at.parent) {
    let declared: readonly VariableDeclaration[] = [];
    if (isCatchClause(at) && at.variableDeclaration !== undefined)
      declared = [at.variableDeclaration];
    else if (
      (isForOfStatement(at) || isForInStatement(at)) &&
      isVariableDeclarationList(at.initializer)
    )
      declared = at.initializer.declarations;
    const names = declared.flatMap((each) => bindingIdentifiers(each.name));
    if (names.some((each) => each.text === name.text)) return true;
  }
  return false;
}

/**
 * Whether the read `name` is of a binding `fn` declares: a formal, a local, a function within it, a
 * name a loop or a `catch` within it gives each pass, the `arguments` it is handed — but `fn`.
 */
function ownBinding(name: Identifier, fn: Node): boolean {
  const declaring = declaringOf(name);
  if (declaring === undefined) return passName(name, fn) || name.text === 'arguments';
  const declaration = declaring.variable ?? declaring.own;
  return declaration !== undefined && declaration !== fn && within(declaration, fn);
}

interface ValueWalk {
  readonly fn: Node;
  readonly leaf: Expression;
  readonly formals?: FormalValues | undefined;
}

/** Whether `node` reads a binding `fn` declares (`ownBinding`), anywhere within it. */
function readsOwnBinding(node: Node, fn: Node): boolean {
  const pending = [node];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (isTypeNode(each)) continue;
    if (isIdentifier(each) && readsBinding(each) && ownBinding(each, fn)) return true;
    each.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

const SELECTION_ROOTS = new WeakMap<Expression, Expression | null>();

/** Multiple names in a pattern share the exposure proof for the same source expression. */
function selectionRoot(value: Expression): Expression | null {
  let root = SELECTION_ROOTS.get(value);
  if (root === undefined) {
    root = framedQuietSource(value) ?? null;
    SELECTION_ROOTS.set(value, root);
  }
  return root;
}

/** A written selection reads only fixed members of literals and unexposed aliases. */
export function givenValue({ value, keys, rest }: Given): Expression | undefined {
  if (rest === true) return undefined;
  let selected = value;
  for (const key of keys) {
    if (key === undefined) return undefined;
    const source = selectionRoot(selected);
    if (source === null) return undefined;
    const member = literalMember(source, key, undefined, 0);
    if (member === undefined || isUnreadRest(member)) return undefined;
    selected = member;
  }
  return selected;
}

/** Local selections retain unread answers as possible sources, with no proof of their receiver. */
function localValues(
  name: Identifier,
  fn: Node,
  receiver = false,
): readonly Expression[] | undefined {
  const variable = declaringOf(name)?.variable;
  if (variable === undefined || !isVariableDeclaration(variable) || !within(variable, fn))
    return undefined;
  const sources = [initializedBy(variable, name.text), assignedTo(variable, name)];
  const values: Expression[] = [];
  for (const givens of sources) {
    for (const given of givens) {
      const selected = givenValue(given);
      if (selected === undefined && receiver) return undefined;
      values.push(selected ?? given.value);
    }
  }
  return values;
}

/** Spread element expressions inside `at`, when `at` spreads at least one iterable. */
function spreadValues(at: ArrayLiteralExpression): readonly Expression[] | undefined {
  const spreads = at.elements.flatMap((each) => (isSpreadElement(each) ? [each.expression] : []));
  return spreads.length > 0 ? spreads : undefined;
}

/**
 * What `at` answers past itself, as `leavesOf` reads it: an awaited value, either answer of a
 * condition, either operand of `&&`, `||`, `??`, the right of `,` and `=`, the object a member is
 * read off, a spread into an array literal, a local name's values. None of a leaf.
 */
function answeredBy(at: Expression, fn: Node): readonly Expression[] | undefined {
  if (isAwaitExpression(at)) return [at.expression];
  if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) return [at.expression];
  if (isArrayLiteralExpression(at)) return spreadValues(at);
  if (isIdentifier(at)) return localValues(at, fn);
  return branchArms(at);
}

/** What `answer` may answer, past what `answeredBy` reads past, each once. */
function leavesOf(answer: Expression, fn: Node): readonly Expression[] {
  const leaves: Expression[] = [];
  const seen = new Set<Node>();
  const pending = [answer];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const at = unwrapped(each);
    if (seen.has(at)) continue;
    seen.add(at);
    const next = answeredBy(at, fn);
    if (next === undefined) leaves.push(at);
    else pending.push(...next);
  }
  return leaves;
}

/**
 * What a formal stands for, where the caller hands it one actual the native readers follow whole: an
 * actual that is itself a branch — `flag ? [a] : [b]` — is one they cannot descend into the arms of,
 * so it stays an unproven leaf and the call keeps its fallback.
 */
function givenActual(given: readonly Expression[]): readonly [Expression] | undefined {
  const [actual, ...more] = given;
  if (actual === undefined || more.length > 0) return undefined;
  return branchArms(unwrapped(actual)) === undefined ? [actual] : undefined;
}

/** What `at` evaluates to past conditions, logicals, `,`, `=`, unmutated locals, and `formals`. */
function valueStep(at: Expression, walk: ValueWalk): readonly Expression[] | undefined {
  const arms = branchArms(at);
  if (arms !== undefined) return arms;
  if (!isIdentifier(at) || membersGiven(at).length > 0) return undefined;
  const local = localValues(at, walk.fn, true);
  if (local !== undefined) return local.length === 0 ? undefined : local;
  const variable = declaringOf(at)?.variable;
  if (variable === undefined || walk.formals === undefined || !isParameterDeclaration(variable))
    return undefined;
  const given = givenActual(walk.formals(at));
  return given !== undefined && unmutatedFormal(at, walk.leaf, given[0]) ? given : undefined;
}

/** Possible receiver expressions of `value` without stripping member reads or awaits. */
function valueLeaves(
  value: Expression,
  fn: Node,
  leaf: Expression,
  formals?: FormalValues,
): readonly Expression[] {
  const leaves: Expression[] = [];
  const seen = new Set<Node>();
  const walk: ValueWalk = { fn, leaf, formals };
  const pending = [value];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const at = unwrapped(each);
    if (seen.has(at)) continue;
    seen.add(at);
    const next = valueStep(at, walk);
    if (next === undefined) leaves.push(at);
    else pending.push(...next);
  }
  return leaves;
}

/**
 * Whether `leaf` is a call the reader follows nothing of — no source function, no import, and no
 * native reader on a proven native receiver — that reads a binding of `fn`'s own.
 */
function untracedCall(leaf: Expression, fn: Node, formals?: FormalValues): boolean {
  if (!isCallExpression(leaf) && !isTaggedTemplateExpression(leaf)) return false;
  if (!readsOwnBinding(leaf, fn)) return false;
  if (isTaggedTemplateExpression(leaf)) {
    const tag = unwrapped(leaf.tag);
    if (globalPathOf(tag)?.join('.') === 'String.raw') return false;
    const { functions, imports, opaque } = functionSources(tag, [], 'complete');
    return opaque || (functions.length === 0 && imports.length === 0);
  }
  const ownLeaves: LeafValues = (value) => valueLeaves(value, fn, leaf);
  const relayedLeaves: LeafValues =
    formals === undefined ? ownLeaves : (value) => valueLeaves(value, fn, leaf, formals);
  return !tracedCall(leaf, ownLeaves, relayedLeaves);
}

/**
 * Whether an answer of `fn`, `answers`, may be what a call the reader follows nothing of computes
 * of `fn`'s own bindings (`untracedCall`): which may be any argument a call of `fn` hands it.
 */
export function untracedAnswer(
  fn: Node,
  answers: readonly Expression[],
  formals?: FormalValues,
): boolean {
  return answers.some((answer) =>
    leavesOf(answer, fn).some((leaf) => untracedCall(leaf, fn, formals)),
  );
}
