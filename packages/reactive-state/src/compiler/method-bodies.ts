import type { Node } from 'typescript/ast';

/** The function bodies one method name of a source receiver may run: the one, or its alternatives. */
export function methodBodies(entry: Node | readonly Node[]): readonly Node[] {
  return 'kind' in entry ? [entry] : entry;
}
