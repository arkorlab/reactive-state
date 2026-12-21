import type { Json, RenderResult } from '../program.ts';
import type { RouteRegistration } from '../routing.ts';
import type { Asked, Core, Session } from './model.ts';
import type { Candidate, Entry, EvaluationFault } from './shared-entry.ts';
import type { GeneratedArtifact, SiteFetch } from './shared-generate.ts';
import type { SharedStore } from './shared-store.ts';
import type { Profile } from './view-tokens.ts';

/** Longest a gate holds a request for a view that is settling (`SharedViewsHost.gateWaitMs`). */
export const GATE_WAIT_MS = 10_000;
/**
 * How long a view nobody asks for is kept after it was last asked for: for as long as a page
 * follows it, besides.
 */
export const RETENTION_MS = 86_400_000;
/** How often the views nobody asked for in `RETENTION_MS` are looked for. */
export const SWEEP_MS = 60_000;

/**
 * What the shared views and their jobs are handed by the engine that holds them (`SharedViewsHost`,
 * `SharedJobsHost`), what the jobs call back of the views (`JobCallbacks`), and what a job asks the
 * site for (`ArtifactAsked`).
 */

export interface SharedJobsHost {
  readonly core: Core;
  readonly store: SharedStore;
  readonly secret: string;
  /** Runs `body` in the engine's queue. */
  readonly run: <T>(body: () => Promise<T> | T) => Promise<T>;
  /** How the authority asks its site for a page; none while it knows no site. */
  readonly site: () => SiteFetch | undefined;
}

export interface JobCallbacks {
  /**
   * Whether `entry` is the view its key holds now: one let go of (`SharedViews.#drop`) is not, and
   * neither is it once another is taken in under its key — nothing of it is evaluated, made, or told
   * of after then, which would be told the other's pages and kept under the other's key.
   */
  readonly current: (entry: Entry) => boolean;
  /** In the queue: `entry` evaluated, and what follows of it applied. */
  readonly evaluate: (entry: Entry, fault: EvaluationFault) => Promise<void>;
  /** In the queue: `entry` made the request's, for `reason`, as an evaluation that finds it so does. */
  readonly privatize: (entry: Entry, reason: string) => void;
  /** In the queue: `candidate`'s artifacts published, where it is still the view's candidate. */
  readonly publish: (
    entry: Entry,
    candidate: Candidate,
    artifacts: readonly GeneratedArtifact[],
  ) => void;
  /**
   * The path the site serves the page of `entry` at — under its base path, in its own form — as the
   * view was last asked for (`Entry.site`).
   */
  readonly sitePath: (entry: Entry) => string;
}

/** One profile of a generation's artifact, as the site is asked for it. */
export interface ArtifactAsked {
  readonly entry: Entry;
  readonly generation: number;
  readonly profile: Profile;
  readonly path: string;
  /** Of a shell's generation, the parts it leaves to come (`GenerationClaims.parts`). */
  readonly parts?: readonly string[] | undefined;
  /**
   * Whether a refusal of the page fails this attempt alone (`#refused`): a shell made again of a
   * view that has one — for another deployment, or in place of one the store lacks.
   */
  readonly again?: boolean | undefined;
}

export interface SharedViewsHost extends SharedJobsHost {
  /** The longest the gate holds a request for a view that is settling. */
  readonly gateWaitMs?: number | undefined;
  /** How long work behind a shell route's navigation waits for its page, at most (`AfterPages`). */
  readonly pageWaitMs?: number | undefined;
  /** The session `id` names, where it is active; none otherwise. */
  readonly session: (id: unknown) => Session | undefined;
  /**
   * The route's root of `props`, rendered for the request's session — or for none — as any root is
   * rendered (`viewOf`): its route's guards first, of the params the props give them (`guardedBy`).
   */
  readonly renderSession: (
    route: RouteRegistration,
    props: Readonly<Record<string, Json>>,
    session: Session | undefined,
    asked?: Asked,
  ) => Promise<RenderResult>;
}
