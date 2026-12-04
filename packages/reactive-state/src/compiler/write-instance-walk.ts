import {
  type ArrowFunction,
  type CallExpression,
  type ForOfStatement,
  isArrayLiteralExpression,
  isArrowFunction,
  isBinaryExpression,
  isCallExpression,
  isClassDeclaration,
  isClassExpression,
  isDeleteExpression,
  isForOfStatement,
  isIdentifier,
  type Node,
} from 'typescript/ast';

import { eagerBody } from './answers.ts';
import { accessorLiteralArgument } from './array-accessor-defaults.ts';
import { unwrapped } from './bounded.ts';
import { ownsThis } from './class-member-entries.ts';
import { unselectedBranch } from './framed-branches.ts';
import { framedQuietData } from './framed-native-evaluation.ts';
import { unusedAssignmentDefaults } from './framed-pattern-members.ts';
import { definedExpressions } from './held-class-methods.ts';
import { metadataArguments } from './input-bindings.ts';
import { metadataDefaults } from './input-defaults.ts';
import { writtenInputs } from './write-constructor-inputs.ts';
import { isIterationSite } from './write-generator-iteration.ts';
import type { InstanceHelper } from './write-instance-helper-inputs.ts';

interface Visit {
  readonly node: Node;
  readonly after: boolean;
  readonly helper?: InstanceHelper;
}

type VisitNode = (node: Node, helper?: InstanceHelper) => readonly InstanceHelper[] | undefined;

/** Follow the present defaults and body roots in invocation order. */
export function ownHelperRoots(
  helpers: readonly InstanceHelper[],
  visit: VisitNode,
  frameArrows: boolean,
): void {
  for (const helper of helpers)
    for (const root of executionRoots(helper)) ownNodes(root, visit, helper, frameArrows);
}

/** Parameter defaults already ran when a generator iterator was acquired. */
function executionRoots(helper: InstanceHelper): readonly Node[] {
  return helper.resume === undefined ? [...helper.defaults, ...helper.roots] : helper.roots;
}

/** Calls and writes run after their operands, including any synchronous arrow body on the way. */
export function ownNodes(
  root: Node,
  visit: VisitNode,
  initial?: InstanceHelper,
  frameArrows = false,
): void {
  const pending: Visit[] = [];
  const walk = { reuse: initial !== undefined, frameArrows };
  queueRoot(root, initial, pending, walk);
  const children: Node[] = [];
  const unusedDefaults = new Set<Node>();
  for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
    const { node } = step;
    if (unusedDefaults.has(node)) continue;
    if (step.after) {
      completeVisit(step, visit, pending, walk);
      continue;
    }
    if (isForOfStatement(node)) {
      visitIteration(node, step, pending);
      continue;
    }
    for (const fallback of unusedAssignmentDefaults(node, framedQuietData))
      unusedDefaults.add(fallback);
    if (isBinaryExpression(node) || isIterationSite(node) || isDeleteExpression(node))
      pending.push({ ...step, after: true });
    ownChildren(node, children, frameArrows);
    for (let child = children.pop(); child !== undefined; child = children.pop())
      pending.push({ ...step, node: child });
  }
}

/** Evaluate the iterable first, then any assignment and body of an iteration. */
function visitIteration(node: ForOfStatement, step: Visit, pending: Visit[]): void {
  const iterable = unwrapped(node.expression);
  if (!isArrayLiteralExpression(iterable) || iterable.elements.length > 0) {
    pending.push(
      { ...step, node: node.statement },
      { ...step, after: true },
      { ...step, node: node.initializer },
    );
  }
  pending.push({ ...step, node: node.expression });
}

/** Run the selected receiver helpers after evaluating the operation’s operands. */
function completeVisit(
  { node, helper }: Visit,
  visit: VisitNode,
  pending: Visit[],
  walk: { readonly reuse: boolean; readonly frameArrows: boolean },
): void {
  const helpers = visit(node, helper)?.toReversed();
  if (helpers === undefined) return;
  for (const next of helpers) {
    const roots = executionRoots(next).toReversed();
    for (const root of roots) queueRoot(root, next, pending, walk);
  }
}

/** Post-construction calls reuse their method's local operation order across receivers and arguments. */
const ROOT_OPERATIONS = new WeakMap<Node, readonly Node[]>();
const FRAMED_OPERATIONS = new WeakMap<Node, readonly Node[]>();

function queueRoot(
  node: Node,
  helper: InstanceHelper | undefined,
  pending: Visit[],
  walk: { readonly reuse: boolean; readonly frameArrows: boolean },
): void {
  const scope = helper === undefined ? {} : { helper };
  if (!walk.reuse) {
    pending.push({ node, after: false, ...scope });
    return;
  }
  for (const operation of ownOperations(node, walk.frameArrows))
    pending.push({ node: operation, after: true, ...scope });
}

function ownOperations(root: Node, frameArrows: boolean): readonly Node[] {
  const cache = frameArrows ? FRAMED_OPERATIONS : ROOT_OPERATIONS;
  const known = cache.get(root);
  if (known !== undefined) return known;
  const operations: Node[] = [];
  ownNodes(
    root,
    (node): undefined => {
      operations.push(node);
    },
    undefined,
    frameArrows,
  );
  operations.reverse();
  cache.set(root, operations);
  return operations;
}

/** On the enclosing receiver, only a nested class's definition expressions execute here. */
function ownChildren(node: Node, children: Node[], frameArrows: boolean): void {
  if (isClassDeclaration(node) || isClassExpression(node)) {
    for (const expression of definedExpressions(node)) children.push(expression);
    return;
  }
  if (ownsThis(node) || isArrowFunction(node)) return;
  const excluded = unselectedBranch(node);
  node.forEachChild((child) => {
    if (child !== excluded) children.push(child);
  });
  if (frameArrows) return;
  const invoked = eagerBody(node);
  if (invoked !== undefined && isArrowFunction(invoked.parent) && isCallExpression(node)) {
    arrowDefaults(node, invoked.parent, children);
    children.push(invoked);
  }
}

/** A directly called arrow evaluates possible parameter and pattern defaults before its body. */
function arrowDefaults(call: CallExpression, arrow: ArrowFunction, children: Node[]): void {
  if (
    arrow.parameters.every(
      (parameter) => parameter.initializer === undefined && isIdentifier(parameter.name),
    )
  )
    return;
  const { given, unknownFrom } = writtenInputs(call);
  const bindings = metadataArguments(arrow, given, new Map());
  const values = metadataDefaults(arrow, bindings, {
    unknownFrom,
    provesMembers: accessorLiteralArgument,
  });
  children.push(...values);
}
