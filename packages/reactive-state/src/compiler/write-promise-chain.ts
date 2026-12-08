import {
  type CallExpression,
  type Expression,
  isCallExpression,
  isIdentifier,
  isElementAccessExpression,
  isPropertyAccessExpression,
  isNewExpression,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedHeldValues } from './framed-held-members.ts';
import { constantOrigin } from './framed-sources.ts';

const METHODS = new Set(['catch', 'finally', 'then']);

export interface Operation {
  readonly name: string;
  readonly call: CallExpression;
}

/** Find the native-shaped continuation links from the outer call back to its receiver. */
export function promiseChain(
  start: CallExpression,
): { readonly root: Expression; readonly links: readonly Operation[] } | undefined {
  const links: Operation[] = [];
  const seen = new Set<Expression>();
  let at: Expression = start;
  let root: Expression = start;
  while (isCallExpression(at) && !seen.has(at)) {
    seen.add(at);
    const method = unwrapped(at.expression);
    if (!isPropertyAccessExpression(method) && !isElementAccessExpression(method)) break;
    const name = frameMemberName(method);
    if (name === undefined || !METHODS.has(name)) break;
    const receiver = unwrapped(method.expression);
    if (isIdentifier(receiver) && (framedHeldValues(receiver, [name], at)?.held.length ?? 0) > 0)
      return undefined;
    links.push({ name, call: at });
    root = receiver;
    const resolved = constantOrigin(receiver);
    at =
      resolved !== undefined && (isCallExpression(resolved) || isNewExpression(resolved))
        ? resolved
        : receiver;
  }
  return links.length === 0 ? undefined : { root, links };
}
