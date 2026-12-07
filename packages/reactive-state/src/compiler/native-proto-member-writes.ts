import {
  type BinaryExpression,
  type CallExpression,
  type ForOfStatement,
  type Expression,
  type Node,
  type ObjectLiteralExpression,
  type PropertyAssignment,
  type SourceFile,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isComputedPropertyName,
  isElementAccessExpression,
  isExpression,
  isForOfStatement,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isOmittedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isTypeNode,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { fillMayWriteIndex } from './framed-array-fill-ranges.ts';
import { arrayMethodMayBeOverridden } from './framed-arrays.ts';
import { constantKey, frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix, framedPossibleArguments } from './framed-keys.ts';
import { possibleKey } from './framed-mutator-keys.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { containsOrigin, originsOf, sharesOrigin } from './native-proto-aliases.ts';
import type { ExpressionSelection } from './native-proto-selections.ts';
import { memberName } from './write-member-names.ts';

/**
 * Source-visible member and mutator writes into an object or array origin (`payload.key = k`,
 * `[payload.key] = [k]`, `Object.assign(payload, …)`, `Reflect.set(payload, …)`, `payload.push(k)`),
 * plus destructuring LHS leaf target extraction.
 */

const SPLICE_ITEM_START = 2;
const ARGUMENTS = { defineProperty: 3, reflectSet: 4 } as const;

interface MemberQuery {
  readonly origins: ReadonlySet<Node>;
  readonly head: string | undefined;
  readonly tail: readonly (string | undefined)[];
  readonly keys: readonly (string | undefined)[];
}

/** Leaf target expressions written by a direct or destructuring assignment LHS `target`. */
export function patternLeafTargets(target: Expression): readonly Expression[] {
  return patternLeaves(target).map(({ value }) => value);
}

/** The property or position within the assigned value that supplies each target. */
function patternLeaves(target: Expression): readonly ExpressionSelection[] {
  const leaves: ExpressionSelection[] = [];
  const pending: ExpressionSelection[] = [{ value: target, keys: [] }];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const value = unwrapped(current.value);
    if (isArrayLiteralExpression(value)) {
      pushArrayPatternItems(value.elements, current.keys, pending);
      continue;
    }
    if (isObjectLiteralExpression(value)) {
      pushObjectPatternItems(value.properties, current.keys, pending);
      continue;
    }
    leaves.push({ value, keys: current.keys });
  }
  return leaves;
}

function pushArrayPatternItems(
  elements: readonly Expression[],
  keys: ExpressionSelection['keys'],
  pending: ExpressionSelection[],
): void {
  for (const [index, each] of elements.entries()) {
    if (isOmittedExpression(each)) continue;
    const spread = isSpreadElement(each);
    const inner = spread ? each.expression : each;
    pending.push({
      value: unwrapPatternDefault(inner),
      keys: [...keys, spread ? undefined : String(index)],
    });
  }
}

function pushObjectPatternItems(
  properties: ObjectLiteralExpression['properties'],
  keys: ExpressionSelection['keys'],
  pending: ExpressionSelection[],
): void {
  for (const prop of properties) {
    if (isSpreadAssignment(prop))
      pending.push({ value: unwrapPatternDefault(prop.expression), keys: [...keys, undefined] });
    else if (isPropertyAssignment(prop))
      pending.push({
        value: unwrapPatternDefault(prop.initializer),
        keys: [...keys, patternKey(prop)],
      });
    else if (isShorthandPropertyAssignment(prop) && isIdentifier(prop.name))
      pending.push({ value: prop.name, keys: [...keys, prop.name.text] });
  }
}

/** A computed binding key keeps a known constant name and is otherwise left unread. */
function patternKey(prop: PropertyAssignment): string | undefined {
  return isComputedPropertyName(prop.name)
    ? constantKey(prop.name.expression)
    : memberName(prop.name);
}

function unwrapPatternDefault(node: Expression): Expression {
  const value = unwrapped(node);
  return isBinaryExpression(value) && value.operatorToken.kind === SyntaxKind.EqualsToken
    ? value.left
    : value;
}

const WRITE_SITES = new WeakMap<SourceFile, readonly Node[]>();

/** Value selections written onto any object sharing an origin with `holder` at `keys[0]`. */
export function memberWriteSelections(
  holder: Expression,
  keys: readonly (string | undefined)[],
): readonly ExpressionSelection[] {
  if (keys.length === 0) return [];
  const origins = originsOf(holder);
  if (origins.size === 0) return [];
  const [head, ...tail] = keys;
  const query: MemberQuery = { origins, head, tail, keys };
  const results: ExpressionSelection[] = [];
  const sites = writeSitesOf(holder.getSourceFile());
  for (const node of sites) {
    collectNodeMemberWrites(node, query, results);
  }
  return results;
}

