import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isCatchClause,
  isConditionalExpression,
  isComputedPropertyName,
  isDeleteExpression,
  isElementAccessExpression,
  isForInStatement,
  isForOfStatement,
  isGetAccessorDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isParameterDeclaration,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isSetAccessorDeclaration,
  isSourceFile,
  isSpreadElement,
  isTemplateExpression,
  isTypeNode,
  isTypeOfExpression,
  isVariableDeclarationList,
  isVoidExpression,
  isYieldExpression,
  type Node,
  SyntaxKind,
  type TaggedTemplateExpression,
  type VariableDeclaration,
  type YieldExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { bindingIdentifiers, readsBinding } from './scope.ts';
import { declaringOf } from './write-declarations.ts';
import { nativePrefixArguments } from './write-prototype-arguments.ts';

/**
 * What a consumed generator yields, as the readers of a call's elements read it: the values of its
 * `yield`s — an async generator's only where what consumes it awaits each, as a `for await` does,
 * whose `yield` awaits what it yields in turn — and whether a `yield` hands what the reader cannot
 * map to a formal of the generator's (`yieldsUnmapped`), so that the call's arguments are each read
 * whole.
 */

const FUNCTION_BOUNDARIES: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ArrowFunction,
  SyntaxKind.Constructor,
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.FunctionExpression,
  SyntaxKind.GetAccessor,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.SetAccessor,
]);

/** What awaiting a value adopts of a native construction or call: `Promise.resolve`'s input. */
const RESOLVES: ReadonlySet<string> = new Set(['Promise.resolve']);

/**
 * The `yield`s of `fn` a consumer reads: of a generator, none of a function within it; of an async
 * one, only where what consumes it awaits each (`awaited`). None of another function.
 */
function yieldsOf(fn: Node, awaited: boolean): readonly YieldExpression[] {
  const callable = fn as Node & {
    readonly asteriskToken?: Node;
    readonly modifiers?: readonly Node[];
  };
  const isAsync =
    callable.modifiers?.some((modifier) => modifier.kind === SyntaxKind.AsyncKeyword) === true;
  if (callable.asteriskToken === undefined || (isAsync && !awaited)) return [];
  const found: YieldExpression[] = [];
  const pending: Node[] = [fn];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node !== fn && FUNCTION_BOUNDARIES.has(node.kind)) {
      const key = computedMethodKey(node);
      if (key !== undefined) pending.push(key);
      continue;
    }
    if (isYieldExpression(node)) found.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return found;
}

/** A computed method key evaluates in the scope that creates the method. */
function computedMethodKey(node: Node): Expression | undefined {
  if (
    !isMethodDeclaration(node) &&
    !isGetAccessorDeclaration(node) &&
    !isSetAccessorDeclaration(node)
  )
    return undefined;
  return isComputedPropertyName(node.name) ? node.name.expression : undefined;
}

/** The values a `yield` hands as written: a directly delegated array's elements, or its operand. */
function writtenValues(node: YieldExpression): readonly Expression[] {
  if (node.expression === undefined) return [];
  const value = unwrapped(node.expression);
  if (node.asteriskToken === undefined || !isArrayLiteralExpression(value))
    return [node.expression];
  return value.elements.map((element) => (isSpreadElement(element) ? element.expression : element));
}

/** `value`, and what awaiting it adopts in turn: past an `await`, `Promise.resolve`'s input. */
function adopted(value: Expression): readonly Expression[] {
  const found = [value];
  let at = unwrapped(value);
  for (;;) {
    while (isAwaitExpression(at)) at = unwrapped(at.expression);
    const resolved = isCallExpression(at) ? nativePrefixArguments(at, RESOLVES, 1)?.[0] : undefined;
    if (resolved === undefined) return found;
    found.push(resolved);
    at = unwrapped(resolved);
  }
}

/**
 * A consumed generator contributes the values it yields, not its final return: an async one's only
 * where what consumes it awaits each (`awaited`), as a `for await` does — each with what awaiting
 * it adopts (`adopted`), as its `yield` awaits what it yields; what its `yield*` delegates to, the
 * reader reads awaited alike.
 */
export function yieldedAnswers(fn: Node, awaited = false): readonly Expression[] {
  return yieldsOf(fn, awaited).flatMap((node) => {
    const values = writtenValues(node);
    return awaited ? values.flatMap((each) => adopted(each)) : values;
  });
}

/** The operators whose value is either operand: `&&`, `||`, `??`, and their assignments. */
const EITHER: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.AmpersandAmpersandEqualsToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.QuestionQuestionToken,
]);

/** The operators whose value is their right operand: `,` and `=`. */
const RIGHT: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.CommaToken, SyntaxKind.EqualsToken]);

/**
 * What `at` answers past itself, as `leavesOf` reads it: where it is awaited, what awaiting adopts,
 * `Promise.resolve`'s input; either answer of a condition, either operand of `&&`, `||`, `??`, the
 * right of `,` and `=`. None of a leaf.
 */
