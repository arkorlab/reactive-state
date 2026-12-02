import {
  type CallExpression,
  type ClassDeclaration,
  type ClassExpression,
  type Expression,
  type ElementAccessExpression,
  type PropertyAccessExpression,
  isArrowFunction,
  isBlock,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isConstructorDeclaration,
  isElementAccessExpression,
  isGetAccessorDeclaration,
  isPropertyAccessExpression,
  isIfStatement,
  isNewExpression,
  isObjectLiteralExpression,
  isReturnStatement,
  isSetAccessorDeclaration,
  isSourceFile,
  isSpreadAssignment,
  isTaggedTemplateExpression,
  isThrowStatement,
  isVariableDeclaration,
  type NewExpression,
  type Node,
  type SourceFile,
  type SpreadAssignment,
  type TaggedTemplateExpression,
  type VariableDeclaration,
  SyntaxKind,
} from 'typescript/ast';

import { answersLater, isAnswering } from './answers.ts';
import { accessorCallbacks } from './array-accessor-callbacks.ts';
import { accessorClassRoots } from './array-accessor-classes.ts';
import { accessorConstructions } from './array-accessor-constructions.ts';
import { accessorHelperDefaults } from './array-accessor-defaults.ts';
import { accessorEnumerationGetters } from './array-accessor-enumerations.ts';
import { accessorJsonCallbacks } from './array-accessor-json.ts';
import { boundCallOf } from './bound-calls.ts';
import { unwrapped } from './bounded.ts';
import { browserOnlyIn } from './browser-only.ts';
import { globalPathOf } from './code-globals.ts';
import { functionNodes } from './cross-functions.ts';
import { frameMemberName } from './framed-bindings.ts';
import { framedArgumentPrefix } from './framed-keys.ts';
import { definedExpressions } from './held-class-methods.ts';
import { metadataCallee, metadataInitializer } from './input-callees.ts';
import { isTypeOnly } from './scope.ts';
import { possibleBindingGetters, possibleOwnReadGetter } from './throw-getters.ts';
import { writtenOf } from './throw-shapes.ts';

/** Source-known reached helper calls add possible installs without proving async completion. */

export interface AccessorExecution {
  readonly order: readonly number[];
  readonly complete: boolean;
}

interface Reading {
  readonly owner: Node;
  readonly limit: number;
  readonly phase: number;
  readonly anchor: number | undefined;
  readonly complete: boolean;
  readonly eagerRoot?: true;
}

type ClassDefinition = ClassDeclaration | ClassExpression;
type GetterRead = PropertyAccessExpression | ElementAccessExpression;
type ExecutionAnchor =
  | CallExpression
  | TaggedTemplateExpression
  | NewExpression
  | ClassDefinition
  | GetterRead
  | SpreadAssignment
  | VariableDeclaration;

const CALLS = new WeakMap<Node, readonly ExecutionAnchor[]>();
const REACHED = new WeakMap<
  SourceFile,
  WeakMap<Node, ReadonlyMap<CallExpression, AccessorExecution>>
>();

/** Possible calls before a dispatch, with module startup ordered before the current invocation. */
export function accessorExecutions(
  source: SourceFile,
  operation: Node,
  owner: Node,
): ReadonlyMap<CallExpression, AccessorExecution> {
  const cached =
    REACHED.get(source) ?? new WeakMap<Node, ReadonlyMap<CallExpression, AccessorExecution>>();
  const prior = cached.get(operation);
  if (prior !== undefined) return prior;
  const found = new Map<CallExpression, AccessorExecution>();
  const pending: Reading[] = [
    { owner, limit: operation.pos, phase: 1, anchor: undefined, complete: true },
  ];
  if (!isSourceFile(owner))
    pending.push({ owner: source, limit: Infinity, phase: 0, anchor: undefined, complete: true });
  const seen = new Map<Node, Map<boolean | number, readonly number[]>>();
  for (let reading = pending.pop(); reading !== undefined; reading = pending.pop()) {
    const order = reading.anchor === undefined ? [reading.phase] : [reading.phase, reading.anchor];
    const states = seen.get(reading.owner) ?? new Map<boolean | number, readonly number[]>();
    const state = reading.eagerRoot === true ? reading.limit : reading.complete;
    const old = states.get(state);
    if (old !== undefined && compareAccessorOrder(old, order) >= 0) continue;
    states.set(state, order);
    seen.set(reading.owner, states);
    reachCalls(reading, source, found, pending);
  }
  cached.set(operation, found);
  REACHED.set(source, cached);
  return found;
}

/** A reached source callee contributes its body, never an uninvoked function merely read here. */
function reachCalls(
  reading: Reading,
  source: SourceFile,
  found: Map<CallExpression, AccessorExecution>,
  pending: Reading[],
): void {
  for (const call of callsOf(reading.owner)) {
    if (isClassDefinition(call)) {
      if (call.pos < reading.limit) reachEagerClass(call, reading, pending);
      continue;
    }
    if (call.end > reading.limit && !isVariableDeclaration(call)) continue;
    if (reachGetterInvocation(call, reading, pending)) continue;
    if (!isTaggedTemplateExpression(call)) reachCall(call, reading, found, pending);
    if (!isNewExpression(call)) reachHelpers(call, reading, source, pending);
  }
}

