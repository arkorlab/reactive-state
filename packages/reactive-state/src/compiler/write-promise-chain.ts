import {
  type CallExpression,
  type Expression,
  type Identifier,
  type Node,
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
import { framedAssignedValues } from './framed-writes.ts';

const METHODS = new Set(['catch', 'finally', 'then']);

export interface Operation {
  readonly name: string;
  readonly call: CallExpression;
}

/**
 * Whether code writes the method onto the variable. A value assigned to the variable itself does
 * not: what it may hold is followed from the receivers of the chain.
 */
function writesMethod(receiver: Identifier, name: string, at: Node): boolean {
  const assigned = new Set<Expression>(framedAssignedValues(receiver));
  const held = framedHeldValues(receiver, [name], at)?.held ?? [];
  return held.some((each) => !assigned.has(each.value));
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
    if (isIdentifier(receiver) && writesMethod(receiver, name, at)) return undefined;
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
