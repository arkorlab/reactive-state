import {
  type ArrayLiteralExpression,
  type Expression,
  isArrayLiteralExpression,
  isBinaryExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isTaggedTemplateExpression,
  isTemplateExpression,
  type Identifier,
  type Node,
  type ObjectLiteralExpression,
  type PropertyAssignment,
  type ShorthandPropertyAssignment,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { isPrototypeEntry } from './exported-prototypes.ts';
import { frameMemberName } from './framed-bindings.ts';
import { isTypeOnly, readsBinding } from './scope.ts';
import { declaringOf, memberName } from './write-declarations.ts';
import { type ReturnCall, returnedArguments } from './write-return-arguments.ts';

/**
 * What a call's answer holds, of what the call hands, at a member a key the compile cannot read
 * selects (`elementArguments`): what a formal that stands there whole or by its members stands for,
 * as `returnedArguments` reads it of the call; or every value the call hands, where the answer may
 * hold what one call of the function is handed some other way.
 */

/** An actual a call hands, and the keys its answer reads it by. */
interface ElementArgument {
  readonly value: Expression;
  readonly path: readonly string[];
}

/** The operators whose value is one of their operands: `&&`, `||`, `??`. */
const CHOOSING: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The keywords that read what a call is made on. */
const RECEIVERS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.SuperKeyword,
  SyntaxKind.ThisKeyword,
]);

/** How many nodes of a function are read for what one of its calls is handed. */
const LIMIT = { nodes: 8192 } as const;

/**
 * What the answer `answer` of `fn` holds of what the call `frame` hands, at any member of what it
 * answers at `path` — `[fresh, held]` read at an index the compile cannot read holds the actual
 * `held` stands for. Where each part of what stands there is a formal of `fn`, read whole or by
 * its members, or holds nothing of a call's own, the actuals those formals stand for; where any
 * other part may hold one, every value the call hands, where `fn` reads what a call hands at all.
 */
export function elementArguments(
  fn: Node,
  answer: Expression,
  frame: ReturnCall | undefined,
  path: readonly string[],
): readonly ElementArgument[] {
  if (frame === undefined) return [];
  const parts = selectedParts(answer, path);
  const found = parts === undefined ? undefined : leaves(parts);
  if (found?.every((leaf) => formalSelection(leaf, fn) || callFree(leaf, fn)) === true) {
    const mapped = found
      .filter((leaf) => formalSelection(leaf, fn))
      .map((leaf) => returnedArguments(fn, leaf, frame));
    if (mapped.every((each) => each.length > 0))
      return mapped.flat().map(({ value, path: keys }) => ({ value, path: keys }));
  }
  return readsCall(fn)
    ? handedValues(frame, readsReceiver(fn)).map((value) => ({ value, path: [] }))
    : [];
}

/** The values a value written there may be: the operands a conditional or a logical one answers. */
function branches(value: Expression): readonly Expression[] {
  const found: Expression[] = [];
  const pending: Expression[] = [value];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const at = unwrapped(next);
    if (isConditionalExpression(at)) pending.push(at.whenTrue, at.whenFalse);
    else if (isBinaryExpression(at) && CHOOSING.has(at.operatorToken.kind))
      pending.push(at.left, at.right);
    else if (isBinaryExpression(at) && at.operatorToken.kind === SyntaxKind.CommaToken)
      pending.push(at.right);
    else found.push(at);
  }
  return found;
}

/**
 * What `answer` holds at `path`, through the literals written there; none where a step reads what
 * is no literal, or one whose spread or computed name may hold the key. A key a literal lacks
 * holds nothing of the call's.
 */
function selectedParts(
  answer: Expression,
  path: readonly string[],
): readonly Expression[] | undefined {
  let current: readonly Expression[] = [answer];
  for (const key of path) {
    const next: Expression[] = [];
    const values = current.flatMap((each) => branches(each));
    for (const value of values) {
      const held = literalMember(value, key);
      if (held === undefined) return undefined;
      next.push(...held);
    }
    current = next;
  }
  return current;
}

/** What a literal written there holds at `key`; none of another value, or of a key it may hide. */
function literalMember(value: Expression, key: string): readonly Expression[] | undefined {
  if (isObjectLiteralExpression(value)) return objectMember(value, key);
  if (!isArrayLiteralExpression(value)) return undefined;
  const index = Number(key);
  if (!Number.isSafeInteger(index) || index < 0 || String(index) !== key) return [];
  const before = value.elements.slice(0, index + 1);
  if (before.some((element) => isSpreadElement(element))) return undefined;
  const element = value.elements[index];
  return element === undefined || isOmittedExpression(element) ? [] : [element];
}

/** What an object literal holds at `key`, its own field's; none where one may hide it. */
function objectMember(
  object: ObjectLiteralExpression,
  key: string,
): readonly Expression[] | undefined {
  let found: Expression | undefined;
  let readsPrototype = false;
  for (const property of object.properties) {
    if (isPrototypeEntry(property)) {
      readsPrototype = unwrapped(property.initializer).kind !== SyntaxKind.NullKeyword;
      continue;
    }
    if (isPropertyAssignment(property) || isShorthandPropertyAssignment(property)) {
      const name = memberName(property.name);
      if (name === undefined) return undefined;
      if (name === key) found = fieldValue(property);
    } else return undefined;
  }
  if (found !== undefined) return [found];
  return readsPrototype ? undefined : [];
}

