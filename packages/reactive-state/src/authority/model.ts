import type { ChangeEvent, ComponentProgram, OperationModule, RenderStatus } from '../program.ts';
import type { AnyDatabase, DatabaseDefinition } from '../server/schema.ts';
import type { Database } from './database.ts';
import type { RowChange } from './dependencies.ts';
import type { Diagnostics, FollowStats } from './diagnostics.ts';
import type { FaultOptions, Report } from './error-hook.ts';
import type { Memo } from './memo.ts';
import type { NoticeCounts } from './notice-counts.ts';
import type { Registry } from './programs.ts';
import type { ChildSharing } from './renderer.ts';
import type { RouteOptions, RouteRegistry } from './route-registry.ts';
import type { SessionMode } from './sessions.ts';
import type { SqlDriver } from './sql.ts';
import type { Tables } from './tables.ts';

/** The authority's own types: what it is opened with, what it announces, and what it answers. */

/** What a compile writes for the authority (`<out>/authority.mts`), as it is handed over. */
export interface Application extends RouteOptions {
  /** Every component's program (`<id>.authority.mts`). */
  readonly programs: readonly ComponentProgram[];
  /** Every `'use server'` module a component imports, by its id: `{ "actions/todos": … }`. */
  readonly operations?: Readonly<Record<string, OperationModule>> | undefined;
  /**
   * The application's database, of the follows of its Drizzle schema (`followedDb`, `reactiveDb`):
   * none of an application of no `@/db`, which runs of no tables.
   */
  readonly database?: AnyDatabase | undefined;
  /** The compile's build; the programs' own where it is not given. */
  readonly buildId?: string | undefined;
  /**
   * Whose sessions the authority admits: the demo's (`demo`, unless given), which it opens itself,
   * or those the application's server asserts of its own sign-in (`asserted`), which the compile
   * writes where the application names how its sessions are read (`--session`).
   */
  readonly sessions?: SessionMode | undefined;
}

/**
 * How often the logs of the stores the external tables are read through are read while anything
 * follows: the stores the follows of the application's database bring.
 */
export interface ExternalOptions {
  /** How often each store's change log is read while anything follows: a second unless given. */
  readonly externalPollMs?: number | undefined;
  /** How often what it follows is reported to the log, where the host asks (`diagnostics.ts`). */
  readonly diagnosticsEveryMs?: number | undefined;
}

/**
 * The host's turns of following external stores: its one alarm (`schedule`), shared with the prune
 * of its database's log — absent on Node, where a timer schedules each — and what keeps a read
 * running past an answer (`keep`, the object's `waitUntil`).
 */
export interface ExternalHost {
  readonly schedule?: ((at: number) => Promise<void>) | undefined;
  readonly keep?: ((work: Promise<unknown>) => void) | undefined;
}

/** What a render's second step is left to: run after its first, in the same turn (`parts.ts`). */
export type Later = (work: () => Promise<void>) => void;

/** Whether a session's render may defer parts — the request asks it to — and what runs its second step. */
interface Deferrable {
  readonly defer: boolean;
  readonly later: Later;
}

/**
 * How a session's render of a root is asked for: past the guards the request was admitted past
 * (`admission`), where it was, and deferring parts where it may (`deferring`).
 */
export interface Asked {
  readonly admission?: string | undefined;
  readonly deferring?: Deferrable | undefined;
}

/** What the authority's engine is opened with, wherever its SQLite is. */
export interface AuthorityEngineOptions extends Application, ExternalOptions, FaultOptions {
  /** The host's turns of following external stores (`ExternalHost`): the Durable Object's. */
  readonly externalHost?: ExternalHost | undefined;
  readonly sql: SqlDriver;
  readonly clock?: () => number;
  /**
   * What measures how long a request waited (`Core['monotonic']`): `performance.now()`, or the
   * clock where one is given and this is not.
   */
  readonly monotonic?: () => number;
  /**
   * How long a call that runs the application's code — a render, a write's replay, a server
   * operation — may run before it is a fault: it holds the authority's one queue, which every
   * request of the application waits in, but for an operation, which runs apart from it. Five
   * seconds unless given.
   */
  readonly timeoutMs?: number;
  /** The longest a route's gate holds a request for a view that is settling: 10 s unless given. */
  readonly gateWaitMs?: number;
  /**
   * How long the work a shell route's navigation leaves behind it — its view evaluated, its shell
   * made — waits for the navigation's page to render first, at most: 2 s unless given; none, and it
   * is done at once.
   */
  readonly pageWaitMs?: number;
}

