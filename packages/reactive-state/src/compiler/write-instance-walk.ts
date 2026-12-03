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
import type { InstanceHelper } from './write-instance-helper-inputs.ts';

interface Visit {
  readonly node: Node;
  readonly after: boolean;
  readonly helper?: InstanceHelper;
}

type VisitNode = (node: Node, helper?: InstanceHelper) => readonly InstanceHelper[] | undefined;

/** Calls and writes run after their operands, including any synchronous arrow body on the way. */
export function ownNodes(root: Node, visit: VisitNode): void {
  const pending: Visit[] = [{ node: root, after: false }];
  const children: Node[] = [];
  const unusedDefaults = new Set<Node>();
  for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
    const { node } = step;
    if (unusedDefaults.has(node)) continue;
    if (step.after) {
      completeVisit(step, visit, pending);
      continue;
    }
    if (isForOfStatement(node)) {
      visitIteration(node, step, pending);
      continue;
    }
    for (const fallback of unusedAssignmentDefaults(node, framedQuietData))
      unusedDefaults.add(fallback);
    if (isBinaryExpression(node) || isCallExpression(node) || isDeleteExpression(node))
      pending.push({ ...step, after: true });
    ownChildren(node, children);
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
function completeVisit({ node, helper }: Visit, visit: VisitNode, pending: Visit[]): void {
  const helpers = visit(node, helper)?.toReversed();
  if (helpers === undefined) return;
  for (const next of helpers) {
    const roots = [...next.defaults, ...next.roots].toReversed();
    for (const root of roots) pending.push({ node: root, after: false, helper: next });
  }
}

/** On the enclosing receiver, only a nested class's definition expressions execute here. */
function ownChildren(node: Node, children: Node[]): void {
  if (isClassDeclaration(node) || isClassExpression(node)) {
    for (const expression of definedExpressions(node)) children.push(expression);
    return;
  }
  if (ownsThis(node) || isArrowFunction(node)) return;
  const excluded = unselectedBranch(node);
  node.forEachChild((child) => {
    if (child !== excluded) children.push(child);
  });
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
