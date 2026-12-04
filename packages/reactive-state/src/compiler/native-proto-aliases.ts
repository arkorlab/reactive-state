import {
  type CallExpression,
  type ElementAccessExpression,
  type Expression,
  type Identifier,
  type NewExpression,
  type Node,
  type PropertyAccessExpression,
  type SourceFile,
  isArrayLiteralExpression,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isConditionalExpression,
  isElementAccessExpression,
  isIdentifier,
  isNewExpression,
  isObjectLiteralExpression,
  isParameterDeclaration,
  isPropertyAccessExpression,
  isSpreadElement,
  isTypeNode,
  SyntaxKind,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { type FrameDeclaration, frameDeclarationOf, frameMemberName } from './framed-bindings.ts';
import { framedLogicalValues } from './framed-native-logical-values.ts';
import { framedAssignedSources } from './framed-writes.ts';
import { nativeCallableSource } from './native-out-writes.ts';
import {
  type ExpressionSelection,
  bindingProjectionOf,
  forOfSelection,
  MAX_NODE_VISITS,
  MAX_SELECTION_KEYS,
  restAssignedSelections,
  selectArrayMembers,
  selectObjectMembers,
} from './native-proto-selections.ts';
import { elementAccessesOf, suppliedArguments } from './native-proto-supplied.ts';

/**
 * Lexical declaration, allocation-site, and computed-access sets reachable through aliases,
 * destructuring, and object or array container selections, plus side-effect-free call checks.
 */

/**
 * Native functions that neither invoke callbacks, getters, setters, `toJSON`, `ToPrimitive`, nor
 * iterate arguments when called with positional arguments up to their trap-free arity.
 */
const SIDE_EFFECT_FREE_UNARY_NATIVES = new Set([
  'Array.isArray',
  'Boolean',
  'Number.isFinite',
  'Number.isInteger',
  'Number.isNaN',
  'Number.isSafeInteger',
  'Object',
  'Object.create',
  'Object.getOwnPropertyDescriptors',
  'Object.getOwnPropertyNames',
  'Object.getOwnPropertySymbols',
  'Object.getPrototypeOf',
  'Object.isExtensible',
  'Object.isFrozen',
  'Object.isSealed',
  'Object.keys',
  'Reflect.getPrototypeOf',
  'Reflect.isExtensible',
  'Reflect.ownKeys',
]);

const OWN_DESCRIPTOR_NATIVES = new Set([
  'Object.getOwnPropertyDescriptor',
  'Object.hasOwn',
  'Object.prototype.hasOwnProperty.call',
  'Reflect.getOwnPropertyDescriptor',
]);

const TARGET_RETURNING_OBJECT_CALLS = new Set([
  'Object',
  'Object.assign',
  'Object.defineProperties',
  'Object.defineProperty',
  'Object.freeze',
  'Object.preventExtensions',
  'Object.seal',
  'Object.setPrototypeOf',
]);

interface AliasSelection {
  readonly value: Expression;
  readonly keys: readonly (string | undefined)[];
  readonly widened?: boolean;
}

interface AliasWalk {
  readonly includeContained: boolean;
  readonly resolvingMembers: Set<Node>;
  readonly seen: Map<Node, Set<string>>;
  readonly pending: AliasSelection[];
  readonly origins: Set<Node>;
  readonly accesses: Set<ElementAccessExpression>;
  truncated: boolean;
  /** A parameter's callers are not all shown: any computed access may reach it. */
  opaqueSources: boolean;
}

interface AliasResult {
  readonly origins: ReadonlySet<Node>;
  readonly accesses: readonly ElementAccessExpression[];
  readonly truncated: boolean;
}

interface IndexedAssignment {
  readonly target: ElementAccessExpression | PropertyAccessExpression;
  readonly writtenKey: string | undefined;
  readonly rhs: Expression;
  readonly rootDecl: FrameDeclaration | undefined;
}

const ALIAS_CACHE = new WeakMap<Expression, AliasResult>();
const CONTAINED_CACHE = new WeakMap<Expression, ReadonlySet<Node>>();
const FILE_ASSIGNMENTS = new WeakMap<SourceFile, readonly IndexedAssignment[]>();

/** Frame declarations and allocation expressions reachable backward from `node`. */
export function originsOf(node: Expression): ReadonlySet<Node> {
  return runAliasWalk(node, false, new Set()).origins;
}

/** Computed element accesses (`X[k]`) reachable backward as whole-value aliases of `node`. */
export function computedAccessesOf(node: Expression): readonly ElementAccessExpression[] {
  return runAliasWalk(node, false, new Set()).accesses;
}

/** Whether `node` may evaluate to the same object as any origin in `targetOrigins`. */
export function sharesOrigin(node: Expression, targetOrigins: ReadonlySet<Node>): boolean {
  return sharesAnyOrigin(originsOf(node), targetOrigins);
}

function sharesAnyOrigin(origins: ReadonlySet<Node>, targetOrigins: ReadonlySet<Node>): boolean {
  for (const each of origins) {
    if (targetOrigins.has(each)) return true;
  }
  return false;
}

/** Whether `node` or a container it holds may carry any origin in `targetOrigins`. */
export function containsOrigin(node: Expression, targetOrigins: ReadonlySet<Node>): boolean {
  return sharesAnyOrigin(runAliasWalk(node, true, new Set()).origins, targetOrigins);
}

/** Whether any origin in `origins` is a `Proxy` construction or `Proxy.revocable` call. */
export function hasProxyOrigin(origins: ReadonlySet<Node>): boolean {
  for (const each of origins) {
    if (!isNewExpression(each) && !isCallExpression(each)) continue;
    const path = nativeCallableSource(unwrapped(each.expression)).path?.join('.');
    if (path === 'Proxy' || path === 'Proxy.revocable') return true;
  }
  return false;
}

function cachedAliasResult(root: Expression, includeContained: boolean): AliasResult | undefined {
  if (!includeContained) return ALIAS_CACHE.get(root);
  const contained = CONTAINED_CACHE.get(root);
  return contained === undefined
    ? undefined
    : { origins: contained, accesses: [], truncated: false };
}

function runAliasWalk(
  root: Expression,
  includeContained: boolean,
  resolvingMembers: Set<Node>,
): AliasResult {
  const cached = cachedAliasResult(root, includeContained);
  if (cached !== undefined) return cached;
  const walk: AliasWalk = {
    includeContained,
    resolvingMembers,
    seen: new Map(),
    pending: [{ value: root, keys: [] }],
    origins: new Set(),
    accesses: new Set(),
    truncated: false,
    opaqueSources: false,
  };
  for (let current = walk.pending.pop(); current !== undefined; current = walk.pending.pop()) {
    stepAliasSelection(current, walk);
  }
  if (walk.opaqueSources) {
    for (const access of elementAccessesOf(root.getSourceFile())) walk.accesses.add(access);
  }
  const result: AliasResult = {
    origins: walk.origins,
    accesses: [...walk.accesses],
    truncated: walk.truncated,
  };
  if (!walk.truncated) {
    if (includeContained) CONTAINED_CACHE.set(root, result.origins);
    else ALIAS_CACHE.set(root, result);
  }
  return result;
}

function widenAlias(value: Expression): AliasSelection {
  return { value, keys: [undefined], widened: true };
}

function pushAliasSelections(
  entries: readonly ExpressionSelection[],
  widened: boolean,
  walk: AliasWalk,
): void {
  for (const entry of entries) {
    walk.pending.push(widened ? widenAlias(entry.value) : entry);
  }
}

function stepAliasSelection(initial: AliasSelection, walk: AliasWalk): void {
  let current =
    initial.widened !== true && initial.keys.length > MAX_SELECTION_KEYS
      ? widenAlias(initial.value)
      : initial;
  let value = unwrapped(current.value);
  while (isAwaitExpression(value)) value = unwrapped(value.expression);
  const status = rememberAliasVisit(walk.seen, value, current);
  if (status === 'seen') return;
  if (status === 'widen') {
    current = widenAlias(value);
    if (rememberAliasVisit(walk.seen, value, current) !== 'visit') return;
  }
  const widened = current.widened === true;
  if (isIdentifier(value)) {
    stepIdentifierAlias(value, current.keys, widened, walk);
    return;
  }
  if (isPropertyAccessExpression(value) || isElementAccessExpression(value)) {
    if ((widened || current.keys.length === 0) && isElementAccessExpression(value))
      walk.accesses.add(value);
    const key = frameMemberName(value);
    const nextKeys = widened ? [undefined] : [key, ...current.keys];
    walk.pending.push({ value: value.expression, keys: nextKeys, widened });
    const assigned = assignedMemberSelections(value, key, current.keys, walk);
    pushAliasSelections(assigned, widened, walk);
    return;
  }
  stepCompositeAlias(value, current.keys, widened, walk);
}

function stepCompositeAlias(
  value: Expression,
  keys: readonly (string | undefined)[],
  widened: boolean,
  walk: AliasWalk,
): void {
  if (isObjectLiteralExpression(value)) {
    if (widened || keys.length === 0) walk.origins.add(value);
    const memberKeys = widened || (walk.includeContained && keys.length === 0) ? [undefined] : keys;
    pushAliasSelections(selectObjectMembers(value, memberKeys), widened, walk);
    return;
  }
  if (isArrayLiteralExpression(value)) {
    if (widened || keys.length === 0) walk.origins.add(value);
    const arrayEntries = selectArrayMembers(value, keys, widened || walk.includeContained);
    pushAliasSelections(arrayEntries, widened, walk);
    return;
  }
  if (isConditionalExpression(value)) {
    walk.pending.push(
      { value: value.whenTrue, keys, widened },
      { value: value.whenFalse, keys, widened },
    );
    return;
  }
  const logical = framedLogicalValues(value);
  if (logical !== undefined) {
    for (const branch of logical) walk.pending.push({ value: branch, keys, widened });
    return;
  }
  if (isCallExpression(value) || isNewExpression(value)) stepCallOrigin(value, keys, widened, walk);
}

function stepCallOrigin(
  value: CallExpression | NewExpression,
  keys: readonly (string | undefined)[],
  widened: boolean,
  walk: AliasWalk,
): void {
  if (widened || keys.length === 0) walk.origins.add(value);
  const callee = unwrapped(value.expression);
  const path = nativeCallableSource(callee).path?.join('.');
  if (path !== undefined && TARGET_RETURNING_OBJECT_CALLS.has(path)) {
    const [first] = value.arguments ?? [];
    if (first !== undefined && !isSpreadElement(first))
      walk.pending.push({ value: first, keys, widened });
  }
  if (!widened && !walk.includeContained) return;
  if (isPropertyAccessExpression(callee) || isElementAccessExpression(callee))
    walk.pending.push({ value: callee.expression, keys: [] });
  const callArgs = value.arguments ?? [];
  for (const each of callArgs) {
    const item = isSpreadElement(each) ? each.expression : each;
    walk.pending.push({ value: item, keys: [] });
  }
}

function rememberAliasVisit(
  seen: Map<Node, Set<string>>,
  value: Expression,
  selection: AliasSelection,
): 'visit' | 'seen' | 'widen' {
  const serialized = selection.widened === true ? '*' : JSON.stringify(selection.keys);
  const visited = seen.get(value) ?? new Set<string>();
  if (visited.has(serialized)) return 'seen';
  if (selection.widened !== true && visited.size >= MAX_NODE_VISITS) return 'widen';
  visited.add(serialized);
  seen.set(value, visited);
  return 'visit';
}

function stepIdentifierAlias(
  name: Identifier,
  keys: readonly (string | undefined)[],
  widened: boolean,
  walk: AliasWalk,
): void {
  const declared = frameDeclarationOf(name);
  if (declared === undefined) return;
  if (widened || keys.length === 0) {
    if (declared.name !== undefined && isIdentifier(declared.name)) walk.origins.add(declared);
    if (widened || walk.includeContained)
      walk.pending.push(...containedMemberWrites(name, declared));
  }
  for (const assigned of framedAssignedSources(name)) {
    const nextKeys = widened ? [undefined] : [...assigned.keys, ...keys];
    walk.pending.push({ value: assigned.value, keys: nextKeys, widened });
  }
  pushAliasSelections(restAssignedSelections(name, declared, keys), widened, walk);
  stepProjectedBindingAlias(name, keys, widened, walk);
}

function stepProjectedBindingAlias(
  name: Identifier,
  keys: readonly (string | undefined)[],
  widened: boolean,
  walk: AliasWalk,
): void {
  const projected = bindingProjectionOf(name, keys);
  if (projected === undefined) return;
  pushAliasSelections(projected.defaults, widened, walk);
  if (projected.omitted) return;
  const { binding } = projected;
  const boundKeys = widened ? [undefined] : projected.keys;
  if (binding.initializer !== undefined)
    walk.pending.push({ value: binding.initializer, keys: boundKeys, widened });
  const iterated = forOfSelection(binding, projected.keys);
  if (iterated !== undefined) pushAliasSelections([iterated], widened, walk);
  if (!isParameterDeclaration(binding)) return;
  const supplied = suppliedArguments(binding);
  if (supplied === undefined) return;
  for (const value of supplied.values) walk.pending.push({ value, keys: boundKeys, widened });
  if (supplied.opaque) walk.opaqueSources = true;
}

function assignedMemberSelections(
  access: ElementAccessExpression | PropertyAccessExpression,
  key: string | undefined,
  tail: readonly (string | undefined)[],
  walk: AliasWalk,
): readonly ExpressionSelection[] {
  if (walk.resolvingMembers.has(access)) {
    walk.truncated = true;
    return [];
  }
  const allAssignments = indexedAssignmentsOf(access.getSourceFile());
  const candidates = allAssignments.filter((each) => matchesWrittenKey(key, each.writtenKey));
  if (candidates.length === 0) return [];
  const nextResolving = new Set([...walk.resolvingMembers, access]);
  const receiverResult = runAliasWalk(access.expression, false, nextResolving);
  if (receiverResult.truncated) walk.truncated = true;
  if (receiverResult.origins.size === 0) return [];
  const results: ExpressionSelection[] = [];
  for (const entry of candidates) {
    const targetResult = runAliasWalk(entry.target.expression, false, nextResolving);
    if (targetResult.truncated) walk.truncated = true;
    if (sharesAnyOrigin(targetResult.origins, receiverResult.origins))
      results.push({ value: entry.rhs, keys: tail });
  }
  return results;
}

function matchesWrittenKey(expected: string | undefined, written: string | undefined): boolean {
  return expected === undefined || written === undefined || expected === written;
}

function indexedAssignmentsOf(file: SourceFile): readonly IndexedAssignment[] {
  const cached = FILE_ASSIGNMENTS.get(file);
  if (cached !== undefined) return cached;
  const indexed: IndexedAssignment[] = [];
  const pending: Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node)) continue;
    const entry = toIndexedAssignment(node);
    if (entry !== undefined) indexed.push(entry);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  FILE_ASSIGNMENTS.set(file, indexed);
  return indexed;
}

