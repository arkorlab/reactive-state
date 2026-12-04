import {
  type CallExpression,
  type Expression,
  isArrayLiteralExpression,
  isCallExpression,
  isPropertyAccessExpression,
  isSpreadElement,
  type Node,
  type PropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { globalPathOf } from './code-globals.ts';

/**
 * Which function of the language's a call borrows by the path the code writes it by — by `call`,
 * `apply`, `Reflect.apply`, or `bind` and called at once — what for its `this`, and what it hands it
 * as the code writes it: `Promise.resolve.call(Promise, viewer)`, `Promise.resolve.apply(Promise,
 * [viewer])`, `Reflect.apply(Promise.resolve, Promise, [viewer])`,
 * `Promise.resolve.bind(Promise)(viewer)`. Of a list an array's literal writes, its elements; of a
 * list the code does not write, or a spread where it hands `this` or the list, none known. What
 * such a call answers is read apart (`borrowed-natives.ts`).
 */

/** A function a call borrows by its path, what for its `this`, and what it hands it. */
export interface Lent {
  readonly path: readonly string[];
  readonly self: Expression | undefined;
  readonly given: readonly Expression[] | undefined;
}

/** What a list handed as arguments (`list`) holds: of an array's literal, its elements; else none known. */
function listedOf(list: Expression | undefined): readonly Expression[] | undefined {
  if (list === undefined) {
    return [];
  }
  const at = unwrapped(list);
  return isArrayLiteralExpression(at) ? at.elements : undefined;
}

/** What `call`, of `Reflect.apply` itself, which a borrowed `apply` is named as, lends (see below). */
function reflectedOf(call: CallExpression): Lent | undefined {
  const [first, second, list] = call.arguments;
  const path = first === undefined ? undefined : globalPathOf(unwrapped(first));
  const spread = spreadBefore(call.arguments, 2);
  return path === undefined
    ? undefined
    : { given: spread ? undefined : listedOf(list), path, self: spread ? undefined : second };
}

/** What `call`, of a `call` or an `apply` of a function its path names (`callee`), lends. */
function borrowedBy(call: CallExpression, callee: PropertyAccessExpression): Lent | undefined {
  const [first, second] = call.arguments;
  const path = globalPathOf(unwrapped(callee.expression));
  const calling = callee.name.text === 'call';
  const spread = spreadBefore(call.arguments, calling ? 0 : 1);
  const handed = calling ? call.arguments.slice(1) : listedOf(second);
  return path === undefined
    ? undefined
    : { given: spread ? undefined : handed, path, self: spread ? undefined : first };
}

/** What `call`, of a function `bind` made (`made`) and called at once, lends. */
function boundBy(call: CallExpression, made: CallExpression): Lent | undefined {
  const bind = unwrapped(made.expression);
  if (!isPropertyAccessExpression(bind) || bind.name.text !== 'bind') {
    return undefined;
  }
  const path = globalPathOf(unwrapped(bind.expression));
  const [self, ...bound] = made.arguments;
  const spread = self !== undefined && isSpreadElement(self);
  const given = spread ? undefined : [...bound, ...call.arguments];
  return path === undefined ? undefined : { given, path, self: spread ? undefined : self };
}

/**
 * The function `call` borrows by the path the code writes, what for its `this`, and what it hands
 * it (see above): of a spread where it hands `this` or a list, none known; none of a call of
 * another form.
 */
export function lentOf(call: CallExpression): Lent | undefined {
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    return reflectedOf(call);
  }
  if (isPropertyAccessExpression(callee) && ['apply', 'call'].includes(callee.name.text)) {
    return borrowedBy(call, callee);
  }
  return isCallExpression(callee) ? boundBy(call, callee) : undefined;
}

/** Whether a spread stands among `given` at `place` or before it: what it hands there unknown. */
function spreadBefore(given: readonly Expression[], place: number): boolean {
  return given.slice(0, place + 1).some((each) => isSpreadElement(each));
}

/**
 * The function of the language's `node` borrows by the path the code writes — by `call`, `apply`,
 * `Reflect.apply`, or `bind` and called at once (`bound`) — and what it hands it as the code writes
 * it, a spread among it past where it hands `this` (see above); none of a list the code does not
 * show, nor of a call of another form.
 */
export function lentArguments(
  node: Node,
):
  | { readonly global: string; readonly given: readonly Expression[]; readonly bound: boolean }
  | undefined {
  const lent = isCallExpression(node) ? lentOf(node) : undefined;
  if (lent?.given === undefined || !isCallExpression(node)) {
    return undefined;
  }
  const bound = isCallExpression(unwrapped(node.expression));
  return { bound, given: lent.given, global: lent.path.join('.') };
}
