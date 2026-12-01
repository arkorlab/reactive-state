import {
  type BinaryExpression,
  type CallExpression,
  type ForInStatement,
  type ForOfStatement,
  type Expression,
  type Node,
  type ObjectLiteralExpression,
  type SourceFile,
  isArrayLiteralExpression,
  isBinaryExpression,
  isCallExpression,
  isElementAccessExpression,
  isExpression,
  isForInStatement,
  isForOfStatement,
  isIdentifier,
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
import { constantKey, frameMemberName } from './framed-bindings.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import { originsOf, sharesOrigin } from './native-proto-aliases.ts';
import { type ExpressionSelection, elementIndex } from './native-proto-selections.ts';
import { writtenArgumentBy } from './written.ts';

/**
 * Source-visible member and mutator writes into an object or array origin (`payload.key = k`,
 * `[payload.key] = [k]`, `Object.assign(payload, …)`, `Reflect.set(payload, …)`, `payload.push(k)`),
 * plus destructuring LHS leaf target extraction.
 */

const SPLICE_ITEM_START = 2;

interface MemberQuery {
  readonly origins: ReadonlySet<Node>;
  readonly head: string | undefined;
  readonly tail: readonly (string | undefined)[];
  readonly keys: readonly (string | undefined)[];
}

/** Leaf target expressions written by a direct or destructuring assignment LHS `target`. */
export function patternLeafTargets(target: Expression): readonly Expression[] {
  const leaves: Expression[] = [];
  const pending: Expression[] = [target];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    const value = unwrapped(current);
    if (isArrayLiteralExpression(value)) {
      pushArrayPatternItems(value.elements, pending);
      continue;
    }
    if (isObjectLiteralExpression(value)) {
      pushObjectPatternItems(value.properties, pending);
      continue;
    }
    leaves.push(value);
  }
  return leaves;
}

function pushArrayPatternItems(elements: readonly Expression[], pending: Expression[]): void {
  for (const each of elements) {
    if (isOmittedExpression(each)) continue;
    const inner = isSpreadElement(each) ? each.expression : each;
    pending.push(unwrapPatternDefault(inner));
  }
}

function pushObjectPatternItems(
  properties: ObjectLiteralExpression['properties'],
  pending: Expression[],
): void {
  for (const prop of properties) {
    if (isSpreadAssignment(prop)) pending.push(unwrapPatternDefault(prop.expression));
    else if (isPropertyAssignment(prop)) pending.push(unwrapPatternDefault(prop.initializer));
    else if (isShorthandPropertyAssignment(prop) && isIdentifier(prop.name))
      pending.push(prop.name);
  }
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
  return (isForOfStatement(node) || isForInStatement(node)) && isExpression(node.initializer);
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
  if (isForOfStatement(node) || isForInStatement(node)) {
    collectLoopMemberWrites(node, query, results);
    return;
  }
  if (isCallExpression(node)) collectCallMemberWrites(node, query, results);
}

/** A loop head's member target holds an element of the iterable, or a key of the enumerated object. */
function collectLoopMemberWrites(
  node: ForInStatement | ForOfStatement,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  if (!isExpression(node.initializer) || !hasMatchingMemberLeaf(node.initializer, query)) return;
  const keys = isForOfStatement(node) ? [undefined, ...query.tail] : [];
  results.push({ value: node.expression, keys });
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
    results.push({ value: node.right, keys: query.tail });
    return;
  }
  if (node.operatorToken.kind !== SyntaxKind.EqualsToken) return;
  if (!isArrayLiteralExpression(left) && !isObjectLiteralExpression(left)) return;
  if (hasMatchingMemberLeaf(left, query))
    results.push({ value: node.right, keys: [undefined, ...query.tail] });
}

function hasMatchingMemberLeaf(target: Expression, query: MemberQuery): boolean {
  return patternLeafTargets(target).some((leaf) => matchesMemberTarget(leaf, query));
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
  const [target, prop, value] = call.arguments;
  if (target === undefined || value === undefined || isSpreadElement(target)) return;
  if (!sharesOrigin(target, query.origins)) return;
  if (!matchesKey(query.head, staticKeyArgument(prop))) return;
  const unwrappedVal = isSpreadElement(value) ? value.expression : value;
  results.push({ value: unwrappedVal, keys: query.tail });
}

function collectDefinePropertyWrite(
  call: CallExpression,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  const [target, prop, descriptor] = call.arguments;
  if (target === undefined || descriptor === undefined || isSpreadElement(target)) return;
  if (!sharesOrigin(target, query.origins)) return;
  if (!matchesKey(query.head, staticKeyArgument(prop))) return;
  const descValue = isSpreadElement(descriptor) ? descriptor.expression : descriptor;
  results.push({ value: descValue, keys: ['value', ...query.tail] });
}

function collectDefinePropertiesWrite(
  call: CallExpression,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  const [target, descriptors] = call.arguments;
  if (target === undefined || descriptors === undefined || isSpreadElement(target)) return;
  if (!sharesOrigin(target, query.origins)) return;
  const descObj = isSpreadElement(descriptors) ? descriptors.expression : descriptors;
  results.push({ value: descObj, keys: [query.head, 'value', ...query.tail] });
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
  const hit = writtenArgumentBy(call).some(
    (each) => isExpression(each) && sharesOrigin(each, query.origins),
  );
  if (!hit) return false;
  const sources = call.arguments.slice(1);
  for (const source of sources) {
    if (isSpreadElement(source))
      results.push({ value: source.expression, keys: [undefined, ...query.keys] });
    else results.push({ value: source, keys: query.keys });
  }
  return true;
}

function collectArrayMutatorWrites(
  call: CallExpression,
  callee: Expression,
  query: MemberQuery,
  results: ExpressionSelection[],
): void {
  if (query.head !== undefined && elementIndex(query.head) === undefined) return;
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return;
  const method = frameMemberName(callee);
  if (method === undefined || !sharesOrigin(callee.expression, query.origins)) return;
  const items = insertedArrayArguments(call, method);
  for (const each of items) {
    if (isSpreadElement(each))
      results.push({ value: each.expression, keys: [undefined, ...query.tail] });
    else results.push({ value: each, keys: query.tail });
  }
}

function insertedArrayArguments(call: CallExpression, method: string): readonly Expression[] {
  if (method === 'push' || method === 'unshift') return call.arguments;
  if (method === 'fill') return call.arguments.slice(0, 1);
  if (method === 'splice') return call.arguments.slice(SPLICE_ITEM_START);
  return [];
}
