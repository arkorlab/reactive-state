import {
  type Expression,
  type Identifier,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues, type Held, replacesMember } from './framed-held-members.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import type { MemberWrite } from './framed-member-writes.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';

/** All literal allocations a saved path may hold, when each reaching source identifies one. */
export function capturedObjects(
  name: Identifier,
  keys: readonly string[],
  point: Node,
): readonly Expression[] {
  const held = framedHeldValues(name, keys, point);
  if (held === undefined) return [];
  const sources = held.initial === undefined ? held.held : [...held.held, held.initial];
  return capturedSourceObjects(sources, point);
}

/** Resolve a set of reaching source expressions at the point at which their field values were copied. */
export function capturedSourceObjects(
  sources: readonly Held[],
  point: Node,
): readonly Expression[] {
  const objects = new Set<Expression>();
  for (const source of sources) {
    const selections = framedSelectedValues(source.value, source.keys, point);
    if (selections.length === 0) return [];
    for (const selected of selections) {
      if (selected.keys.length > 0 || !collectAllocations(selected.value, objects)) return [];
    }
  }
  return [...objects];
}

/** Only branch selection and immutable aliases preserve the identity of a literal allocation. */
function collectAllocations(source: Expression, objects: Set<Expression>): boolean {
  const states = new Map<Expression, 'visiting' | 'done'>();
  const pending = [{ source, leave: false }];
  for (let task = pending.pop(); task !== undefined; task = pending.pop()) {
    const value = constantOrigin(task.source);
    if (value === undefined) return false;
    if (isObjectLiteralExpression(value) || isArrayLiteralExpression(value)) {
      objects.add(value);
      continue;
    }
    if (task.leave) states.set(value, 'done');
    const state = states.get(value);
    if (state === 'done') continue;
    if (state === 'visiting') return false;
    states.set(value, 'visiting');
    pending.push({ source: value, leave: true });
    const branches = conditionalAllocations(value);
    if (branches === undefined) return false;
    for (const branch of branches) pending.push({ source: branch, leave: false });
  }
  return true;
}

/** A conditional chooses one operand without copying its object or array. */
function conditionalAllocations(value: Expression): readonly Expression[] | undefined {
  return isConditionalExpression(value) ? framedSourceValues(value) : undefined;
}

/** The name actually written, before the member index groups its whole-binding aliases. */
export function writtenObjectName(node: Node): Identifier | undefined {
  let target: Expression | undefined;
  if (isCallExpression(node)) [target] = framedArgumentPrefix(node, node.arguments).values;
  else if (isBinaryExpression(node)) target = node.left;
  if (target === undefined) return undefined;
  let root = unwrapped(target);
  while (isPropertyAccessExpression(root) || isElementAccessExpression(root))
    root = unwrapped(root.expression);
  return isIdentifier(root) ? root : undefined;
}

/** Only assignments to proven data slots can discard previous values on a captured object. */
export function replacesCapturedSlot(
  objects: readonly Expression[],
  write: Pick<MemberWrite, 'node' | 'path'>,
): boolean {
  return objects.length > 0 && objects.every((object) => replacesMember(object, write, []));
}
