import {
  isElementAccessExpression,
  isTypeNode,
  isExpressionWithTypeArguments,
  type SourceFile,
  isPropertyAccessExpression,
  type Node,
} from 'typescript/ast';

import { globalPathOf } from './code-globals.ts';
import { sameNode } from './write-handed-formals.ts';
import { assignedPattern } from './write-handed-patterns.ts';
import { outerOf } from './write-handed-syntax.ts';
import { writtenArgumentBy, writtenBy } from './written.ts';

/**
 * What a call of one of the language's globals writes among what it is given: what `writtenBy`
 * answers — what it changes first, `Object.assign`'s target — and what `writtenArgumentBy` tells
 * beside it, which leaves out what `writtenBy` already answers.
 */
export function nativeWritten(call: Node): readonly Node[] {
  const primary = writtenBy(call);
  const beside = writtenArgumentBy(call);
  return primary === undefined ? beside : [primary, ...beside];
}

/** A replacement of a specific native static method changes the receiver its call may produce. */
export function staticMemberWrite(node: Node, path: string): boolean {
  if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) return false;
  if (globalPathOf(node)?.join('.') !== path) return false;
  const at = outerOf(node);
  return sameNode(writtenBy(at.parent), at) || assignedPattern(at);
}

/**
 * Whether `found` holds of a node of the code of `source` that runs: a class's `extends` expression
 * too, though it sits among types; no type, its type arguments included.
 */
export function someNode(source: SourceFile, found: (node: Node) => boolean): boolean {
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (isTypeNode(node) && !isExpressionWithTypeArguments(node)) continue;
    if (found(node)) return true;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return false;
}