/** Ordinary calls and constructions can enter constructors. Calls can also trigger enumeration. */
function reachCall(
  call: CallExpression | NewExpression,
  reading: Reading,
  found: Map<CallExpression, AccessorExecution>,
  pending: Reading[],
): void {
  if (isCallExpression(call)) {
    recordExecution(found, call, {
      order: [reading.phase, reading.anchor ?? call.end],
      complete: reading.complete,
    });
    reachEnumerationGetters(call, reading, pending);
  }
  reachConstructions(call, reading, pending);
}

/** Reached property reads and own-property copies add their getter bodies separately from calls. */
function reachGetterInvocation(
  anchor: ExecutionAnchor,
  reading: Reading,
  pending: Reading[],
): anchor is GetterRead | SpreadAssignment | VariableDeclaration {
  if (isVariableDeclaration(anchor)) {
    reachBindingGetters(anchor, reading, pending);
    return true;
  }
  if (isSpreadAssignment(anchor)) {
    reachSpreadGetters(anchor, reading, pending);
    return true;
  }
  if (isPropertyAccessExpression(anchor) || isElementAccessExpression(anchor)) {
    reachGetter(anchor, reading, pending);
    return true;
  }
  return false;
}

/** Native own-value enumeration invokes its original getters at this actual call's position. */
function reachEnumerationGetters(call: CallExpression, reading: Reading, pending: Reading[]): void {
  for (const getter of accessorEnumerationGetters(call)) {
    if (getter.body === undefined) continue;
    pending.push({
      owner: getter,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? call.end,
      complete: false,
    });
  }
}

/** An actual getter read adds only its original body as an incomplete possibility. */
function reachGetter(call: GetterRead, reading: Reading, pending: Reading[]): void {
  const getter = possibleOwnReadGetter(call, (name) => metadataInitializer(name));
  if (getter?.body !== undefined)
    pending.push({
      owner: getter,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? call.end,
      complete: false,
    });
}

/** An evaluated object binding adds only the original getter bodies its selected keys read. */
function reachBindingGetters(
  binding: VariableDeclaration,
  reading: Reading,
  pending: Reading[],
): void {
  const getters = possibleBindingGetters(
    binding,
    (name) => metadataInitializer(name),
    reading.limit,
  );
  for (const getter of getters) {
    if (getter.body === undefined) continue;
    pending.push({
      owner: getter,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? Math.min(binding.end, reading.limit),
      complete: false,
    });
  }
}

/** An actual own-property copy adds possible literal getter bodies at that spread's position. */
function reachSpreadGetters(spread: SpreadAssignment, reading: Reading, pending: Reading[]): void {
  const source = writtenOf(spread.expression, (name) => metadataInitializer(name));
  if (!isObjectLiteralExpression(source)) return;
  for (const property of source.properties) {
    if (!isGetAccessorDeclaration(property) || property.body === undefined) continue;
    pending.push({
      owner: property,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? spread.end,
      complete: false,
    });
  }
}

/** Source-helper defaults remain possible separately from its original body completion. */
function reachHelpers(
  call: CallExpression | TaggedTemplateExpression,
  reading: Reading,
  source: SourceFile,
  pending: Reading[],
): void {
  for (const { fn, wrapped } of helperFunctions(call)) {
    if (!isAnswering(fn) || fn.body === undefined || fn.getSourceFile() !== source) continue;
    for (const root of accessorHelperDefaults(call, fn, wrapped)) {
      pending.push({
        owner: root,
        limit: Infinity,
        phase: reading.phase,
        anchor: reading.anchor ?? call.end,
        complete: false,
      });
    }
    if (!isArrowFunction(fn) && fn.asteriskToken !== undefined) continue;
    pending.push({
      owner: fn,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? call.end,
      complete: reading.complete && !wrapped && !answersLater(fn),
    });
  }
}

/** A class definition evaluates keys, heritage, static initializers and blocks, never instance bodies. */
function reachEagerClass(defined: ClassDefinition, reading: Reading, pending: Reading[]): void {
  for (const { owner, limit } of accessorClassRoots(defined, reading.limit)) {
    pending.push({
      owner,
      limit,
      phase: reading.phase,
      anchor: reading.anchor ?? defined.end,
      complete: false,
      eagerRoot: true,
    });
  }
}

/** Class definition is an evaluation anchor, separate from its deferred members. */
function isClassDefinition(node: Node): node is ClassDefinition {
  return isClassDeclaration(node) || isClassExpression(node);
}

