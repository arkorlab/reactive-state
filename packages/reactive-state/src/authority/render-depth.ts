import type { Renderer } from './renderer.ts';
import type { SkeletonInstance } from './skeleton.ts';

/** Relative component depth is retained with an actual rendering, not reconstructed from JSON. */
export interface DepthFrame {
  readonly depth: number;
  maximum: number;
}

const MAX_INSTANCES = 2000;
const MAX_DEPTH = 64;
const FRAMES = new WeakMap<Renderer, DepthFrame[]>();
const DEPTHS = new WeakMap<SkeletonInstance, number>();

/** Every entered component contributes to each currently rendering ancestor. */
export function enterDepth(renderer: Renderer, depth: number): DepthFrame {
  const frames = FRAMES.get(renderer) ?? [];
  for (const frame of frames) frame.maximum = Math.max(frame.maximum, depth);
  const frame = { depth, maximum: depth };
  frames.push(frame);
  FRAMES.set(renderer, frames);
  return frame;
}

/** A reused subtree contributes its complete depth to the rendering ancestors. */
export function includeDepth(renderer: Renderer, depth: number): void {
  const frames = FRAMES.get(renderer);
  if (frames === undefined) return;
  for (const frame of frames) frame.maximum = Math.max(frame.maximum, depth);
}

/** The frame is always removed, even when rendering refuses or throws. */
export function leaveDepth(renderer: Renderer): void {
  const frames = FRAMES.get(renderer);
  frames?.pop();
  if (frames?.length === 0) FRAMES.delete(renderer);
}

/** The resulting instance carries its relative component depth for a shared-child cache. */
export function rememberDepth(instance: SkeletonInstance, frame: DepthFrame): void {
  DEPTHS.set(instance, frame.maximum - frame.depth);
}

export function renderedDepth(instance: SkeletonInstance): number {
  return DEPTHS.get(instance) ?? 0;
}

/** A cached subtree must fit where it stands, just as its cold rendering does. */
export function checkDepth(depth: number, descendantDepth: number): void {
  if (depth + descendantDepth > MAX_DEPTH)
    throw new Error(`Components render components more than ${String(MAX_DEPTH)} deep.`);
}

/** Count cached and evaluated components against the same render limit. */
export function countComponents(renderer: Renderer, instances: number): void {
  renderer.instances += instances;
  if (renderer.instances > MAX_INSTANCES)
    throw new Error(`The page renders more than ${String(MAX_INSTANCES)} components.`);
}