/** What the authority is opened with on a developer's machine (`Engine`). */
export interface EngineOptions extends Application, ExternalOptions, FaultOptions {
  /** The database file; in memory when not given. */
  readonly filename?: string;
  readonly clock?: () => number;
  readonly monotonic?: () => number;
  readonly timeoutMs?: number;
  readonly gateWaitMs?: number;
  readonly pageWaitMs?: number;
}

/**
 * A commit, as the engine announces it to whatever follows it (an event stream): the revision, the
 * resources it changed — each record, and a session that ended — and each record as it was before
 * the commit and after it, which a render's queries are held to.
 */
export interface CommitEvent {
  readonly revision: number;
  readonly changed: readonly string[];
  readonly kind: ChangeEvent['kind'];
  readonly rows: readonly RowChange[];
}

export interface Session {
  readonly id: string;
  readonly userId: string;
  /** When it expires, by the authority's clock: it ends then whether or not anything commits. */
  readonly expires: number;
  /** The key the application's server asserted the session under, for an asserted session alone. */
  readonly key?: string;
}

/**
 * A render of a page's root that a session's event stream follows: the revision it was rendered
 * at, a digest of what it shows, the digest the page showed when its subscription was issued, and
 * whether a commit changes anything the render read — a record, a query's answer, or the session.
 */
export interface Watched {
  readonly revision: number;
  readonly digest: string;
  readonly issued: string;
  readonly dependsOn: (event: CommitEvent) => boolean;
  /** Whether the render shows the root, or the viewer may see it no more (`forbidden`). */
  readonly status: RenderStatus;
}