function writeSitesOf(file: SourceFile): readonly Node[] {
  const cached = WRITE_SITES.get(file);
  if (cached !== undefined) return cached;
  const sites: Node[] = [];
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    if (isWriteSite(node)) sites.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  WRITE_SITES.set(file, sites);
  return sites;
}

function isWriteSite(node: Node): boolean {
  if (isCallExpression(node)) return true;
  if (isBinaryExpression(node)) return isAssignmentKind(node.operatorToken.kind);
  return isForOfStatement(node) && isExpression(node.initializer);
}

function collectNodeMemberWrites(
  node: Node,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  if (isBinaryExpression(node) && isAssignmentKind(node.operatorToken.kind)) {
    collectBinaryMemberWrites(node, query, results);
    return;
  }
  if (isForOfStatement(node)) {
    collectLoopMemberWrites(node, query, results);
    return;
  }
  if (isCallExpression(node)) collectCallMemberWrites(node, query, results);
}

/** A for-of loop assigns a value from its iterable. A for-in key carries no source object. */
function collectLoopMemberWrites(
  node: ForOfStatement,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  if (!isExpression(node.initializer)) return;
  for (const { value, keys } of patternLeaves(node.initializer)) {
    if (matchesMemberTarget(value, query))
      results.push({ value: node.expression, keys: [undefined, ...keys, ...query.tail] });
  }
}

function isAssignmentKind(kind: SyntaxKind): boolean {
  return kind >= SyntaxKind.FirstAssignment && kind <= SyntaxKind.LastAssignment;
}

function collectBinaryMemberWrites(
  node: BinaryExpression,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  const left = unwrapped(node.left);
  if (matchesMemberTarget(left, query)) {
    const value = node.operatorToken.kind === SyntaxKind.EqualsToken ? node.right : node;
    results.push({ value, keys: query.tail });
    return;
  }
  if (node.operatorToken.kind !== SyntaxKind.EqualsToken) return;
  if (!isArrayLiteralExpression(left) && !isObjectLiteralExpression(left)) return;
  for (const { value, keys } of patternLeaves(left)) {
    if (matchesMemberTarget(value, query))
      results.push({ value: node.right, keys: [...keys, ...query.tail] });
  }
}

function matchesMemberTarget(target: Expression, query: MemberQuery): boolean {
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return false;
  if (!matchesKey(query.head, frameMemberName(target))) return false;
  return sharesOrigin(target.expression, query.origins);
}

function matchesKey(expected: string | undefined, written: string | undefined): boolean {
  return expected === undefined || written === undefined || expected === written;
}

function collectCallMemberWrites(
  call: CallExpression,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  const callee = unwrapped(call.expression);
  const path = nativeCallableSource(callee).path?.join('.');
  if (path === 'Reflect.set') {
    collectReflectSetWrite(call, query, results);
    return;
  }
  if (path === 'Object.defineProperty' || path === 'Reflect.defineProperty') {
    collectDefinePropertyWrite(call, query, results);
    return;
  }
  if (path === 'Object.defineProperties') {
    collectDefinePropertiesWrite(call, query, results);
    return;
  }
  if (collectObjectAssignWrites(call, path, query, results)) return;
  collectArrayMutatorWrites(call, callee, query, results);
}

function collectReflectSetWrite(
  call: CallExpression,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  const prefix = argumentPrefixOf(call, ARGUMENTS.reflectSet);
  const [target, prop, value, receiver] = prefix.values;
  if (!matchesKey(query.head, staticKeyArgument(prop))) return;
  const receivers =
    receiver === undefined ? [target, ...framedPossibleArguments(prefix)] : [receiver];
  if (
    receivers.some((each) => each !== undefined && sharesOrigin(each, query.origins)) ||
    (prefix.unknown && unreadSpreadsOf(call).some((each) => containsOrigin(each, query.origins)))
  )
    results.push(...argumentSelections(call, prefix, value, query.tail));
}

function collectDefinePropertyWrite(
  call: CallExpression,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  const prefix = argumentPrefixOf(call, ARGUMENTS.defineProperty);
  const [target, prop, descriptor] = prefix.values;
  if (target === undefined || isSpreadElement(target)) return;
  if (!sharesOrigin(target, query.origins)) return;
  if (!matchesKey(query.head, staticKeyArgument(prop))) return;
  results.push(...argumentSelections(call, prefix, descriptor, ['value', ...query.tail]));
}

function collectDefinePropertiesWrite(
  call: CallExpression,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  const prefix = argumentPrefixOf(call, 2);
  const [target, descriptors] = prefix.values;
  if (target === undefined || isSpreadElement(target)) return;
  if (!sharesOrigin(target, query.origins)) return;
  results.push(
    ...argumentSelections(call, prefix, descriptors, [query.head, 'value', ...query.tail]),
  );
}