function toIndexedAssignment(node: Node): IndexedAssignment | undefined {
  if (!isBinaryExpression(node) || node.operatorToken.kind !== SyntaxKind.EqualsToken)
    return undefined;
  const target = unwrapped(node.left);
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return undefined;
  const root = memberChainRoot(target);
  return {
    target,
    writtenKey: frameMemberName(target),
    rhs: node.right,
    rootDecl: root === undefined ? undefined : frameDeclarationOf(root),
  };
}

function containedMemberWrites(
  holder: Identifier,
  holderDecl: FrameDeclaration,
): readonly ExpressionSelection[] {
  return indexedAssignmentsOf(holder.getSourceFile())
    .filter(
      (each) => each.rootDecl === holderDecl && memberChainRoot(each.target)?.text === holder.text,
    )
    .map((each) => ({ value: each.rhs, keys: [] }));
}

function memberChainRoot(target: Expression): Identifier | undefined {
  if (!isPropertyAccessExpression(target) && !isElementAccessExpression(target)) return undefined;
  let current = unwrapped(target.expression);
  while (isPropertyAccessExpression(current) || isElementAccessExpression(current))
    current = unwrapped(current.expression);
  return isIdentifier(current) ? current : undefined;
}

/** Whether `node` hands `bagOrigins` (or a container holding it) to an effectful or unknown call. */
export function handsBagToUnknown(
  node: CallExpression | NewExpression,
  bagOrigins: ReadonlySet<Node>,
): boolean {
  const callee = unwrapped(node.expression);
  if (isCallExpression(node) && isSideEffectFreeNativeCall(node, callee, bagOrigins)) return false;
  if (
    isCallExpression(node) &&
    (isPropertyAccessExpression(callee) || isElementAccessExpression(callee)) &&
    containsOrigin(callee.expression, bagOrigins)
  )
    return true;
  return (node.arguments ?? []).some((each) => {
    const value = isSpreadElement(each) ? each.expression : each;
    return containsOrigin(value, bagOrigins);
  });
}

function isSideEffectFreeNativeCall(
  call: CallExpression,
  callee: Expression,
  bagOrigins: ReadonlySet<Node>,
): boolean {
  const args = call.arguments;
  if (args.some((each) => isSpreadElement(each))) return false;
  const path = nativeCallableSource(callee).path?.join('.');
  if (isBorrowedHasOwnCall(callee) || (path !== undefined && OWN_DESCRIPTOR_NATIVES.has(path))) {
    const propertyArg = args[1];
    return propertyArg === undefined || !containsOrigin(propertyArg, bagOrigins);
  }
  if (path === 'Object.is') return args.length <= 2;
  return path !== undefined && SIDE_EFFECT_FREE_UNARY_NATIVES.has(path) && args.length <= 1;
}

function isBorrowedHasOwnCall(callee: Expression): boolean {
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return false;
  return (
    frameMemberName(callee) === 'call' &&
    nativeCallableSource(unwrapped(callee.expression)).path?.join('.') ===
      'Object.prototype.hasOwnProperty'
  );
}