export interface Stats {
  /** What its reads named of the tables it follows, and why a change rendered one again. */
  readonly follow: FollowStats;
  readonly revision: number;
  readonly buildId: string;
  /** Pages' roots rendered: for a page, and for an event stream. */
  readonly renders: number;
  /** Components evaluated: rendered, or replayed for a write; one the memo held is not. */
  readonly evaluations: number;
  /** Of `evaluations`, by component id. */
  readonly evaluationsByComponent: Readonly<Record<string, number>>;
  /** Dynamic sites rendered: for a page's view, for a page's render, and for an event stream. */
  readonly siteRenders: number;
  /**
   * Statements of the application's tables the components evaluated ran (`readTables`), a bound
   * row's read among them: as they rendered, or as a write replayed them. A component the memo held
   * runs none.
   */
  readonly renderQueries: number;
  readonly memoHits: number;
  readonly memoEvictions: number;
  readonly memoEntries: number;
  readonly commits: number;
  readonly deduplicated: number;
  readonly updaterRuns: number;
  readonly operationRuns: number;
  readonly operations: number;
  /** Shared views evaluated: a route's root and guards, for every visitor at once. */
  readonly sharedEvaluations: number;
  /** Route middleware guards evaluated, wherever: a shared view, a session's render, a replay. */
  readonly guardEvaluations: number;
  /** Renders of a route's page Next.js asked for (`renderShared`), each one of its own. */
  readonly nextRenders: number;
  /** Requests a route's gate was asked of, and those it held until the view settled. */
  readonly gateLookups: number;
  readonly gateWaits: number;
  /** Artifacts a gate answered with, and their bytes. */
  readonly artifactReads: number;
  readonly artifactBytes: number;
  /** Artifacts made of a generation, by asking for the page; and those that failed. */
  readonly generations: number;
  readonly generationFailures: number;
  /** What the application's code read of the database, as components rendered or replayed. */
  readonly appReads: number;
  /** What route middleware guards read of the database. */
  readonly middlewareReads: number;
  /** Shared views kept, and event streams following one now. */
  readonly sharedViews: number;
  readonly sharedStreams: number;
  /**
   * Shared children: evaluated for every viewer at once, taken from the kept rendering instead,
   * found to be the request's, and given a new generation.
   */
  readonly childEvaluations: number;
  readonly childReferences: number;
  readonly childPrivate: number;
  readonly childGenerations: number;
  /**
   * Renders that deferred parts, and the parts they deferred; the second steps that rendered them,
   * each answered after its render on the call that asked for it.
   */
  readonly deferredRenders: number;
  readonly deferredParts: number;
  readonly partsAnswered: number;
  /**
   * Shell routes' views: each evaluation for every visitor at once, and those of them that found the
   * view as it was published (`Kept`); each capture of a generation's shell asked of the site, each
   * published, each outrun by a commit before it was (`Discarded`), and each made again of a
   * generation published before — where the store holds none of it, or one of another deployment
   * (`SharedJobs.makeProfile`) — kept (`shellKept`), or discarded where the view was no longer
   * ready at that generation once it came back, a commit having made it dirty meanwhile.
   */
  readonly shellEvaluations: number;
  readonly shellEvaluationsKept: number;
  readonly shellCaptures: number;
  readonly shellPublished: number;
  readonly shellDiscarded: number;
  readonly shellKept: number;
  /**
   * What a shell route's gate decided: each visitor's guards run (`Decisions`, with what they read,
   * `authReads`), each shell it answered, its bytes, and each request it let through to the page —
   * refused there by the page as the route always refuses (`Refusals`), or admitted while the view
   * was not ready, which the page renders as before (`Fallbacks`).
   */
  readonly shellDecisions: number;
  readonly authReads: number;
  readonly shellHits: number;
  readonly shellBytes: number;
  readonly shellRefusals: number;
  readonly shellFallbacks: number;
  /**
   * Each navigation the gate answered 503 for want of time: its guards ran past the allowance, or
   * it waited in the queue past what the gate's host waits for an answer.
   */
  readonly shellTimeouts: number;
  /**
   * Each resume of a shell, and those answered that the shell was no more current (`Moved`) or the
   * visitor may see the root no more (`Denied`).
   */
  readonly shellResumes: number;
  readonly shellMoved: number;
  readonly shellDenied: number;
  /**
   * Personal views — a user's view of a root, of the application's own sessions
   * (`personal-views.ts`): those kept now, ready or dirty; the kept renders answered of one, which
   * evaluated nothing; the views kept as a kept render evaluated them; those a commit, an expiry
   * of their user's (`expireKept`) or a check that faulted made dirty; and the reads of the stores' logs a kept
   * render waited for before its answer, of a view that read a table through a store
   * (`personal-fresh.ts`).
   */
  readonly personalViews: number;
  readonly personalAnswers: number;
  readonly personalRecorded: number;
  readonly personalDirtied: number;
  readonly personalReads: number;
  /**
   * Of the pump (`personal-jobs.ts`): the views it evaluated behind a commit, an expiry, a use 20 s
   * or more after their evaluation or a new build, with no request; those of them that were a
   * ready view's check on its use (`personalVerified`), and of those, the ones that showed otherwise
   * though nothing marked the view between (`personalUnannounced`) — what nothing notes changed,
   * or a store's change its log had not told of yet; those of the pump's evaluations of a mark or a
   * new build's view that faulted, three of which let the view go (`personalFaults`), and of a
   * check, which marks the view dirty (`personalCheckFaults`); and the renders of an event stream
   * taken as their user's views,
   * which the pump then evaluates no more (`personalAdopted`).
   */
  readonly personalPumped: number;
  readonly personalVerified: number;
  readonly personalUnannounced: number;
  readonly personalFaults: number;
  readonly personalCheckFaults: number;
  readonly personalAdopted: number;
  /**
   * The views whose evaluation changed what is kept of them, of which their user's streams were
   * told (`personal-notices.ts`): one each, whether or not a stream of the user's was open.
   */
  readonly personalNoticed: number;
  /**
   * The reads of the stores' logs made at the idle pace — every 15 s while nothing holds them at
   * the streams' but a kept view of a store's table, of a user seen within the day (`IDLE_MS`,
   * `external-tail.ts`) — and those of them that brought a change: what following while nobody
   * reads costs, and what it buys.
   */
  readonly personalIdleReads: number;
  readonly personalIdleChanges: number;
  /**
   * The kept renders evaluated in their turn, each by why it was not answered of what is kept — the
   * first condition of the answer that did not hold (`personal-reasons.ts`): a demo session's, of
   * none of the application's own (`Demo`); no view kept, a first ask or one let go of (`Unkept`);
   * a dirty view the pump had not evaluated yet (`Dirty`); one evaluated after now, of a clock set
   * back (`Ahead`); one 30 s old or more, to a render of no fence (`Unfenced`); one kept under
   * another fence than the render presents (`Fence`); one a day old or more (`Aged`); one of a
   * table read through a store that no read of the logs made current (`Stale`); one whose body
   * could not be read (`Bodiless`).
   */
  readonly personalEvaluatedDemo: number;
  readonly personalEvaluatedUnkept: number;
  readonly personalEvaluatedDirty: number;
  readonly personalEvaluatedAhead: number;
  readonly personalEvaluatedUnfenced: number;
  readonly personalEvaluatedFence: number;
  readonly personalEvaluatedAged: number;
  readonly personalEvaluatedStale: number;
  readonly personalEvaluatedBodiless: number;
}

export type Metrics = Record<
  Exclude<
    keyof Stats,
    | 'buildId'
    | 'evaluationsByComponent'
    | 'follow'
    | 'memoEntries'
    | 'operations'
    | 'personalViews'
    | 'revision'
    | 'sharedStreams'
    | 'sharedViews'
  >,
  number
