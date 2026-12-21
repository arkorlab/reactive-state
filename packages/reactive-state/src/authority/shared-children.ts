import type { ComponentProgram } from '../program.ts';
import { HTTP_UNAUTHORIZED } from '../status.ts';
import { digest } from './canonical.ts';
import type { ChildStore } from './child-store.ts';
import type { Database } from './database.ts';
import type { Dependencies, RowChange } from './dependencies.ts';
import { AuthorityError } from './errors.ts';
import { Call } from './evaluation.ts';
import type { MemoUse } from './memo.ts';
import type { Core } from './model.ts';
import { orderedRendering } from './ordered-rendering.ts';
import type { ChildRendering, ChildSharing, EvaluatedChild, Renderer } from './renderer.ts';
import { sharedRenderer } from './shared-render.ts';
import type { Output, SharedOutput, Skeleton } from './skeleton.ts';
import type { InstanceNode } from './tree.ts';

/**
 * The shared children: components every viewer's rendering of which is alike for their props, as
 * the compile judged them (`ComponentProgram.shareable`) — each rendered once for every viewer and
 * every root that renders it, its rendering kept until a commit changes what it read (`dirtyBy`).
 * A session's render takes the kept rendering where it is ready, and evaluates the child for every
 * viewer at once where it is new or dirty: in a call of its own with no session, in the render's
 * place in the queue — so at the revision the render reads — which a read of the session's
 * identity, or of anything nothing tracks, makes the request's: the child is then rendered for each
 * session as any component is, from then on — as is a child whose rendering holds a client part,
 * which each session binds its own fields in. What it read that no commit announces the change of
 * and that binds no render to the request — a date of no argument — leaves it every viewer's, and
 * is noted on each session's render that takes it, kept or evaluated (`Call.untracked`), as a
 * rendering the memo hands a render is (`keptOf`): that render is timed as evaluating the child in
 * its place would time it. Each rendering is given a generation (`ChildStore`):
 * the same where the child renders alike, a new one otherwise. A host keeps a rendering by the
 * child — of the database, the build, the component and its props — and the rendering's digest.
 */

/** How many children's renderings are kept: past it, the one taken longest ago goes. */
const MOST_ENTRIES = 1000;

/** A shared child's rendering, for every viewer: what it rendered, and everything it read. */
interface Entry {
  status: 'dirty' | 'private' | 'ready';
  generation: number;
  digest: string;
  dependencies: Dependencies | undefined;
  output: SharedOutput['output'];
  /** The components its rendering counts toward a render's limit. */
  instances: number;
  /** Deepest descendant, in component edges from this child. */
  depth: number;
  /** What its rendering read untracked, by the first such read's name (`Call.untracked`). */
  untracked: string | undefined;
}

/**
 * A child evaluated for every viewer: its key, its rendering kept before, and what of the memo the
 * render that asked for it may use (`MemoUse`), which its own rendering uses too.
 */
interface Evaluating {
  readonly key: string;
  readonly previous: Entry | undefined;
  readonly memo: MemoUse | undefined;
}

/** Whether `error` is a refusal of a render for every visitor: the child read the request. */
function isRequestDependent(error: unknown): boolean {
  return error instanceof AuthorityError && error.status === HTTP_UNAUTHORIZED;
}

/** What a tree is made of, its JSON aside: its nodes. */
type Node = Exclude<Skeleton, readonly Skeleton[] | boolean | number | string | null>;

const NODE_KINDS: ReadonlySet<unknown> = new Set(['element', 'fragment', 'instance', 'module']);

function isNode(value: unknown): value is Node {
  return (
    typeof value === 'object' &&
    value !== null &&
    NODE_KINDS.has((value as { readonly kind?: unknown }).kind)
  );
}

/**
 * Whether `tree` holds a client part anywhere — the compile judged the child's components wrongly:
 * each session binds its own fields in one, which no rendering of every viewer's may carry.
 */
