import type { Rendered } from '../program.ts';

/**
 * Whether a part's tree (`tree`) is the session's own, as its frame keys it (`PartFrame`'s `own`),
 * whichever way it comes — rendered with the root, deferred, a shell's: any but a shared child,
 * every visitor's.
 */
export function ownPart(tree: Rendered): boolean {
  return typeof tree !== 'object' || tree === null || !('kind' in tree) || tree.kind !== 'shared';
}
