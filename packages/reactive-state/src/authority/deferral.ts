import type { DeferredInstance, Deferring, Renderer } from './renderer.ts';
import { withSlots } from './site-functions.ts';
import type { Output, Skeleton, SkeletonInstance, SkeletonProp } from './skeleton.ts';

/**
 * A session's render in two steps, in one turn of the authority's queue: first everything but the
 * components directly inside a `<Suspense>` that the memo holds nothing of for the session — each
 * left as a placeholder (`Deferral`), and the rest answered at once — and then those components,
 * rendered where they stand, at the same revision, into the rendering of the whole (`spliced`). The
 * page shows the boundaries' fallbacks for as long as the second step takes: the rest — the root's
 * guards, everything around the boundaries, a shared child among them — never waits for a part of
 * the session's own that is slow to render. A component the memo holds is rendered at once, as any.
 */

/** A component a render deferred: where it stands, and the placeholder that stands there meanwhile. */
export interface DeferredPart extends DeferredInstance {
  readonly placeholder: SkeletonInstance;
}

/** The output every placeholder holds. */
const DEFERRED: Output = Object.freeze({ kind: 'deferred' });

/** What one render defers, while its tree is rendered (`Deferring`). */
export class Deferral implements Deferring {
  #open = true;
  readonly parts: DeferredPart[] = [];

  get open(): boolean {
    return this.#open;
  }

  get count(): number {
    return this.parts.length;
  }

  defer(deferred: DeferredInstance): SkeletonInstance {
    const placeholder: SkeletonInstance = { ...deferred.at, output: DEFERRED };
    this.parts.push({ ...deferred, placeholder });
    return placeholder;
  }

  /** The tree is rendered: what the render renders from now on — its sites — it defers nothing of. */
  close(): void {
    this.#open = false;
  }
}

/**
 * The placeholder of a component the render defers: one directly inside a `<Suspense>`
 * (`deferrable`), while the render defers; none otherwise.
 */
export function placeholderOf(
  renderer: Renderer,
  deferrable: boolean | undefined,
  deferred: DeferredInstance,
): SkeletonInstance | undefined {
  const { deferring } = renderer;
  return deferrable === true && deferring?.open === true ? deferring.defer(deferred) : undefined;
}

/** Whether `node` is React's `<Suspense>`, whose children a render may defer. */
export function isSuspense(node: { readonly module: string; readonly name: string }): boolean {
  return node.module === 'react' && node.name === 'Suspense';
}

/**
 * Where an element's children and its props are rendered, of where the element is (`within`): its
 * children directly inside it — a component among them deferrable where it is a `<Suspense>` — and
 * its props, a boundary's fallback among them, never.
 */
export function insideOf<W extends { readonly deferrable?: boolean }>(
  within: W,
  suspense: boolean,
): { readonly children: W; readonly props: W } {
  const props = within.deferrable === true ? { ...within, deferrable: false } : within;
  return { children: suspense ? { ...within, deferrable: true } : props, props };
}

/** What a prop's value, or a child, is where it is something rendered rather than JSON. */
const NODE_KINDS: ReadonlySet<unknown> = new Set(['element', 'fragment', 'instance', 'module']);

type Rendering = ReadonlyMap<SkeletonInstance, SkeletonInstance>;

type SkeletonNode = Exclude<Skeleton, readonly Skeleton[] | boolean | number | string | null>;

/** Whether `value` is a node of a tree — an element, a fragment, a component — rather than JSON. */
function isNode(value: unknown): value is SkeletonNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    NODE_KINDS.has((value as { readonly kind?: unknown }).kind)
  );
}

/** `items`, each spliced (`each`); the very list where none changed. */
function splicedList<T>(items: readonly T[], each: (item: T) => T): readonly T[] {
  const next: T[] = [];
  let changed = false;
  for (const item of items) {
    const made = each(item);
    changed ||= made !== item;
    next.push(made);
  }
  return changed ? next : items;
}

function splicedTree(tree: Skeleton, rendering: Rendering): Skeleton {
  let made: Skeleton = tree;
  if (Array.isArray(tree)) {
    made = splicedList(tree as readonly Skeleton[], (item) => splicedTree(item, rendering));
  } else if (isNode(tree)) {
    made = splicedNode(tree, rendering);
  }
  return made;
}

function splicedNode(node: SkeletonNode, rendering: Rendering): Skeleton {
  switch (node.kind) {
    case 'instance': {
      return splicedInstance(node, rendering);
    }
    case 'fragment': {
      const children = splicedList(node.children, (child) => splicedTree(child, rendering));
      return children === node.children ? node : { ...node, children };
    }
    case 'element':
    case 'module': {
      const children = splicedList(node.children, (child) => splicedTree(child, rendering));
      let changed = children !== node.children;
      const props: Record<string, SkeletonProp> = {};
      for (const [name, value] of Object.entries(node.props)) {
        const prop =
          Array.isArray(value) || isNode(value)
            ? splicedTree(value as Skeleton, rendering)
            : (value as SkeletonProp);
        changed ||= prop !== value;
        Object.defineProperty(props, name, { enumerable: true, value: prop });
      }
      return changed ? { ...node, children, props } : node;
    }
  }
}

function splicedOutput(output: Output, rendering: Rendering): Output {
  switch (output.kind) {
    case 'tree': {
      const tree = splicedTree(output.tree, rendering);
      return tree === output.tree ? output : { kind: 'tree', tree };
    }
    case 'client': {
      let changed = false;
      const slots: Record<string, Skeleton> = {};
      for (const [name, slot] of Object.entries(output.slots)) {
        const made = splicedTree(slot, rendering);
        changed ||= made !== slot;
        Object.defineProperty(slots, name, { enumerable: true, value: made });
      }
      // The part's sites are filled after the splice: the copy keeps their functions beside it.
      return changed ? withSlots(output, slots) : output;
    }
    case 'deferred':
    case 'refused':
    case 'shared': {
      // A shared child's rendering is every viewer's, made by a render that defers nothing.
      return output;
    }
  }
}

function splicedInstance(instance: SkeletonInstance, rendering: Rendering): SkeletonInstance {
  const rendered = rendering.get(instance);
  if (rendered !== undefined) {
    return rendered;
  }
  const output = splicedOutput(instance.output, rendering);
  return output === instance.output ? instance : { ...instance, output };
}

/**
 * The rendering of the whole: `root`, as the render's first step rendered it — its sites not filled
 * yet — with each placeholder `rendering` names replaced by its component's rendering. What changed
 * nothing is the very object it was.
 */
export function spliced(root: SkeletonInstance, rendering: Rendering): SkeletonInstance {
  return splicedInstance(root, rendering);
}