function holdsClient(tree: Skeleton): boolean {
  if (Array.isArray(tree)) {
    return (tree as readonly Skeleton[]).some((item) => holdsClient(item));
  }
  if (!isNode(tree)) {
    return false;
  }
  if (tree.kind === 'instance') {
    const { output } = tree;
    return output.kind === 'client' || (output.kind === 'tree' && holdsClient(output.tree));
  }
  const props = tree.kind === 'fragment' ? [] : Object.values(tree.props);
  return (
    tree.children.some((child) => holdsClient(child)) ||
    props.some((prop) => (Array.isArray(prop) || isNode(prop)) && holdsClient(prop as Skeleton))
  );
}

/** Whether `output`, a child's rendering for every viewer, may be every viewer's as it is. */
function everyViewers(output: Output): output is SharedOutput['output'] {
  if (output.kind === 'refused') {
    return true;
  }
  return output.kind === 'tree' && !holdsClient(output.tree);
}

export class SharedChildren implements ChildSharing {
  readonly #core: () => Core;
  readonly #store: ChildStore;
  readonly #entries = new Map<string, Entry>();
  /** The database's name, read once: what each child's key is made of. */
  #instance: string | undefined;
  /**
   * Whether a rendering kept from before was taken since `noteTaken()`, and none evaluated in its
   * place: what a render that took it shows is as old as the rendering, which is as current as the
   * last read of the logs that would have marked it (`PersonalViews.record`).
   */
  #taken = false;

  constructor(core: () => Core, store: ChildStore) {
    this.#core = core;
    this.#store = store;
  }