/** What a field written by a name holds: its initializer, or what its shorthand name reads. */
function fieldValue(property: PropertyAssignment | ShorthandPropertyAssignment): Expression {
  return isPropertyAssignment(property) ? property.initializer : (property.name as Identifier);
}

/**
 * The parts a value holds at any depth, through the literals written there; none where one holds a
 * method, an accessor or a spread, which may hold a call's own otherwise.
 */
function leaves(parts: readonly Expression[]): readonly Expression[] | undefined {
  const found: Expression[] = [];
  const pending = parts.flatMap((part) => branches(part));
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (!isArrayLiteralExpression(next) && !isObjectLiteralExpression(next)) {
      found.push(next);
      continue;
    }
    const held = literalParts(next);
    if (held === undefined) return undefined;
    pending.push(...held.flatMap((each) => branches(each)));
  }
  return found;
}

/** What a literal holds by each element or field; none where a spread or a method may hold more. */
function literalParts(
  literal: ArrayLiteralExpression | ObjectLiteralExpression,
): readonly Expression[] | undefined {
  const found: Expression[] = [];
  if (isArrayLiteralExpression(literal)) {
    for (const element of literal.elements) {
      if (isSpreadElement(element)) return undefined;
      if (!isOmittedExpression(element)) found.push(element);
    }
    return found;
  }
  for (const property of literal.properties) {
    if (!isPropertyAssignment(property) && !isShorthandPropertyAssignment(property))
      return undefined;
    found.push(fieldValue(property));
  }
  return found;
}

/** Whether `leaf` reads a formal of `fn` whole or by members of names the code writes. */
function formalSelection(leaf: Expression, fn: Node): boolean {
  let at = unwrapped(leaf);
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    if (frameMemberName(at) === undefined) return false;
    at = unwrapped(at.expression);
  }
  if (!isIdentifier(at)) return false;
  const declared = declaringOf(at)?.variable;
  return declared !== undefined && isParameterDeclaration(declared) && declared.parent === fn;
}

/** Whether `node` is written within `fn`'s code. */
function within(node: Node, fn: Node): boolean {
  return node.getSourceFile() === fn.getSourceFile() && node.pos >= fn.pos && node.end <= fn.end;
}

/**
 * Whether `leaf` reads nothing a call of `fn` alone holds: no `this`, no `arguments`, no name
 * `fn`'s code declares — a formal, a variable, a function of its own.
 */
function callFree(leaf: Expression, fn: Node): boolean {
  const pending: Node[] = [leaf];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeOnly(node)) continue;
    if (RECEIVERS.has(node.kind)) return false;
    if (isIdentifier(node) && readsBinding(node) && callOwn(node, fn)) return false;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return true;
}

/** Whether `name` reads `arguments`, or a binding `fn`'s code declares, not as its own name. */
function callOwn(name: Node, fn: Node): boolean {
  if (!isIdentifier(name)) return false;
  const declared = declaringOf(name);
  if (declared === undefined) return name.text === 'arguments';
  const binding = declared.variable ?? declared.own;
  if (binding === undefined || (binding as { readonly name?: Node }).name === name) return false;
  return within(binding, fn);
}

/**
 * Whether `fn`'s code reads what one call of it alone is handed or made on: a formal of its own or
 * of a function within it, `arguments`, `this`.
 */
function readsCall(fn: Node): boolean {
  const pending: Node[] = [fn];
  let visited = 0;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    visited += 1;
    if (visited > LIMIT.nodes) return true;
    if (isTypeOnly(node)) continue;
    if (RECEIVERS.has(node.kind)) return true;
    if (isIdentifier(node) && readsBinding(node) && handedName(node, fn)) return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}

/** Whether `name` reads `arguments`, or a formal of `fn` or of a function within it. */
function handedName(name: Node, fn: Node): boolean {
  if (!isIdentifier(name)) return false;
  const declared = declaringOf(name);
  if (declared === undefined) return name.text === 'arguments';
  const variable = declared.variable;
  return (
    variable !== undefined &&
    isParameterDeclaration(variable) &&
    variable.name !== name &&
    within(variable, fn)
  );
}

/**
 * Whether `fn`'s code reads what a call of it is made on, `this` or `super`, or reads more nodes
 * than are looked through.
 */
function readsReceiver(fn: Node): boolean {
  const pending: Node[] = [fn];
  let visited = 0;
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    visited += 1;
    if (visited > LIMIT.nodes || RECEIVERS.has(node.kind)) return true;
    if (!isTypeOnly(node))
      node.forEachChild((child) => {
        pending.push(child);
      });
  }
  return false;
}

/**
 * Each value a call hands, of a spread the value spread, and its receiver where the function it
 * calls reads one (`receiver`): a function that never reads `this` is handed none.
 */
function handedValues(frame: ReturnCall, receiver: boolean): readonly Expression[] {
  const { call } = frame;
  const actuals = handedArguments(call);
  const callee = unwrapped(isTaggedTemplateExpression(call) ? call.tag : call.expression);
  return receiver && (isPropertyAccessExpression(callee) || isElementAccessExpression(callee))
    ? [...actuals, callee.expression]
    : actuals;
}

/** Tags hand over their substitutions and calls hand over their argument or the value spread. */
function handedArguments(call: ReturnCall['call']): readonly Expression[] {
  if (isTaggedTemplateExpression(call))
    return isTemplateExpression(call.template)
      ? call.template.templateSpans.map((span) => span.expression)
      : [];
  return call.arguments.map((value) => (isSpreadElement(value) ? value.expression : value));
}