function staticKeyArgument(arg: Expression | undefined): string | undefined {
  if (arg === undefined || isSpreadElement(arg)) return undefined;
  return constantKey(unwrapped(arg));
}

function collectObjectAssignWrites(
  call: CallExpression,
  path: string | undefined,
  query: MemberQuery,
  results: ExpressionSelection[],
): boolean {
  if (path !== 'Object.assign') return false;
  const prefix = argumentPrefixOf(call, Infinity);
  const [target, ...sources] = prefix.values;
  if (target === undefined || isSpreadElement(target) || !sharesOrigin(target, query.origins))
    return false;
  for (const source of sources) results.push({ value: source, keys: query.keys });
  results.push(...uncertainArguments(call, prefix, query.keys));
  return true;
}

type ArgumentPrefix = ReturnType<typeof framedArgumentPrefix>;
const ARGUMENT_PREFIXES = new WeakMap<CallExpression, ArgumentPrefix>();
const UNREAD_SPREADS = new WeakMap<CallExpression, readonly Expression[]>();

/** Each write site uses one argument limit and reuses its prefix across member queries. */
function argumentPrefixOf(call: CallExpression, limit: number): ArgumentPrefix {
  const cached = ARGUMENT_PREFIXES.get(call);
  if (cached !== undefined) return cached;
  const prefix = framedArgumentPrefix(call, call.arguments, limit);
  ARGUMENT_PREFIXES.set(call, prefix);
  return prefix;
}

function argumentSelections(
  call: CallExpression,
  prefix: ArgumentPrefix,
  value: Expression | undefined,
  keys: ExpressionSelection['keys'],
): readonly ExpressionSelection[] {
  return value === undefined ? uncertainArguments(call, prefix, keys) : [{ value, keys }];
}

/** An unread spread and the values after it may occupy any position past the known prefix. */
function uncertainArguments(
  call: CallExpression,
  prefix: ArgumentPrefix,
  keys: ExpressionSelection['keys'],
): readonly ExpressionSelection[] {
  if (!prefix.unknown) return [];
  return [
    ...unreadSpreadsOf(call).map((value) => ({ value, keys: [undefined, ...keys] })),
    ...framedPossibleArguments(prefix).map((value) => ({ value, keys })),
  ];
}

function unreadSpreadsOf(call: CallExpression): readonly Expression[] {
  const cached = UNREAD_SPREADS.get(call);
  if (cached !== undefined) return cached;
  const spreads: Expression[] = [];
  for (const argument of call.arguments) {
    if (isSpreadElement(argument) && framedArgumentPrefix(call, [argument], Infinity).unknown)
      spreads.push(argument.expression);
  }
  UNREAD_SPREADS.set(call, spreads);
  return spreads;
}

function collectArrayMutatorWrites(
  call: CallExpression,
  callee: Expression,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  if (!possibleKey(query.head, undefined)) return;
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return;
  const method = frameMemberName(callee);
  if (method === undefined) return;
  const items = insertedArrayArguments(call, method, query.tail);
  if (
    items.length === 0 ||
    !sharesArrayOrigin(callee.expression, query.origins) ||
    arrayMethodMayBeOverridden(call, method)
  )
    return;
  const index = query.head === undefined ? undefined : Number(query.head);
  if (method === 'fill' && !fillMayWriteIndex(call.arguments, index)) return;
  for (const item of items) results.push(item);
}

/** An array allocation may be shared through a local binding or a helper parameter. */
function sharesArrayOrigin(receiver: Expression, target: ReadonlySet<Node>): boolean {
  for (const origin of originsOf(receiver)) {
    if (target.has(origin) && isArrayOrigin(origin)) return true;
  }
  return false;
}

function isArrayOrigin(origin: Node): boolean {
  if (isArrayLiteralExpression(origin)) return true;
  if (!isCallExpression(origin) && !isNewExpression(origin)) return false;
  return nativeCallableSource(unwrapped(origin.expression)).path?.join('.') === 'Array';
}

function insertedArrayArguments(
  call: CallExpression,
  method: string,
  keys: ExpressionSelection['keys'],
): readonly ExpressionSelection[] {
  if (method === 'splice') {
    const prefix = argumentPrefixOf(call, Infinity);
    return [
      ...prefix.values.slice(SPLICE_ITEM_START).map((value) => ({ value, keys })),
      ...uncertainArguments(call, prefix, keys),
    ];
  }
  let given: readonly Expression[] = call.arguments;
  if (method === 'fill') given = given.slice(0, 1);
  else if (method !== 'push' && method !== 'unshift') return [];
  return given.map((value) => {
    return isSpreadElement(value)
      ? { value: value.expression, keys: [undefined, ...keys] }
      : { value, keys };
  });
}
