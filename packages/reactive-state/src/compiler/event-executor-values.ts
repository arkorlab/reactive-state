import {
  type Expression,
  type Identifier,
  isCallExpression,
  isIdentifier,
  isNewExpression,
  isTaggedTemplateExpression,
  type Node,
} from 'typescript/ast';

import { isTypeOnly, readsBinding } from './scope.ts';
import { declaringOf } from './write-declarations.ts';

/** Whether `node` computes a value a walk reaches: a call, a construction, a tagged template. */
export function computesValue(node: Node): node is Expression {
  return isCallExpression(node) || isNewExpression(node) || isTaggedTemplateExpression(node);
}

/**
 * Every value the code a walk reached reads or computes, `names` and `computed`: each name a
 * declaration of the code's answers — a local, a formal, an import — and each call or construction:
 * what a settlement out of the walk's sight may be.
 */
export function reachedValues(
  names: readonly Identifier[],
  computed: readonly Expression[],
): readonly Expression[] {
  const declared = names.filter((name) => declaringOf(name) !== undefined);
  return [...declared, ...computed];
}

/**
 * Every value the module of `executor` reads or computes: what a settlement may be where the
 * resolver was stored outside the executor's own code, and is then called by code the walk never
 * reaches, with values it never reads.
 */
export function moduleValues(executor: Node): readonly Expression[] {
  const names: Identifier[] = [];
  const computed: Expression[] = [];
  const visit = (node: Node): void => {
    if (isTypeOnly(node)) return;
    if (isIdentifier(node) && readsBinding(node)) names.push(node);
    if (computesValue(node)) computed.push(node);
    node.forEachChild(visit);
  };
  visit(executor.getSourceFile());
  return reachedValues(names, computed);
}
