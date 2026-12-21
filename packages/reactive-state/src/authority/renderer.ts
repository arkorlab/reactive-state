import type { ComponentProgram } from '../program.ts';
import type { DatabaseDefinition } from '../server/schema.ts';
import { Dependencies } from './dependencies.ts';
import type { Report } from './error-hook.ts';
import type { Scope } from './evaluation.ts';
import type { MemoUse } from './memo.ts';
import { renderedDepth } from './render-depth.ts';
import type { SharedOutput, SkeletonInstance } from './skeleton.ts';
import type { InstanceNode } from './tree.ts';

/**
 * What a render of a page's components runs with (`render.ts`): its programs, its scope, its memo,
 * what it counts — and, for a session's render, what renders a shared child once for every viewer,
 * and what defers the parts inside a `<Suspense>` that are not ready.
 */

/** What a shared child's rendering counts toward a render, and what it read. */
export interface ChildRendering {
  readonly dependencies: Dependencies;
  /** The components it renders, toward a render's limit. */
  readonly instances: number;
  /** Deepest descendant, in component edges from this child. */
  readonly depth: number;
}

/** A shared child, evaluated for every viewer at once: its rendering where it stands, and its count. */
export interface EvaluatedChild extends ChildRendering {
  readonly instance: SkeletonInstance;
}

/**
 * What renders a component once for every viewer and every root (`shared-children.ts`): whether a
 * component's node is one, and its shared rendering — none where its render turned out to be the
 * request's, which the render renders for its session as any component.
 */
export interface ChildSharing {
  shares: (program: ComponentProgram, node: InstanceNode) => boolean;
  rendering: (
    node: InstanceNode,
    render: (renderer: Renderer) => Promise<EvaluatedChild>,
    options: {
      readonly call: Scope['call'];
      readonly readyOnly?: boolean;
      /** What of the memo the child's own rendering may use: the render's (`Renderer.memo`). */
      readonly memo?: MemoUse;
    },
  ) => Promise<{ readonly output: SharedOutput; readonly rendering: ChildRendering } | undefined>;
}

/**
 * A component a render defers (`deferral.ts`): its node, where it stands — as its placeholder holds
 * it, and as the render placed it — and what its sites' functions run as, beneath a site a view
 * names (`SiteRun`): all a render of it in the same turn needs.
 */
export interface DeferredInstance {
  readonly node: InstanceNode;
  readonly at: Omit<SkeletonInstance, 'output'>;
  readonly place: { readonly region: string; readonly ordinal: number; readonly depth: number };
  readonly asView: (<T>(made: () => T) => T) | undefined;
}

/**
 * What a session's render defers, where it was asked to: each component directly inside a
 * `<Suspense>` that the memo holds no rendering of for the session, rendered once the rest is
 * answered (`deferral.ts`).
 */
export interface Deferring {
  /** Whether it defers such components still: while the render renders its tree, not its sites. */
  readonly open: boolean;
  /** How many it deferred so far: a component around one is kept by no memo, which holds it whole. */
  readonly count: number;
  /** Defers `deferred`: the placeholder its parent's rendering holds in its place. */
  defer: (deferred: DeferredInstance) => SkeletonInstance;
}

/** What one render runs with, and counts. */
export interface Renderer {
  readonly programs: ReadonlyMap<string, ComponentProgram>;
  readonly definition: DatabaseDefinition;
  readonly buildId: string;
  /** The memo, or what of it the render may use (`MemoUse`). */
  readonly memo: MemoUse;
  readonly scope: Scope;
  /** The session's user, whose renderings the memo keeps apart from any other's. */
  readonly userId: string;
  readonly counts: {
    evaluations: number;
    memoHits: number;
    renderQueries: number;
    siteRenders: number;
  };
  /** The components evaluated, by id: what a check of the memo counts. */
  readonly evaluatedBy: Map<string, number>;
  /** The components rendered so far, toward the limit. */
  instances: number;
  /** Tells the application's `onError` of a fault of the render's, or logs it. */
  readonly report: Report;
  /** What shares children among sessions: a session's render's; none for a render for every visitor. */
  readonly children?: ChildSharing | undefined;
  /** What the render defers, where it was asked to (`Deferring`); none otherwise. */
  readonly deferring?: Deferring | undefined;
}

/**
 * The shared rendering of `node`, where it is a shared child of a session's render (`ChildSharing`):
 * rendered for every viewer at once — by `render`, with the renderer its sharing gives it, as a
 * component of the render — where it is not kept, unless only a ready rendering is requested.
 */
export async function sharedChildOf(
  renderer: Renderer,
  program: ComponentProgram,
  node: InstanceNode,
  {
    render,
    readyOnly = false,
  }: {
    readonly render: (everyone: Renderer, dependencies: Dependencies) => Promise<SkeletonInstance>;
    readonly readyOnly?: boolean;
  },
): Promise<Awaited<ReturnType<ChildSharing['rendering']>>> {
  const { children } = renderer;
  if (children?.shares(program, node) !== true) {
    return undefined;
  }
  return children.rendering(
    node,
    async (everyone) => {
      const dependencies = new Dependencies();
      const instance = await render(everyone, dependencies);
      return {
        dependencies,
        instance,
        instances: everyone.instances,
        depth: renderedDepth(instance),
      };
    },
    { call: renderer.scope.call, memo: renderer.memo, readyOnly },
  );
}
