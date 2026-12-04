import {
  type CallExpression,
  type Expression,
  type Node,
  type SourceFile,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isIdentifier,
  isPropertyAccessExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { useOf } from './code-globals.ts';
import { sourceArrayFunction } from './framed-array-functions.ts';
import { arrayMethodMayBeOverridden } from './framed-arrays.ts';
import { type FrameDeclaration, frameMemberName } from './framed-bindings.ts';
import { resolvesToCallable } from './native-proto-entries.ts';
import { isTypeSyntax } from './type-syntax.ts';

/**
 * Where a local function is called with what a module holds: by a direct call, or as the callback
 * of an array method, which hands it an element of its receiver (and the receiver itself).
 */

/** An iterating method call that gives its callback an element of `receiver`. */
export interface CallbackSite {
  readonly receiver: Expression;
  /** The callback parameter that holds the element: the second of `reduce`, else the first. */
  readonly element: number;
  /** Whether the first parameter is an accumulator (`reduce`, `reduceRight`). */
  readonly reducing: boolean;
  /** The accumulator's explicit initial value; without one it starts as the first element. */
  readonly seed: Expression | undefined;
}

interface CallableUses {
  readonly calls: readonly CallExpression[];
  readonly callbacks: readonly CallbackSite[];
}

/** Array methods that call their first argument with an element, by the element's parameter. */
const ITERATING: ReadonlyMap<string, number> = new Map([
  ['every', 0],
  ['filter', 0],
  ['find', 0],
  ['findIndex', 0],
  ['findLast', 0],
  ['findLastIndex', 0],
  ['flatMap', 0],
  ['forEach', 0],
  ['map', 0],
  ['reduce', 1],
  ['reduceRight', 1],
  ['some', 0],
]);

const USES = new WeakMap<FrameDeclaration, CallableUses>();

/** The array method call that takes `callback` (a function or a reference to one) as its callback. */
export function callbackSiteOf(callback: Node): CallbackSite | undefined {
  const { at, parent } = useOf(callback);
  if (!isCallExpression(parent) || !isExpression(at) || parent.arguments[0] !== at)
    return undefined;
  const callee = unwrapped(parent.expression);
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return undefined;
  const method = frameMemberName(callee);
  if (method === undefined) return undefined;
  const element = ITERATING.get(method);
  if (
    element === undefined ||
    sourceArrayFunction(callee) ||
    arrayMethodMayBeOverridden(parent, method)
  )
    return undefined;
  return { receiver: callee.expression, element, reducing: element > 0, seed: parent.arguments[1] };
}

/** The direct calls of `declaration` in `source`, and the array methods that take it as callback. */
export function callableUses(source: SourceFile, declaration: FrameDeclaration): CallableUses {
  const cached = USES.get(declaration);
  if (cached !== undefined) return cached;
  const calls: CallExpression[] = [];
  const callbacks: CallbackSite[] = [];
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeSyntax(node)) continue;
    if (isCallExpression(node) && resolvesToCallable(node.expression, declaration))
      calls.push(node);
    if (isIdentifier(node) && node !== declaration.name) {
      const site = callbackSiteOf(node);
      if (site !== undefined && resolvesToCallable(node, declaration)) callbacks.push(site);
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  const uses: CallableUses = { calls, callbacks };
  USES.set(declaration, uses);
  return uses;
}
