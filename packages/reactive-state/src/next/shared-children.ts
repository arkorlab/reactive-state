import type { Rendered } from '../program.ts';
import { invokedForCapture } from './invocation.ts';

/**
 * The host's side of a shared child (`RenderedShared`): the trees a compile's cached component
 * (`<out>/shared-child.tsx`, `'use cache'`) renders a child's rendering of, once for each child,
 * rendering and deployment, which Next.js's cache keeps for every request, viewer and route after.
 * The tree comes with the root's own render — the authority sends it beside the reference — and the
 * child's place in the rendered tree holds it (`SharedPlace`, `render.ts`) until the render reaches
 * it, however long the components above it take. Only then is it kept in this isolate, a while, so
 * that the cached component's one run, which follows as soon as Next.js's cache has answered that it
 * holds no rendering, renders it with no request of its own: a minute, however few are kept — and
 * however many, for far longer than the cache takes to answer. And what the host counts of them.
 */

/**
 * How long, and how many, trees of shared children this isolate keeps for its cache's runs. What it
 * holds is bounded so: after each tree kept, none is older than a minute, and past the most none is
 * older than `HELD_MS` — at most 256 trees, or those kept in the last ten seconds where they are
 * more; between two, it holds no more. A tree whose place no render has reached is not here but in
 * the render's own elements, and goes with the render, finished or given up: a request abandoned
 * before its render reaches the place leaves nothing here, and what one leaves after is held to
 * this bound.
 */
const KEPT_MS = 60_000;
const KEPT_MOST = 256;
/**
 * How long a tree is kept however many are: far longer than Next.js's cache takes to answer for the
 * child, all that comes between a render reaching its place and the cached component's run.
 */
const HELD_MS = 10_000;

interface Kept {
  readonly tree: Rendered;
  readonly at: number;
}

/** What the host counts of shared children, across the layers of one isolate. */
export interface SharedChildCounts {
  /** References a render rendered: each one the outer render encodes again. */
  references: number;
  /** Runs of the cached component's body: a rendering made, not taken from the cache. */
  renders: number;
  /** Of those, trees found kept, and trees not found. */
  keptHits: number;
  keptMisses: number;
  /** Renderings of a shared child into HTML: the server rendering of its frame, for a request. */
  htmlRenders: number;
  /** Of renderings into HTML, those of a shell's capture (`shell-root.ts`), which nobody waits for. */
  captureHtmlRenders: number;
}

/** Where the counts are held, one object for every layer of the isolate. */
const COUNTS: unique symbol = Symbol.for('arkorlab.reactive-state.shared-children.counts');
/** Where the frame of a shared child's rendering says it was rendered into HTML (`SharedFrame`). */
const RENDERED: unique symbol = Symbol.for('arkorlab.reactive-state.shared-children.rendered');

/**
 * The counts, one object for every layer of the isolate — the server's and the HTML renderer's —
 * which fixture-owned measurement plumbing reads without adding a package runtime route.
 */
export function sharedChildCounts(): SharedChildCounts {
  const held = globalThis as typeof globalThis & {
    [COUNTS]?: SharedChildCounts;
    [RENDERED]?: () => void;
  };
  const kept = held[COUNTS];
  if (kept !== undefined) {
    return kept;
  }
  const counts = {
    captureHtmlRenders: 0,
    htmlRenders: 0,
    keptHits: 0,
    keptMisses: 0,
    references: 0,
    renders: 0,
  };
  held[COUNTS] = counts;
  // A rendering into HTML counts as a request's, or as a capture's where the platform invoked the
  // Function for one: the frame is the browser's half, which knows nothing of the platform.
  held[RENDERED] = (): void => {
    counts[invokedForCapture() ? 'captureHtmlRenders' : 'htmlRenders'] += 1;
  };
  return counts;
}

const KEPT = new Map<string, Kept>();

function keyOf(child: string, digest: string): string {
  return `${child}@${digest}`;
}

/**
 * Keeps the tree of `child`'s rendering `digest`, which a root's render came with, as the render
 * reaches the child's place — letting go of those kept longest ago past a minute, or past the most
 * kept, but never of one kept less than `HELD_MS` ago, whose cached component may be waiting on
 * Next.js's cache to answer before it runs.
 */
export function keepSharedTree(child: string, digest: string, tree: Rendered): void {
  sharedChildCounts().references += 1;
  // Not the wall clock, which Next.js takes for I/O of the request in a prerender of the page.
  const now = performance.now();
  const key = keyOf(child, digest);
  KEPT.delete(key);
  KEPT.set(key, { at: now, tree });
  for (const [held, kept] of KEPT) {
    const age = now - kept.at;
    if (age <= KEPT_MS && (KEPT.size <= KEPT_MOST || age < HELD_MS)) {
      break;
    }
    KEPT.delete(held);
  }
}

/**
 * The tree of `child`'s rendering `digest`, as the cached component renders it once: kept as the
 * root's render that named it reached its place; refused where none is, which no render of a root
 * that names it leaves.
 */
export function keptSharedTree(child: string, digest: string): Rendered {
  const counts = sharedChildCounts();
  counts.renders += 1;
  const kept = KEPT.get(keyOf(child, digest));
  if (kept === undefined) {
    counts.keptMisses += 1;
    throw new Error(
      `No tree of the shared child ${child} (rendering ${digest}) is kept to render.`,
    );
  }
  counts.keptHits += 1;
  return kept.tree;
}
