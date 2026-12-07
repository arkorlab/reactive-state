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
  isSourceFile,
  isSpreadAssignment,
  type ObjectLiteralExpression,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { executionOwner } from './framed-array-mutations.ts';
import { framedSelectedValues } from './framed-forwarded-selections.ts';
import { framedHeldValues, type Held, replacesMember } from './framed-held-members.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import type { MemberWrite } from './framed-member-writes.ts';
import { framedObjectSources } from './framed-object-members.ts';
import { constantOrigin, framedSourceValues } from './framed-sources.ts';
import { loopBody } from './framed-writes.ts';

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
  const expanded = expandCopiedMembers(sources);
  if (expanded === undefined) return [];
  for (const source of expanded) {
    const selections = framedSelectedValues(source.value, source.keys, point);
    if (selections.length === 0) return [];
    if (selections.some((each) => each.keys.length > 0 || !collectAllocations(each.value, objects)))
      return [];
  }
  return [...objects];
}

/** Follow copies in evaluation order, without proving identity through a recursive spread. */
function expandCopiedMembers(sources: readonly Held[]): readonly Held[] | undefined {
  const result: Held[] = [];
  const pending = sources.map((source) => ({ source, leave: false }));
  const paths = new Map<Expression, Map<string, 'visiting' | 'done'>>();
  for (let task = pending.pop(); task !== undefined; task = pending.pop()) {
    const { source } = task;
    const literal = unwrapped(source.value);
    if (
      !isObjectLiteralExpression(literal) ||
      source.keys.length === 0 ||
      !literal.properties.some((member) => isSpreadAssignment(member))
    ) {
      result.push(source);
      continue;
    }
    const path = JSON.stringify(source.keys);
    const visited = paths.get(literal) ?? new Map<string, 'visiting' | 'done'>();
    if (task.leave) visited.set(path, 'done');
    if (visited.get(path) === 'done') continue;
    if (visited.get(path) === 'visiting') return undefined;
    paths.set(literal, visited.set(path, 'visiting'));
    pending.push({ source, leave: true });
    const copied = copiedObjectMembers(literal, source.keys);
    if (copied === undefined) return undefined;
    for (const each of copied) pending.push({ source: each, leave: false });
  }
  return result;
}

/** Named operands contribute the field they held at the spread, before any later binding or field replacement. */
function copiedObjectMembers(
  literal: ObjectLiteralExpression,
  keys: readonly string[],
): readonly Held[] | undefined {
  const [key, ...rest] = keys;
  if (key === undefined) return undefined;
  const result: Held[] = [];
  const members = framedObjectSources(literal, [key]) ?? [];
  for (const selected of members) {
    const operand = unwrapped(selected.value);
    if (!isSpreadAssignment(selected.value.parent) || !isIdentifier(operand)) {
      result.push({ value: selected.value, keys: [...selected.keys, ...rest] });
      continue;
    }
    if (repeatedCopy(operand)) return undefined;
    const before = framedHeldValues(operand, selected.keys, operand);
    if (before === undefined) return undefined;
    const sources = before.initial === undefined ? before.held : [...before.held, before.initial];
    const copied = sources.filter((source) => source.value !== literal);
    if (copied.length === 0) return undefined;
    for (const source of copied)
      result.push({ value: source.value, keys: [...source.keys, ...rest] });
  }
  return result;
}

/** A previous loop pass can already have installed a copy from the same literal. */
function repeatedCopy(operand: Identifier): boolean {
  const owner = executionOwner(operand);
  for (let at: Node = operand; at !== owner && !isSourceFile(at); at = at.parent)
    if (loopBody(at) !== undefined) return true;
  return false;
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