function answeredBy(at: Expression, awaited: boolean): readonly Expression[] | undefined {
  const resolved =
    awaited && isCallExpression(at) ? nativePrefixArguments(at, RESOLVES, 1)?.[0] : undefined;
  if (resolved !== undefined) return [resolved];
  if (isConditionalExpression(at)) return [at.whenTrue, at.whenFalse];
  if (!isBinaryExpression(at)) return undefined;
  const { kind } = at.operatorToken;
  if (EITHER.has(kind)) return [at.left, at.right];
  return RIGHT.has(kind) ? [at.right] : undefined;
}

/** What `value` may answer: past parentheses, casts, awaits and what `answeredBy` reads past. */
function leavesOf(value: Expression, awaited: boolean): readonly Expression[] {
  const leaves: Expression[] = [];
  const pending = [value];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    let at = unwrapped(each);
    while (isAwaitExpression(at)) at = unwrapped(at.expression);
    const next = answeredBy(at, awaited);
    if (next === undefined) leaves.push(at);
    else pending.push(...next);
  }
  return leaves;
}

/**
 * Whether `leaf` answers a primitive the code computes, which holds nothing: of an operator but
 * those `answeredBy` reads past, of a template.
 */
function computesPrimitive(leaf: Expression): boolean {
  return (
    isBinaryExpression(leaf) ||
    isPrefixUnaryExpression(leaf) ||
    isPostfixUnaryExpression(leaf) ||
    isTypeOfExpression(leaf) ||
    isVoidExpression(leaf) ||
    isDeleteExpression(leaf) ||
    isTemplateExpression(leaf)
  );
}

/**
 * Whether `leaf` is what the reader maps to what the call hands (`write-return-arguments.ts`): a
 * formal of `fn`, the `arguments` it is handed, or a member read off either; or a member of `this`,
 * which the reader of a member's call reads.
 */
function formalSelection(leaf: Expression, fn: Node): boolean {
  let at = leaf;
  while (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    at = unwrapped(at.expression);
    while (isAwaitExpression(at)) at = unwrapped(at.expression);
  }
  if (at.kind === SyntaxKind.ThisKeyword) return true;
  if (!isIdentifier(at)) return false;
  const declaring = declaringOf(at);
  if (declaring === undefined) return at.text === 'arguments' && !passName(at, fn);
  const { variable } = declaring;
  return variable !== undefined && isParameterDeclaration(variable) && variable.parent === fn;
}

/** Whether a `for … of`, a `for … in` or a `catch` within `fn` around `name` gives each pass it. */
function passName(name: Identifier, fn: Node): boolean {
  for (let at: Node = name.parent; at !== fn && !isSourceFile(at); at = at.parent) {
    let declared: readonly Node[] = [];
    if (isCatchClause(at) && at.variableDeclaration !== undefined)
      declared = [at.variableDeclaration];
    else if (
      (isForOfStatement(at) || isForInStatement(at)) &&
      isVariableDeclarationList(at.initializer)
    )
      declared = at.initializer.declarations;
    const names = declared.flatMap((each) =>
      bindingIdentifiers((each as VariableDeclaration).name),
    );
    if (names.some((each) => each.text === name.text)) return true;
  }
  return false;
}

/**
 * Whether the read `name` is of a binding `fn` declares: a formal, a local, a function within it, a
 * name a loop or a `catch` within it gives each pass, the `arguments` it is handed — but `fn`
 * itself.
 */
function ownBinding(name: Identifier, fn: Node): boolean {
  const declaring = declaringOf(name);
  if (declaring === undefined) return passName(name, fn) || name.text === 'arguments';
  const declaration = declaring.variable ?? declaring.own;
  return (
    declaration !== undefined &&
    declaration !== fn &&
    declaration.pos >= fn.pos &&
    declaration.end <= fn.end
  );
}

/** Whether `leaf` reads a binding `fn` declares (`ownBinding`), anywhere within it. */
function readsOwnBinding(leaf: Node, fn: Node): boolean {
  let found = false;
  const visit = (node: Node): void => {
    if (found || isTypeNode(node)) return;
    if (isIdentifier(node) && readsBinding(node)) found = ownBinding(node, fn);
    if (!found) node.forEachChild(visit);
  };
  visit(leaf);
  return found;
}

/**
 * Whether a `yield` of `fn` may hand what the reader maps to no formal of its own: a value
 * (`leavesOf`) but a formal or a member read off one (`formalSelection`), a primitive the code
 * computes, or what reads no binding `fn` declares — `yield read(state)`, `yield { state }`, a
 * local given a formal, `yield* more(state)` — which any formal may reach.
 */
export function yieldsUnmapped(fn: Node, awaited = false): boolean {
  return yieldsOf(fn, awaited).some((node) => {
    return writtenValues(node).some((value) => {
      return leavesOf(value, awaited).some(
        (leaf) =>
          !computesPrimitive(leaf) && !formalSelection(leaf, fn) && readsOwnBinding(leaf, fn),
      );
    });
  });
}

/** What `call` hands the function it calls, each whole: its arguments, a tag's substitutions. */
export function handedValues(
  call: CallExpression | TaggedTemplateExpression,
): readonly Expression[] {
  if (isCallExpression(call))
    return call.arguments.map((each) => (isSpreadElement(each) ? each.expression : each));
  return isTemplateExpression(call.template)
    ? call.template.templateSpans.map((span) => span.expression)
    : [];
}
