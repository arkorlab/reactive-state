import {
  type CallExpression,
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isAwaitExpression,
  isCallExpression,
  isCatchClause,
  isConditionalExpression,
  isElementAccessExpression,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  isPropertyAccessExpression,
  isSourceFile,
  isSpreadElement,
  isTryStatement,
  isTypeAssertion,
  isVariableDeclaration,
  isYieldExpression,
  type Node,
  type YieldExpression,
} from 'typescript/ast';

import { isFunctionLike } from './answers.ts';
import { unwrapped } from './bounded.ts';
import { bindingIdentifiers } from './scope.ts';
import { assignedTo, declaringOf } from './write-declarations.ts';

/**
 * What a generator of the application's is sent (`param-writes.ts`): what `next(value)` or
 * `throw(value)` of an iterator a call of it made hands it — `steps.next(viewer)` of `const steps =
 * mark()`, of the names that hold the iterator and what they are assigned, borrowed by `call` or
 * `apply` — which the `yield` it stopped at answers, or a `catch` around it is handed; and whether
 * what a write in the generator lands in may be that: the answer of a `yield` of its own the walk of
 * what holds the write's target reaches (`Reached['yields']`), or a look back from the target finds
 * (`sentTo`), but a `yield*`'s, which answers what the iterator it hands on returns — or the
 * variable of a `catch` whose `try` stops at one.
 */

/**
 * How many expressions an iterator is followed through to the calls that made it, and a look back
 * from what a write lands in for a `yield`'s answer reads (`sentTo`), at most.
 */
const SENDS = { followed: 16, read: 64 } as const;

/** The methods of an iterator that send its generator what they are handed. */
const SENDING: ReadonlySet<string> = new Set(['next', 'throw']);

/** What a walk of what holds a write's target reached (`written-aliases.ts`). */
interface Walked {
  readonly names: readonly { readonly name: Identifier }[];
  readonly yields: readonly YieldExpression[];
}

/** Whether `fn` is a generator: a function or a method written with `*`. */
export function isGenerator(fn: Node): boolean {
  return (
    (isFunctionDeclaration(fn) || isFunctionExpression(fn) || isMethodDeclaration(fn)) &&
    fn.asteriskToken !== undefined
  );
}

/** The nearest function around `node`: of a `yield`, the generator it stands in. */
function nearest(node: Node): Node | undefined {
  for (let at = node.parent; !isSourceFile(at); at = at.parent) {
    if (isFunctionLike(at)) {
      return at;
    }
  }
  return undefined;
}

/** Whether `block` holds a `yield` of `fn`'s own: where `fn` may stop. */
function stopsIn(block: Node, fn: Node): boolean {
  let found = false;
  const visit = (node: Node): void => {
    found ||= isYieldExpression(node) && nearest(node) === fn;
    if (!found) {
      node.forEachChild(visit);
    }
  };
  visit(block);
  return found;
}

/**
 * Whether `name` reads the variable of a `catch` in `fn` whose `try` stops at a `yield` of `fn`'s:
 * what `throw(value)` throws there.
 */
function caughtIn(name: Identifier, fn: Node): boolean {
  for (let at: Node = name.parent; at !== fn && !isSourceFile(at); at = at.parent) {
    if (!isCatchClause(at) || at.variableDeclaration === undefined) {
      continue;
    }
    if (bindingIdentifiers(at.variableDeclaration.name).some((bound) => bound.text === name.text)) {
      return isTryStatement(at.parent) && stopsIn(at.parent.tryBlock, fn);
    }
  }
  return false;
}

/**
 * The calls that made the iterator a `yield*` (`node`) of `fn`'s own hands on — by a name too
 * (`madeBy`) — whose generators are sent what `fn`'s is as it runs; none of another node.
 */
export function delegatedBy(node: Node, fn: Node): readonly CallExpression[] {
  if (!isYieldExpression(node) || node.asteriskToken === undefined || nearest(node) !== fn) {
    return [];
  }
  return node.expression === undefined ? [] : madeBy(node.expression);
}

/** What `node` may hold as it is read next: past wrappers, an `await`, a member, a condition. */
function nextOf(node: Expression): readonly Expression[] {
  const at = unwrapped(node);
  if (isAwaitExpression(at) || isTypeAssertion(at)) {
    return [at.expression];
  }
  if (isPropertyAccessExpression(at) || isElementAccessExpression(at)) {
    return [at.expression];
  }
  if (isConditionalExpression(at)) {
    return [at.whenTrue, at.whenFalse];
  }
  if (!isIdentifier(at)) {
    return [];
  }
  const declared = declaringOf(at)?.variable;
  if (declared === undefined || !isVariableDeclaration(declared)) {
    return [];
  }
  const assigned = assignedTo(declared, at).map((each) => each.value);
  return declared.initializer === undefined ? assigned : [declared.initializer, ...assigned];
}

