import { type Node, SyntaxKind } from 'typescript/ast';

/**
 * Which nodes are functions whose bodies run when they are called (`closed-rendered.ts`,
 * `middleware-parts.ts`).
 */

/** The functions whose bodies run when they are called, not where they stand. */
const FUNCTIONS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.ArrowFunction,
  SyntaxKind.Constructor,
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.FunctionExpression,
  SyntaxKind.GetAccessor,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.SetAccessor,
]);

/** Whether `node` is a function whose body runs when it is called, not where it stands. */
export function isFunctionLike(node: Node): boolean {
  return FUNCTIONS.has(node.kind);
}
