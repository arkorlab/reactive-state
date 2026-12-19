import type { ComponentProgram } from '../program.ts';
import type { Output, SkeletonInstance } from './skeleton.ts';
import type { InstanceNode } from './tree.ts';

/**
 * What each component that writes a state was handed as it was rendered — its props, and the nodes
 * and children it was given — beside the place it stands in its parent's rendering (`render.ts`):
 * what a write's path, its parents taken from the memo, evaluates the component whose state it
 * writes of (`replay.ts`), as the memo keeps no more of it than its props' digest. Of a component
 * that writes none, nothing: no write names its state.
 */
const HANDED = new WeakMap<SkeletonInstance, InstanceNode>();

/** What the component at `at` was handed as it was rendered, where it writes a state. */
export function handedAt(at: SkeletonInstance): InstanceNode | undefined {
  return HANDED.get(at);
}

/** The component `node` names as it stands, rendered as `output`, with what it was handed beside. */
export function placed(
  program: ComponentProgram,
  node: InstanceNode,
  at: Omit<SkeletonInstance, 'output'>,
  output: Output,
): SkeletonInstance {
  const instance: SkeletonInstance = { ...at, output };
  if (program.writable.length > 0) HANDED.set(instance, node);
  return instance;
}
