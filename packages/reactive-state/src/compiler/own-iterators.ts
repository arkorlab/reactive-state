import {
  type Expression,
  type FunctionExpression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpressionStatement,
  isForOfStatement,
  isFunctionExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  isTypeOfExpression,
  type Node,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { closedBinding, statementIn } from './closed-bindings.ts';
import { globalPathOf } from './code-globals.ts';
import { writtenTarget } from './framed-array-mutations.ts';
import { yieldsOf } from './getter-answers.ts';
import { cutWalk } from './returned-answers.ts';
import { keyName } from './write-member-names.ts';
import { ANY, entered, isItself, left, type Path, reachedAs } from './write-paths.ts';

/**
 * The iterator the language's `Array.from` steps through of an array the code shows whole, where a
 * statement of its block installed one of the code's own (`language-answers.ts`): a `const` of an
 * array's literal that spreads nothing, whose every use is what `Array.from` or `Array.fromAsync`
 * is handed first, a statement of its block assigning its `[Symbol.iterator]`, or a read that
 * installs none (`readsAlone`). Any other use — a call it is handed to, `Object.defineProperty`
 * among them, a name that holds it too — may install one the code does not show.
 */

/** How the names a write reaches are read of an expression: `partsOf`, in turn. */
type Parts<Reach> = (node: Node, path: Path) => readonly Reach[];

/** The copies of the language's that step through what they are handed first by its iterator. */
const COPYING: ReadonlySet<string> = new Set(['Array.from', 'Array.fromAsync']);

/**
 * What a use of the array's name is: copied, an iterator installed by a statement of its block (the
 * assignment), a read that installs none, or one that may install one elsewhere — in a nested block,
 * a function, a pattern, a call it is handed to, a name that holds it too.
 */
type Use =
  | { readonly kind: 'copied' }
  | { readonly kind: 'installed'; readonly at: Node; readonly value: Expression }
  | { readonly kind: 'read' }
  | { readonly kind: 'elsewhere' };

/** The key whose write sets an object's prototype, and so the iterator it inherits. */
const PROTOTYPE = '__proto__';

/**
 * Whether `use`, a use of the array's name, reads the array alone, which installs no iterator on it:
 * a member it names but `__proto__`, read, called or written; an element read, or written by a key
 * the code spells but `__proto__`; what a loop of `for…of` or a spread steps through; `typeof`.
 */
function readsAlone(use: Identifier): boolean {
  const { parent } = use;
  if (isPropertyAccessExpression(parent) && parent.expression === use) {
    return parent.name.text !== PROTOTYPE;
  }
  if (isElementAccessExpression(parent) && parent.expression === use) {
    const key = keyName(parent.argumentExpression);
    return !writtenTarget(parent) || (key !== undefined && key !== PROTOTYPE);
  }
  return (
    (isForOfStatement(parent) && parent.expression === use) ||
    isSpreadElement(parent) ||
    isTypeOfExpression(parent)
  );
}

/** How `use`, a use of the array's name, reads it (see above), of the array's `block`. */
function useOf(use: Identifier, block: Node): Use {
  const { parent } = use;
  if (isCallExpression(parent) && parent.arguments[0] === use) {
    const callee = globalPathOf(unwrapped(parent.expression))?.join('.');
    if (callee !== undefined && COPYING.has(callee)) {
      return { kind: 'copied' };
    }
  }
  const key =
    isElementAccessExpression(parent) && parent.expression === use
      ? globalPathOf(unwrapped(parent.argumentExpression))?.join('.')
      : undefined;
  if (key !== 'Symbol.iterator' || !writtenTarget(parent)) {
    return readsAlone(use) ? { kind: 'read' } : { kind: 'elsewhere' };
  }
  const assignment = parent.parent;
  const installs =
    isBinaryExpression(assignment) &&
    assignment.left === parent &&
    assignment.operatorToken.kind === SyntaxKind.EqualsToken &&
    isExpressionStatement(assignment.parent) &&
    assignment.parent.parent === block;
  return installs
    ? { at: assignment.parent, kind: 'installed', value: assignment.right }
    : { kind: 'elsewhere' };
}

/** Whether `fn` reads its `this`, which the walk does not carry to it: the array it steps through. */
function readsThis(fn: Node): boolean {
  let reads = false;
  const visit = (node: Node): void => {
    if (reads || node.kind === SyntaxKind.ThisKeyword) {
      reads = true;
      return;
    }
    node.forEachChild(visit);
  };
  visit(fn);
  return reads;
}

/** An iterator a statement of the array's block installs (`useOf`). */
type Installed = Extract<Use, { readonly kind: 'installed' }>;

/**
 * What the uses of an array (`reads`, see `useOf`) say of the iterators installed on it: those its
 * block's statements install; `null` where a use may install one elsewhere, or where a statement
 * installs one beside a read, which leaves the array not shown whole; `undefined` of reads alone —
 * the caller reads its elements.
 */
function installationsOf(reads: readonly Use[]): readonly Installed[] | null | undefined {
  if (reads.some((read) => read.kind === 'elsewhere')) {
    return null;
  }
  const installed = reads.filter((read): read is Installed => read.kind === 'installed');
  if (reads.some((read) => read.kind === 'read')) {
    return installed.length === 0 ? undefined : null;
  }
  return installed;
}

/**
 * The iterator a copy `call` of `source` steps through (see above): of an array whose last iterator a
 * statement before the copy's installed, that function; `undefined` where the code shows none,
 * the copy is no statement of the array's block, or the array is not shown whole — the caller reads
 * its elements. `null` where it installs one the code does not show — elsewhere than by a statement
 * of the block, or one that reads its `this` (`readsThis`) — or one beside a use of the array read
 * otherwise, which leaves which iterator the copy steps through unshown: anything.
 */
function ownIteratorOf(source: Expression, call: Node): FunctionExpression | null | undefined {
  const binding = closedBinding(source);
  const array = binding === undefined ? undefined : unwrapped(binding.declaration.initializer);
  if (
    binding === undefined ||
    array === undefined ||
    !isArrayLiteralExpression(array) ||
    array.elements.some((each) => isSpreadElement(each))
  ) {
    return undefined;
  }
  const installed = installationsOf(binding.uses.map((use) => useOf(use, binding.block)));
  if (installed === null || installed === undefined) {
    return installed;
  }
  const statement = statementIn(call, binding.block);
  if (statement === undefined) {
    return installed.length === 0 ? undefined : null;
  }
  const last = installed.findLast(({ at }) => at.pos < statement.pos);
  if (last === undefined) {
    return undefined;
  }
  const fn = unwrapped(last.value);
  const asynchronous =
    isFunctionExpression(fn) &&
    fn.modifiers?.some((each) => each.kind === SyntaxKind.AsyncKeyword) === true;
  return !asynchronous &&
    isFunctionExpression(fn) &&
    fn.asteriskToken !== undefined &&
    !readsThis(fn.body)
    ? fn
    : null;
}

/**
 * What an element of a copy `call` makes of `source` holds where an iterator of the code's own steps
 * through it (`ownIteratorOf`), where `path` lands in the copy: what that generator yields — of a
 * `yield*`, an element of what it delegates to; settled first, of `Array.fromAsync`'s (`settled`) —
 * or anything, of an iterator the code does not show. `undefined` where the language's iterator
 * steps through it: the caller reads its elements.
 */
export function ownIterated<Reach>(
  {
    call,
    settled,
    source,
  }: { readonly source: Expression; readonly call: Node; readonly settled: boolean },
  path: Path,
  parts: Parts<Reach>,
): readonly Reach[] | undefined {
  const own = ownIteratorOf(source, call);
  if (own === undefined) {
    return undefined;
  }
  if (own === null) {
    cutWalk();
    return [];
  }
  if (isItself(path)) {
    return [];
  }
  const rest = settled ? reachedAs(left(path), 'settled') : left(path);
  return yieldsOf(own).flatMap((each) => {
    const value = each.expression;
    if (value === undefined) {
      return [];
    }
    return parts(value, each.asteriskToken === undefined ? rest : entered(ANY, rest));
  });
}