>;

export type CommitListener = (event: CommitEvent) => void;

/**
 * What a commit announces: the rows of the application's tables that a store's log or a write told
 * of, none of which it writes, with what lands in its transaction beside its revision.
 */
export interface Commit {
  readonly rows: readonly RowChange[];
  readonly kind: ChangeEvent['kind'];
  /** What the commit changes besides its records: a session that ended. */
  readonly resources?: readonly string[];
  /** What lands in the commit's transaction, numbered at its revision. */
  readonly with?: (revision: number) => void;
}

/** What the engine's calls share: its database, its registry, and how it commits. */
export interface Core {
  readonly db: Database;
  readonly tables: Tables;
  readonly definition: DatabaseDefinition;
  readonly registry: Registry;
  /** The routes the compile registered, and the guards of the middleware around them. */
  readonly routes: RouteRegistry;
  readonly memo: Memo;
  readonly secret: string;
  /** Separates initial guard decisions issued by different engine lifetimes. */
  readonly boot: string;
  readonly clock: () => number;
  /**
   * A clock that moves forward alone, of no time of day: how long a request waited in the queue is
   * measured by it, which a wall clock set back would shorten.
   */
  readonly monotonic: () => number;
  readonly timeoutMs: number;
  readonly metrics: Metrics;
  /** Tells the application's `onError` of what was met, or logs it where there is none. */
  readonly report: Report;
  readonly diagnostics: Diagnostics;
  /** The components evaluated, by id. */
  readonly evaluatedBy: Map<string, number>;
  /** The session `id` names, while it lasts: the authority's refusal (401) otherwise. */
  readonly session: (id: unknown) => Session;
  /** `session`, resolved earlier in the call, while it still lasts: the refusal (401) otherwise. */
  readonly current: (session: Session) => Session;
  /**
   * Lets go of what no asserted session needs any more, at most once an hour (`Sessions.sweep`):
   * run beside each write of a receipt, a commit's or an operation's that committed nothing.
   */
  readonly sweep: () => void;
  /** Commits, and announces what it committed, before anything else reads. */
  readonly commit: (commit: Commit) => CommitEvent;
  /** What renders a shared child once for every viewer (`shared-children.ts`). */
  readonly children: ChildSharing;
  /**
   * Each user's count of the notices of the user's views (`notice-counts.ts`): what a notice says,
   * and what a frame answered to a session of the application's own carries (`frameOf`).
   */
  readonly noticeCounts: NoticeCounts;
}

/** What the engine counts, as it opens: nothing yet. */
export function metricsAtStart(): Metrics {
  return {
    appReads: 0,
    artifactBytes: 0,
    artifactReads: 0,
    commits: 0,
    deduplicated: 0,
    evaluations: 0,
    gateLookups: 0,
    gateWaits: 0,
    generationFailures: 0,
    generations: 0,
    guardEvaluations: 0,
    memoEvictions: 0,
    memoHits: 0,
    middlewareReads: 0,
    nextRenders: 0,
    operationRuns: 0,
    renderQueries: 0,
    renders: 0,
    sharedEvaluations: 0,
    siteRenders: 0,
    updaterRuns: 0,
    childEvaluations: 0,
    childReferences: 0,
    childPrivate: 0,
    childGenerations: 0,
    deferredRenders: 0,
    deferredParts: 0,
    partsAnswered: 0,
    shellEvaluations: 0,
    shellEvaluationsKept: 0,
    shellCaptures: 0,
    shellPublished: 0,
    shellDiscarded: 0,
    shellKept: 0,
    shellDecisions: 0,
    authReads: 0,
    shellHits: 0,
    shellBytes: 0,
    shellRefusals: 0,
    shellFallbacks: 0,
    shellTimeouts: 0,
    shellResumes: 0,
    shellMoved: 0,
    shellDenied: 0,
    personalAnswers: 0,
    personalRecorded: 0,
    personalDirtied: 0,
    personalReads: 0,
    personalPumped: 0,
    personalVerified: 0,
    personalUnannounced: 0,
    personalFaults: 0,
    personalCheckFaults: 0,
    personalAdopted: 0,
    personalNoticed: 0,
    personalIdleReads: 0,
    personalIdleChanges: 0,
    personalEvaluatedDemo: 0,
    personalEvaluatedUnkept: 0,
    personalEvaluatedDirty: 0,
    personalEvaluatedAhead: 0,
    personalEvaluatedUnfenced: 0,
    personalEvaluatedFence: 0,
    personalEvaluatedAged: 0,
    personalEvaluatedStale: 0,
    personalEvaluatedBodiless: 0,
  };
}
