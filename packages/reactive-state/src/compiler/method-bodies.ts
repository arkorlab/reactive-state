import type { Node } from 'typescript/ast';

/** The function bodies one method name of a source receiver may run: the one, or its alternatives. */
export function methodBodies(entry: Node | readonly Node[]): readonly Node[] {
  return 'kind' in entry ? [entry] : entry;
}

/** The bodies `held` lists and those of `entry` it lacks, each once, in the order they are met. */
export function withBodies(
  held: readonly Node[] | undefined,
  entry: Node | readonly Node[],
): readonly Node[] {
  const bodies = held ?? [];
  return [...bodies, ...methodBodies(entry).filter((body) => !bodies.includes(body))];
}