  /** Keeps `entry` as the one taken last, letting go of the one taken longest ago past the most. */
  #keep(key: string, entry: Entry): void {
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    if (this.#entries.size > MOST_ENTRIES) {
      const [oldest] = this.#entries.keys();
      if (oldest !== undefined) {
        this.#entries.delete(oldest);
      }
    }
  }

  /**
   * The generation of `key`'s rendering `made`: `previous`'s where it rendered alike before, the one
   * the store kept where this authority holds no rendering of it — kept from before a restart, or let
   * go of — and it renders as it did then; a new one otherwise.
   */
  #generationOf(key: string, made: string, previous: Entry | undefined): number {
    if (previous?.status === 'dirty' && previous.digest === made) {
      return previous.generation;
    }
    const kept = previous === undefined ? this.#store.kept(key) : undefined;
    if (kept?.digest === made) {
      return kept.generation;
    }
    this.#core().metrics.childGenerations += 1;
    return this.#store.give(key, made);
  }

  /**
   * The child, evaluated for every viewer at once in a call of its own: ready, of the generation
   * its rendering is given (`#generationOf`); private where it read the request, or rendered a part
   * a session binds.
   */
  async #evaluate(
    core: Core,
    { key, memo, previous }: Evaluating,
    render: (renderer: Renderer) => Promise<EvaluatedChild>,
    enclosing: Call,
  ): Promise<Entry> {
    core.metrics.childEvaluations += 1;
    const call = new Call('A shared child’s render', core.timeoutMs, enclosing);
    let rendered: EvaluatedChild;
    try {
      rendered = await render(sharedRenderer(core, call, memo));
      if (call.fault !== undefined) {
        throw call.fault.error;
      }
    } catch (error) {
      // What a child that read the request threw is the request's too, whatever it made of what it
      // was answered: it is rendered for each session, as it would be had it answered.
      if (call.requestBound === undefined && !isRequestDependent(error)) {
        throw error;
      }
      return this.#private(core);
    } finally {
      call.close();
    }
    const { output } = rendered.instance;
    if (call.requestBound !== undefined || !everyViewers(output)) {
      return this.#private(core);
    }
    const made = digest(orderedRendering(output));
    return {
      dependencies: rendered.dependencies,
      digest: made,
      generation: this.#generationOf(key, made, previous),
      instances: rendered.instances,
      depth: rendered.depth,
      output,
      status: 'ready',
      untracked: call.untracked,
    };
  }

  /** A child whose rendering is the request's: rendered for each session from now on. */
  #private(core: Core): Entry {
    core.metrics.childPrivate += 1;
    return {
      dependencies: undefined,
      digest: '',
      generation: 0,
      instances: 0,
      depth: 0,
      output: { kind: 'refused' },
      status: 'private',
      untracked: undefined,
    };
  }

  /**
   * The authority's database, of the core the children render by: what follows a store's log keeps
   * its place there (`log-places.ts`), and is handed the children, and no database.
   */
  get db(): Database {
    return this.#core().db;
  }

  /** Whether a rendering kept from before was taken since `noteTaken()`. */
  get taken(): boolean {
    return this.#taken;
  }

  /** Notes, from now on, whether a rendering kept from before is taken (`taken`). */
  noteTaken(): void {
    this.#taken = false;
  }

  /**
   * Whether `node`, a component of `program`, is rendered as a shared child: one the compile judged
   * alike for every viewer, handed JSON props alone — no children or other nodes, which its parent
   * renders for its own session.
   */
  shares(program: ComponentProgram, node: InstanceNode): boolean {
    return (
      program.shareable === true &&
      node.children === undefined &&
      Object.keys(node.nodes).length === 0
    );
  }

  /**
   * The shared rendering of `node`: the kept one, where it is ready; one evaluated now for every
   * viewer (`render`, with a renderer of no session), where it is new or a commit changed what it
   * read — of the same generation where it renders as it did; none where the child's render is the
   * request's, which the caller renders for its session. A boundary requesting only a ready child
   * leaves a cold or dirty entry for the render's deferred step without evaluating its probe.
   */
  async rendering(
    node: InstanceNode,
    render: (renderer: Renderer) => Promise<EvaluatedChild>,
    {
      call,
      memo,
      readyOnly = false,
    }: { readonly call: Call; readonly memo?: MemoUse; readonly readyOnly?: boolean },
  ): Promise<{ readonly output: SharedOutput; readonly rendering: ChildRendering } | undefined> {
    const core = this.#core();
    this.#instance ??= this.#store.instance();
    const key = digest([
      'child',
      this.#instance,
      core.registry.buildId,
      node.component,
      node.props,
    ]);
    let entry = this.#entries.get(key);
    if (entry === undefined || entry.status === 'dirty') {
      if (readyOnly) return undefined;
      entry = await this.#evaluate(core, { key, memo, previous: entry }, render, call);
    } else if (entry.status === 'ready') {
      this.#taken = true;
    }
    this.#keep(key, entry);
    if (entry.status !== 'ready' || entry.dependencies === undefined) {
      return undefined;
    }
    // Of every use, as evaluating the child in the render would note it.
    if (entry.untracked !== undefined) call.readUntracked(entry.untracked);
    core.metrics.childReferences += 1;
    const output: SharedOutput = {
      child: key,
      digest: entry.digest,
      generation: entry.generation,
      kind: 'shared',
      output: entry.output,
    };
    return {
      output,
      rendering: {
        dependencies: entry.dependencies,
        instances: entry.instances,
        depth: entry.depth,
      },
    };
  }

  /** Marks dirty each child whose rendering read what `rows` change. */
  dirtyBy(rows: readonly RowChange[]): void {
    for (const entry of this.#entries.values()) {
      if (entry.status === 'ready' && entry.dependencies?.changedBy(rows) === true) {
        entry.status = 'dirty';
      }
    }
  }

  /**
   * Marks dirty each child whose rendering read one of `tables` — the external tables — once
   * nothing else keeps their stores' logs followed: a kept child alone keeps no log read, so the
   * next root that renders it reads the store again rather than what it showed before.
   */
  releaseExternal(tables: ReadonlySet<string>): void {
    for (const entry of this.#entries.values()) {
      if (entry.status === 'ready' && entry.dependencies?.reads(tables) === true) {
        entry.status = 'dirty';
      }
    }
  }
}
