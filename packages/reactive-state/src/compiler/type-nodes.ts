import {
  isExpressionWithTypeArguments,
  isTypeNode as isTypeKind,
  type Node,
  type TypeNode,
} from 'typescript/ast';

/**
 * Whether `node` is of the syntax TypeScript counts among the types: a type node, or an expression
 * with type arguments — a class's heritage (`extends Base<T>`, `implements make()`) or an
 * instantiation expression (`f<T>`) — as TypeScript's own `isTypeNode` counts it, and TypeScript
 * 7.1's API did up to its beta. Its RC's leaves the expression out, which each walk of the compiler
 * that skips type syntax, or tells it from a value (`isTypeSyntax`), was written to see: every walk
 * reads it here, so that it reads what it read. It narrows as the beta's did, to `TypeNode`, which
 * each caller was written against.
 */
export function isTypeNode(node: Node): node is TypeNode {
  return isTypeKind(node) || isExpressionWithTypeArguments(node);
}
