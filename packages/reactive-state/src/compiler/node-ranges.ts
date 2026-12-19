import type { Node } from 'typescript/ast';

/** Source ranges of nodes in one syntax tree preserve ancestry for the loop's work. */
export function contains(outer: Node, inner: Node): boolean {
  return (
    outer.getSourceFile() === inner.getSourceFile() &&
    outer.pos <= inner.pos &&
    inner.end <= outer.end
  );
}