/**
 * Whether what `target` holds may be what `fn` is sent, looked for back from it: through the names
 * it reads and what they are declared and assigned with — a name of the module's among them, where
 * a walk of what holds it ends — members, conditions and an `await`, to a `yield` of `fn`'s own,
 * but a `yield*`.
 */
function sentTo(target: Expression, fn: Node): boolean {
  const seen = new Set<Node>();
  const pending: Expression[] = [target];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const at = unwrapped(each);
    if (seen.has(at) || seen.size >= SENDS.read) {
      continue;
    }
    seen.add(at);
    if (isYieldExpression(at)) {
      if (at.asteriskToken === undefined && nearest(at) === fn) {
        return true;
      }
      continue;
    }
    pending.push(...nextOf(at));
  }
  return false;
}

/**
 * Whether what a write lands in — `target`, as `walked` reached it — may be what `fn` is sent (see
 * above), or a look back from it finds so (`sentTo`).
 */
export function sentIn(walked: Walked, target: Expression, fn: Node): boolean {
  if (!isGenerator(fn)) {
    return false;
  }
  return (
    walked.yields.some((each) => nearest(each) === fn) ||
    walked.names.some(({ name }) => caughtIn(name, fn)) ||
    sentTo(target, fn)
  );
}

/**
 * The calls that made the iterator `receiver` is — of a name that holds it, what it is declared and
 * assigned with, through the names those hold in turn, either answer of a condition — none the code
 * does not show: a parameter's, a member's.
 */
function iteratorsMade(receiver: Expression): readonly CallExpression[] {
  const made: CallExpression[] = [];
  const seen = new Set<Node>();
  const pending: Expression[] = [receiver];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const at = unwrapped(each);
    if (seen.has(at) || seen.size >= SENDS.followed) {
      continue;
    }
    seen.add(at);
    if (isCallExpression(at)) {
      made.push(at);
    } else if (isConditionalExpression(at)) {
      pending.push(at.whenTrue, at.whenFalse);
    } else if (isIdentifier(at)) {
      const declared = declaringOf(at)?.variable;
      if (
        declared !== undefined &&
        isVariableDeclaration(declared) &&
        isIdentifier(declared.name)
      ) {
        const assigned = assignedTo(declared, at).filter(({ keys }) => keys.length === 0);
        pending.push(...assigned.map(({ value }) => value));
        if (declared.initializer !== undefined) {
          pending.push(declared.initializer);
        }
      }
    }
  }
  return made;
}

/**
 * The calls that made the iterator `iterator` is: itself, a call; of a name, the calls it is
 * declared and assigned with (`iteratorsMade`).
 */
export function madeBy(iterator: Expression): readonly CallExpression[] {
  const at = unwrapped(iterator);
  return isCallExpression(at) ? [at] : iteratorsMade(at);
}

/** What a list `apply` is handed hands first: of an array's literal, its first element; else any. */
function appliedOf(list: Expression | undefined): Expression | undefined {
  const at = list === undefined ? undefined : unwrapped(list);
  if (at === undefined || !isArrayLiteralExpression(at)) {
    return list;
  }
  const [first] = at.elements;
  return first !== undefined && isSpreadElement(first) ? first.expression : first;
}

/**
 * Whether `receiver` is an iterator a call makes where it stands, `mark().next(value)`: one not
 * started, which no `yield` of its generator's sends a value to, nor a `catch` of it takes a throw.
 */
function unstarted(receiver: Expression): boolean {
  return isCallExpression(unwrapped(receiver));
}

/**
 * What `call` sends a generator, of `next(value)` or `throw(value)` of an iterator a call of it made
 * — borrowed too, `steps.next.call(steps, value)`, `steps.next.apply(steps, [value])` — the calls
 * that made the iterator (`iteratorsMade`), and the value: of a spread, the list; none of another,
 * nor of an iterator not started (`unstarted`).
 */
export function sentBy(
  call: Node,
): { readonly made: readonly CallExpression[]; readonly value: Expression } | undefined {
  if (!isCallExpression(call)) {
    return undefined;
  }
  const callee = unwrapped(call.expression);
  if (!isPropertyAccessExpression(callee)) {
    return undefined;
  }
  const [first, second] = call.arguments;
  if (SENDING.has(callee.name.text)) {
    const value = first !== undefined && isSpreadElement(first) ? first.expression : first;
    return value === undefined || unstarted(callee.expression)
      ? undefined
      : { made: iteratorsMade(callee.expression), value };
  }
  const method = unwrapped(callee.expression);
  if (!isPropertyAccessExpression(method) || !SENDING.has(method.name.text)) {
    return undefined;
  }
  const borrowed = callee.name.text === 'call' ? second : undefined;
  const value = callee.name.text === 'apply' ? appliedOf(second) : borrowed;
  if (value === undefined || first === undefined || isSpreadElement(first) || unstarted(first)) {
    return undefined;
  }
  return { made: iteratorsMade(first), value: isSpreadElement(value) ? value.expression : value };
}
