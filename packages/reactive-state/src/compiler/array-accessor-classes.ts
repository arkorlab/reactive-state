import {
  type Expression,
  isArrowFunction,
  isFunctionExpression,
  isPropertyDeclaration,
  type Node,
} from 'typescript/ast';

import { unwrapped } from './bounded.ts';
import { eagerClassOf } from './throw-classes.ts';

/** Eager class phases contribute possible calls, never construction or completion proof. */

export interface AccessorClassRoot {
  readonly owner: Node;
  readonly limit: number;
}

/** Heritage and keys precede static work, even when a key is written after a static block. */
export function accessorClassRoots(defined: Node, limit: number): readonly AccessorClassRoot[] {
  const eager = eagerClassOf(defined);
  if (eager === undefined) return [];
  const expressions = eager.expressions.filter((value) => evaluatedExpression(value));
  const phases: readonly (readonly Node[])[] = [
    expressions.filter((value) => !isPropertyDeclaration(value.parent)),
    eager.keys,
    [
      ...expressions.filter((value) => isPropertyDeclaration(value.parent)),
      ...eager.blocks,
    ].toSorted((left, right) => left.pos - right.pos),
  ];
  const current = phases.find((roots) =>
    roots.some((root) => root.pos <= limit && limit < root.end),
  );
  const found: AccessorClassRoot[] = [];
  for (const roots of phases) {
    for (const owner of roots) found.push({ owner, limit: roots === current ? limit : Infinity });
    if (roots === current) break;
  }
  return found;
}

/** Creating an uninvoked function value does not execute its body. */
function evaluatedExpression(expression: Expression): boolean {
  const value = unwrapped(expression);
  return !isArrowFunction(value) && !isFunctionExpression(value);
}