/** Construction roots remain possible across later data replacements, regardless of source order. */
function reachConstructions(
  call: CallExpression | NewExpression,
  reading: Reading,
  pending: Reading[],
): void {
  for (const root of accessorConstructions(call)) {
    pending.push({
      owner: root,
      limit: Infinity,
      phase: reading.phase,
      anchor: reading.anchor ?? call.end,
      complete: false,
    });
  }
}

interface HelperFunction {
  readonly fn: Node;
  readonly wrapped: boolean;
}

/** Source wrapper targets add candidates beside the original callable, never replacing its body. */
function helperFunctions(
  call: CallExpression | TaggedTemplateExpression,
): readonly HelperFunction[] {
  if (isTaggedTemplateExpression(call)) {
    const direct = metadataCallee(call.tag);
    return functionNodes(call.tag).map((fn) => ({ fn, wrapped: fn !== direct }));
  }
  return [
    ...functionNodes(call.expression).map((fn) => ({ fn, wrapped: false })),
    ...wrappedSources(call).flatMap((source) =>
      functionNodes(source).map((fn) => ({ fn, wrapped: true })),
    ),
    ...accessorCallbacks(call).flatMap((source) =>
      functionNodes(source).map((fn) => ({ fn, wrapped: true })),
    ),
    ...accessorJsonCallbacks(call).flatMap((source) =>
      functionNodes(source).map((fn) => ({ fn, wrapped: true })),
    ),
  ];
}

/** Invoked native-shaped wrappers keep their source target without proving caller completion. */
function wrappedSources(call: CallExpression): readonly Expression[] {
  const bound = boundCallOf(call);
  if (bound !== undefined) return [bound.source];
  const callee = unwrapped(call.expression);
  if (globalPathOf(callee)?.join('.') === 'Reflect.apply') {
    const prefix = framedArgumentPrefix(call, call.arguments, 1);
    const source = prefix.values[0];
    return source === undefined || prefix.unknown || (prefix.alternatives?.length ?? 0) > 0
      ? []
      : [source];
  }
  if (!isPropertyAccessExpression(callee) && !isElementAccessExpression(callee)) return [];
  const method = frameMemberName(callee);
  return method === 'call' || method === 'apply' ? [callee.expression] : [];
}

/** A later possible invocation never erases an earlier path whose completion remains unknown. */
function recordExecution(
  found: Map<CallExpression, AccessorExecution>,
  call: CallExpression,
  execution: AccessorExecution,
): void {
  const prior = found.get(call);
  found.set(call, {
    order:
      prior === undefined || compareAccessorOrder(prior.order, execution.order) < 0
        ? execution.order
        : prior.order,
    complete: execution.complete && prior?.complete !== false,
  });
}

/** Lexical order is used only within one actual reaching-call phase, never as a completion proof. */
export function compareAccessorOrder(left: readonly number[], right: readonly number[]): number {
  let index = 0;
  const length = Math.min(left.length, right.length);
  while (index < length) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
    index += 1;
  }
  return left.length - right.length;
}

/** A body index excludes deferred declarations and literal-false branches, never running code. */
function callsOf(owner: Node): readonly ExecutionAnchor[] {
  const cached = CALLS.get(owner);
  if (cached !== undefined) return cached;
  const body = isAnswering(owner) ? owner.body : owner;
  const pending: Node[] = body === undefined ? [] : [body];
  const found: ExecutionAnchor[] = [];
  const skips = browserOnlyIn(owner.getSourceFile());
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (skips(node) || isTypeOnly(node)) continue;
    if (isClassDefinition(node)) {
      found.push(node);
      continue;
    }
    const children = executingChildren(node);
    if (children !== undefined) {
      pending.push(...children);
      continue;
    }
    if (
      isCallExpression(node) ||
      isTaggedTemplateExpression(node) ||
      isNewExpression(node) ||
      isPropertyAccessExpression(node) ||
      isElementAccessExpression(node) ||
      isSpreadAssignment(node) ||
      isVariableDeclaration(node)
    )
      found.push(node);
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  CALLS.set(owner, found);
  return found;
}

/** Eager member names, literal branches and the statement prefix that executes in this scope. */
function executingChildren(node: Node): readonly Node[] | undefined {
  if (deferred(node)) return definedExpressions(node);
  if (isIfStatement(node)) {
    const children: Node[] = [node.expression];
    const condition = unwrapped(node.expression).kind;
    if (condition !== SyntaxKind.FalseKeyword) children.push(node.thenStatement);
    if (condition !== SyntaxKind.TrueKeyword && node.elseStatement !== undefined)
      children.push(node.elseStatement);
    return children;
  }
  if (!isBlock(node) && !isSourceFile(node)) return undefined;
  const statements: Node[] = [];
  for (const statement of node.statements) {
    statements.push(statement);
    if (isReturnStatement(statement) || isThrowStatement(statement)) break;
  }
  return statements;
}

/** Creating a function or a class is not a call of its deferred bodies. */
function deferred(node: Node): boolean {
  return isAnswering(node) || isConstructorDeclaration(node) || isSetAccessorDeclaration(node);
}
