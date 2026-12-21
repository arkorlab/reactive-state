import { randomBytes } from 'node:crypto';

import {
  type ComponentProgram,
  type FieldReceipt,
  type OperationReceipt,
  type RenderResult,
} from '../program.ts';
import type {
  GateAnswer,
  GuardAnswer,
  SharedRenderAnswer,
  ShellResumeAnswer,
  SiteShape,
} from '../routing.ts';
import { type DatabaseDefinition, definitionOf } from '../server/schema.ts';
import { watchUntracked } from '../server/untracked.ts';
import { HTTP_NOT_FOUND, UNKNOWN_COMPONENT } from '../status.ts';
import { signedForSession } from './bindings.ts';
import { ChildStore } from './child-store.ts';
import { Committer } from './commits.ts';
import { Database } from './database.ts';
import { Diagnostics, personalCountsOf } from './diagnostics.ts';
import { activeSession } from './engine-refusals.ts';
import { operationOf, type Writing, writeOf } from './engine-writes.ts';
import { reporterOf } from './error-hook.ts';
import { buildMismatch, refusal, signInFirst } from './errors.ts';
import { clocksOf, timeoutOf } from './evaluation.ts';
import { externalTailOf } from './external-engine.ts';
import { type ExternalTail, pollIntervalOf } from './external-tail.ts';
import { storesOf } from './external.ts';
import { type Following, followingOf } from './frame-following.ts';
import { resultOf } from './frames.ts';
import { HOLD, type Holding } from './holds.ts';
import { Memo } from './memo.ts';
import {
  type Asked,
  type AuthorityEngineOptions,
  type CommitListener,
  type Core,
  type Metrics,
  metricsAtStart,
  type Session,
  type Stats,
  type Watched,
} from './model.ts';
import { NoticeCounts } from './notice-counts.ts';
import { OperationFlights } from './operation-flights.ts';
import { answering, Deferrer, HOST, type Hosting, writesOf } from './parts.ts';
import { expiredUser, type Keeping, keptAnswer, keptRender } from './personal-answer.ts';
import { PUMP, type Pumping, TAIL } from './personal-jobs.ts';
import { keepingOf } from './personal-keeping.ts';
import { noticing } from './personal-notices.ts';
import { operationNames, type Registry, registryOf } from './programs.ts';
import { propertyProjectionOf } from './property-projection.ts';
import { Queue } from './queue.ts';
import { expiredReaderOf, rootOf, viewRequestOf } from './requests.ts';
import { guardedRouteOf, guardRequestOf, routeGuards } from './route-guards.ts';
import { routeRegistryOf } from './route-registry.ts';
import { clockOf, endedResource, Sessions } from './sessions.ts';
import { SharedChildren } from './shared-children.ts';
import type { SharedFollowing } from './shared-following.ts';
import type { SiteFetch } from './shared-generate.ts';
import { gateRequestOf, sharedRequestOf, shellResumeRequestOf } from './shared-requests.ts';
import { SharedStore } from './shared-store.ts';
import { SharedViews } from './shared-views.ts';
import { StreamAdmission } from './stream-admission.ts';
import { viewedOf, watchedOf } from './subscription-renders.ts';
import { Tables } from './tables.ts';
import { type Root, statusView } from './views.ts';

/**
 * The authority: one SQLite database (`SqlDriver`: Node's on a developer's machine, a Durable
 * Object's on Cloudflare) holding its sessions, receipts and views — the application's tables are
 * its own database's, whose change logs it follows — and one queue every call joins, with nothing
 * else of the authority's inside one. A call that runs the application's code — a page's render, a
 * write's replay of the components along its binding's path — holds the queue while it awaits that
 * code, so every component of a page reads one snapshot, and a write's last read and its commit run
 * with nothing between them.
 *
 * One kind of call leaves it while it waits: a server operation runs apart from it
 * (`OperationFlights`), entering it to begin and to end, so that a page's render does not wait for
 * the application's own database to answer it.
 *
 * Only the statements that write are in a transaction; the reads before them are not, and need not
 * be. On a developer's machine nothing else writes the file, nor anything else what the engine keeps
 * in a Durable Object's storage.
 */

/** The bytes of the id of this authority's life (`Core['boot']`). */
const BOOT_BYTES = 32;

// Before the authority’s caller loads its application modules.
watchUntracked();

export class AuthorityEngine {
  readonly #db: Database;
  readonly #commits: Committer;
  readonly #sessions: Sessions;
  readonly #definition: DatabaseDefinition;
  readonly #registry: Registry;
  readonly #projection: ReturnType<typeof propertyProjectionOf>;
  readonly #tables: Tables;
  readonly #memo: Memo;
  readonly #clock: () => number;
  readonly #secret: string;
  readonly #listeners = new Set<CommitListener>();
  /** The event streams held open, by session: where a stream is admitted before it renders. */
  readonly #streams = new StreamAdmission();
  readonly #metrics: Metrics = metricsAtStart();
  readonly #evaluatedBy = new Map<string, number>();
  readonly #diagnostics: Diagnostics;
  readonly #core: Core;
  readonly #shared: SharedViews;
  readonly #children: SharedChildren;
  readonly #parts: Deferrer;
  /**
   * How a call that answers before its turn is over runs, whether its turn wrote, and what its host
   * does for the rest of its turn: the host's, under `HOST`, where it does anything.
   */
  readonly #turns: Parameters<typeof answering>[0];
  /** What follows the change logs of the stores the external tables are read through. */
  readonly #tail: ExternalTail;
  /** Whether any table is read through a store, whose log an operation may have written to. */
  readonly #external: boolean;
  /**
   * The runs of server operations apart from the queue: every table is the application's own, or
   * there is none, so an operation writes none of the authority's.
   */
  readonly #operations: OperationFlights;
  /** What the engine's writes are made with (`engine-writes.ts`). */
  readonly #writing: Writing;
  /** The user's views of roots the authority keeps, and what a kept render is answered with. */
  readonly #keeping: Keeping;
  /** The one queue every call joins; after each turn, the logs' reads and the report are due. */
  readonly #queue = new Queue(() => {
    this.#tail.refreshLater();
    this.#diagnostics.report();
    this.#metrics.memoEvictions += this.#memo.turnEnded();
  });
  /** How the authority asks its site for a page: the host's, once it knows the site. */
  #site: SiteFetch | undefined;
  /** The authority's closing, once begun: what every `close()` answers. */
  #closing: Promise<void> | undefined;

  /**
   * A stream's hold on external logs, and the host's immediate and scheduled reads — the alarm's
   * turn, which wakes the pump of personal views as well (`PersonalJobs.woken`), and the retry of a
   * mark of their rows that could not be written (`PersonalTrust.woken`).
   */
  readonly following = (): (() => void) => this.#tail.follow();
  readonly poke = (): Promise<void> => this.#tail.read();
  readonly pollExternal = async (): Promise<void> => {
    this.#keeping.trust.woken();
    await Promise.all([this.#tail.run(), this.#keeping.jobs.woken()]);
  };

  constructor(options: AuthorityEngineOptions) {
    // What the authority is given is checked before its database is opened, which a program or a
    // declaration it refuses leaves as it was.
    this.#registry = registryOf(options);
    this.#projection = propertyProjectionOf(options.programs);
    const routes = routeRegistryOf(options, this.#registry);
    this.#definition = definitionOf(options.database);
    const stores = storesOf(this.#definition);
    this.#external = stores.size > 0;
    this.#operations = new OperationFlights((body) => this.#run(body));
    const externalPollMs = pollIntervalOf(options.externalPollMs);
    this.#clock = clockOf(this, options.clock);
    this.#memo = new Memo(this.#clock);
    // Of the personal views' counts too; a report of what is counted outside the queue — a kept
    // answer, an idle read — is left to a call under way, and kept past the answer by the host.
    this.#diagnostics = new Diagnostics(this.#clock, options.diagnosticsEveryMs, {
      busy: () => this.#queue.busy,
      keep: options.externalHost?.keep,
      personal: () => personalCountsOf(this.#metrics, this.#keeping.personal.size),
    });
    const timeoutMs = timeoutOf(options.timeoutMs);
    // Every write of the engine's counted, for a turn to tell whether it wrote (`answering`).
    const { sql, writes } = writesOf(options.sql);
    this.#db = new Database(sql);
    // Each asserted session resolved is a contact of its user's, whose views the pump renders sooner.
    this.#sessions = new Sessions(this.#db, this.#clock, options.sessions, (user) => {
      this.#keeping.jobs.seen(user);
    });
    this.#secret = this.#db.bindingSecret();
    this.#tables = new Tables(this.#definition);
    this.#children = new SharedChildren(() => this.#core, new ChildStore(sql, this.#clock));
    this.#parts = new Deferrer(() => this.#core, (options as Partial<Holding>)[HOLD]);
    this.#turns = {
      host: (options as Partial<Hosting>)[HOST],
      run: async (turn) => this.#run(turn),
      writes,
    };
    this.#core = {
      boot: randomBytes(BOOT_BYTES).toString('base64url'),
      children: this.#children,
      ...clocksOf(options, this.#clock),
      commit: (commit) => this.#commits.commit(commit),
      db: this.#db,
      definition: this.#definition,
      diagnostics: this.#diagnostics,
      evaluatedBy: this.#evaluatedBy,
      memo: this.#memo,
      metrics: this.#metrics,
      noticeCounts: new NoticeCounts(),
      registry: this.#registry,
      report: reporterOf(options.onError),
      routes,
      secret: this.#secret,
      current: (session) => {
        const current = this.#sessions.current(session);
        if (current === undefined) {
          throw signInFirst();
        }
        return current;
      },
      session: (id) => activeSession(this.#sessions, id),
      sweep: () => {
        this.#sessions.sweep();
      },
      tables: this.#tables,
      timeoutMs,
    };
    this.#shared = new SharedViews({
      core: this.#core,
      gateWaitMs: options.gateWaitMs,
      pageWaitMs: options.pageWaitMs,
      renderSession: async (route, props, session, asked) =>
        this.#routeRender({ component: route.root, props }, session, asked),
      run: (body) => this.#run(body),
      secret: this.#secret,
      session: (id) => this.#sessions.resolve(id),
      site: () => this.#site,
      store: new SharedStore(sql),
    });
    this.#shared.load();
    const pumping = options as Partial<Pumping>;
    const timers = pumping[PUMP];
    this.#tail = externalTailOf({
      children: this.#children,
      clock: this.#clock,
      everyMs: externalPollMs,
      host: options.externalHost,
      // While nothing retains a store, a kept view of a user seen within the day keeps it read.
      idle: () => this.#keeping.jobs.following(),
      idled: (changed) => {
        this.#metrics.personalIdleReads += 1;
        if (changed) this.#metrics.personalIdleChanges += 1;
        this.#diagnostics.outside();
      },
      readTimeoutMs: timeoutMs,
      report: this.#core.report,
      // What a store's log says changed is announced as a commit is, and writes none of its records.
      ingest: async (rows) => {
        await this.#run(() => {
          this.#commits.commit({ kind: 'state', rows });
        });
      },
      memo: this.#memo,
      shared: this.#shared,
      stores,
      tables: this.#definition.tables,
      timers: pumping[TAIL] ?? timers,
      warm: () => this.#keeping.personal.warm(),
    });
    // Once the authority's database is open; held to the logs for two of their intervals, and
    // evaluated behind their marks in the queue, the host's alarm a backstop.
    this.#keeping = keepingOf(this.#core, {
      children: this.#children,
      external: new Set(stores.keys()),
      freshForMs: 2 * externalPollMs,
      host: options.externalHost,
      queue: this.#queue,
      sql,
      tail: this.#tail,
      timers,
      view: async (session, root) => this.#parts.view(session, root, {}),
    });
    // Where each stream of a user's registers for the notices of the user's views (`listenedOf`).
    noticing(this, this.#keeping.notices, (id) => this.#sessions.resolve(id));
    this.#commits = new Committer({
      children: this.#children,
      db: this.#db,
      listeners: this.#listeners,
      memo: this.#memo,
      metrics: this.#metrics,
      personal: this.#keeping.personal,
      report: this.#core.report,
      sessions: this.#sessions,
      shared: this.#shared,
    });
    this.#writing = {
      core: this.#core,
      external: this.#external,
      fresh: this.#keeping.fresh,
      operations: this.#operations,
      tail: this.#tail,
    };
    this.#tail.refreshLater();
  }

  /**
   * Runs `body` after everything queued before it, and before anything queued after it: the queue's
   * own answer, of no promise of its own around it, which would settle a turn later.
   */
  #run<T>(body: () => Promise<T> | T): Promise<T> {
    return this.#queue.run(body);
  }

  /** What closing does, once. */
  async #shutdown(): Promise<void> {
    // What the shared views have under way — a request of the site above all — is let go of first,
    // and what is queued then is let finish: nothing of either outlives the authority. No store's
    // log is read after.
    this.#operations.refuse();
    this.#tail.stop();
    // Nor is a personal view evaluated after, nor its rows written again: a turn of the pump's
    // under way is the queue's.
    this.#keeping.jobs.stop();
    this.#keeping.trust.stop();
    await this.#shared.stop();
    await this.#queue.drained();
    // Off-queue calls finalize their outcomes in the queue, which is drained again below.
    await this.#operations.settled();
    await this.#queue.drained();
    this.#queue.close();
    this.#db.close();
    this.#listeners.clear();
    this.#keeping.notices.clear();
  }

  /** Who follows a frame's subscription, and its claims (`followingOf`). */
  #following(sessionId: unknown, subscription: unknown): Following {
    const session = this.#sessions.resolve(sessionId);
    return followingOf(this.#secret, this.#registry.buildId, session, subscription);
  }

  /**
   * A route's root of the props its page gave it, rendered for the request's session — or for none,
   * as a route's page renders it for a visitor of none — guards first, of the params the props give
   * them (`guardedBy`).
   */
  async #routeRender(
    root: Root,
    session: Session | undefined,
    asked: Asked = {},
  ): Promise<RenderResult> {
    return resultOf(this.#core, session, root, await this.#parts.view(session, root, asked));
  }

  /** Only the host using the compile's certified consumers may receive their narrowed props. */
  #outgoing(projection: string | undefined): ReturnType<typeof propertyProjectionOf> {
    return projection === this.#registry.buildId ? this.#projection : undefined;
  }

  /** The build the authority runs: every program's, and the one each request must name. */
  get buildId(): string {
    return this.#registry.buildId;
  }

  /**
   * Every component's program the authority runs, by its id: a copy, which whoever holds it may
   * change without changing what the authority runs.
   */
  get programs(): ReadonlyMap<string, ComponentProgram> {
    return new Map(this.#registry.programs);
  }

  /** The functions each server operation module exports, by the module's id, in name order. */
  get operations(): ReadonlyMap<string, readonly string[]> {
    return operationNames(this.#registry);
  }

  /** Announces each commit to `listener` until the returned function is called. */
  onCommit(listener: CommitListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Takes a place for an event stream of the session, before the stream renders or listens: the
   * function answered gives the place back, once, when the stream ends however it ends. Refused
   * with 429 `TOO_MANY_STREAMS` where the session, its user, or the authority holds as many as it
   * may. Only an asserted session is counted by its user, whom the application's server vouches
   * for: a demo session's is whichever of the demo's users its visitor chose.
   */
  admitStream(sessionId: unknown): () => void {
    const session = activeSession(this.#sessions, sessionId);
    const user = session.key === undefined ? undefined : session.userId;
    return this.#streams.admit(session.key ?? session.id, user);
  }

  revision(): number {
    return this.#db.revision();
  }

  async login(userId: unknown): Promise<{ readonly sessionId: string; readonly userId: string }> {
    return this.#run(() => this.#sessions.login(userId));
  }

  async session(id: unknown): Promise<Session> {
    return this.#run(() => activeSession(this.#sessions, id));
  }

  /**
   * How long the session a stream follows `subscription` for has before its stream is opened again,
   * by the authority's clock: until it expires, and an asserted session five minutes at most, before
   * its page asks the application again. A visitor of none — whose request names no active session
   * — follows a day; a session that ended since the stream's render is refused (401), as its render
   * would be now (`#following`).
   */
  async expiresIn(id: unknown, subscription: unknown): Promise<number> {
    return this.#run(() => this.#sessions.expiresIn(this.#following(id, subscription).session));
  }

  /**
   * Whether a stream of `subscription` takes a visitor of none's place as it opens: any but a
   * subscription this authority signed for a session, read of the token alone, before the stream's
   * render checks whose it is and whether it still lasts (`#following`).
   */
  countsAsVisitor(subscription: string): boolean {
    return !signedForSession(this.#secret, subscription);
  }

  async logout(id: unknown): Promise<void> {
    await this.#run(() => {
      const session = activeSession(this.#sessions, id);
      // The session's resource says, in this commit's event, that it ended.
      this.#commits.commit({
        kind: 'session',
        resources: [endedResource(session)],
        rows: [],
        with: this.#sessions.ending(session),
      });
    });
  }

  /**
   * Ends every session the application's server asserted under `key`, for good — its sign-out — and
   * each stream of one, which the commit's resource says. A key no session was asserted under is
   * ended all the same, so that none ever is.
   */
  async endSession(key: unknown): Promise<void> {
    const { resource, with: ending } = this.#sessions.keyEnd(key);
    await this.#run(() => {
      this.#commits.commit({ kind: 'session', resources: [resource], rows: [], with: ending });
    });
  }

  /**
   * A page's root (`{ component, props, build }`) and every reactive component its tree renders,
   * rendered for the session at one revision: the tree and the frame it is shown at. A session
   * that may not see the root is answered with the root's status, an empty tree and a frame all
   * the same; a component the authority does not run is not found, and a root of another build is
   * refused (409). Asked to defer (`defer`), it answers without the parts inside a `<Suspense>`
   * the memo holds nothing of for the session, and renders them in the same turn, after the answer
   * (`RenderResult.parts`). A render that may be answered of what the authority keeps (`kept`), and
   * does not ask to defer, is answered of the user's view as the request comes, where the view is
   * ready — of one that read a table through a store, once the logs were read where it asks it —
   * and is kept as it is evaluated otherwise (`personal-answer.ts`).
   */
  async render(sessionId: unknown, request: unknown): Promise<RenderResult> {
    const root = rootOf(request);
    if (!this.#registry.programs.has(root.component)) {
      throw refusal(HTTP_NOT_FOUND, UNKNOWN_COMPONENT, 'There is no such component.');
    }
    if (root.build !== this.#registry.buildId) {
      throw buildMismatch();
    }
    // The root alone, as each binding and subscription names it: its build and its asking aside.
    const { component, defer, props } = root;
    const named = { component, props };
    // Of the session the request names, resolved as it is answered; never once the authority is
    // closing, which may begin as the logs are read.
    const presented = defer === true || this.#closing !== undefined ? undefined : root.kept;
    const resolve = () =>
      this.#closing === undefined ? this.#sessions.resolve(sessionId) : undefined;
    const answered =
      presented === undefined
        ? undefined
        : await keptAnswer(this.#keeping, resolve, named, presented);
    const outgoing = this.#outgoing(root.projection);
    if (answered !== undefined) {
      // Outside the queue, which no call's end reports of: the report asks for itself, where due.
      this.#diagnostics.outside();
      return outgoing?.(answered) ?? answered;
    }
    const answer = answering(this.#turns, async (later) => {
      const session = this.#sessions.resolve(sessionId);
      if (session === undefined) {
        return resultOf(this.#core, session, named, {
          view: statusView(this.#core, 'unauthenticated'),
        });
      }
      if (presented !== undefined) {
        return keptRender(this.#keeping, session, named, { later, presented });
      }
      const deferring = { defer: defer === true, later };
      const rendered = await this.#parts.view(session, named, { deferring });
      return resultOf(this.#core, session, named, rendered);
    });
    return outgoing === undefined ? answer : outgoing(await answer);
  }

  /**
   * A route's root as the route's page renders it (`SharedRenderRequest`): the shared view every
   * visitor is answered with — the generation the authority asked the page for, where the request
   * carries its token — or the session's render, for a route whose render is the request's and for
   * props that are no view's: another page's render of the root, with props of its own.
   */
  async renderShared(sessionId: unknown, request: unknown): Promise<SharedRenderAnswer> {
    const shared = sharedRequestOf(request);
    if (shared.build !== this.#registry.buildId) {
      throw buildMismatch();
    }
    const running = answering(this.#turns, async (later) => {
      // A session's render may defer parts, where the request asks it to; no shared view's does.
      return this.#shared.render(shared, this.#sessions.resolve(sessionId), {
        admission: shared.admission,
        deferring: { defer: shared.defer === true, later },
      });
    });
    const outgoing = this.#outgoing(shared.projection);
    if (outgoing === undefined) return running;
    const answer = await running;
    if (answer.kind !== 'session') return answer;
    const result = outgoing(answer.result);
    return result === answer.result ? answer : { ...answer, result };
  }

  /**
   * A route's gate's answer to a request for its page (`GateRequest`), of the session the request
   * names, where it names one: whose shell route's guards decide whether it is answered a shell.
   */
  async gate(request: unknown, sessionId?: unknown, alive?: () => boolean): Promise<GateAnswer> {
    return this.#shared.gate(gateRequestOf(request), sessionId, alive);
  }

  /**
   * A shell's resume (`ShellResumeRequest`), for the session the request names: the parts the shell
   * left to come, and the frame of the whole they complete; or that the shell is no more current, or
   * the visitor may see the root no more (`ShellResumeAnswer`). A root of another build is refused
   * (409), and a token that is no shell's the gate answered (403).
   */
  async shellResume(
    sessionId: unknown,
    request: unknown,
    alive?: () => boolean,
  ): Promise<ShellResumeAnswer> {
    const resume = shellResumeRequestOf(request);
    if (resume.build !== this.#registry.buildId) throw buildMismatch();
    return this.#shared.resume(resume, sessionId, alive);
  }

  /**
   * A route's guards, run for the session — or for none — as a render of the route's root runs
   * them, of the params the authority reads of the URL (`GuardRequest`): what the delivery route
   * asks before it asks for a page of the request's, for the response a guard answers itself, which
   * no render carries. A route it does not know is not found, and a URL not of the route refused.
   */
  async guardRoute(sessionId: unknown, request: unknown): Promise<GuardAnswer> {
    const routed = guardedRouteOf(this.#core, guardRequestOf(request));
    return this.#run(async () =>
      routeGuards(this.#core, this.#sessions.resolve(sessionId), routed),
    );
  }

  /**
   * A shared view's event stream, for the page that holds `token`: what it missed, and each event
   * from now on, until `listen`'s answer is called.
   */
  async followShared(token: unknown): Promise<SharedFollowing> {
    return this.#run(() => this.#shared.follow(token));
  }

  /** A shared stream's HEAD token, checked without observing, evaluating or following its view. */
  async checkShared(token: unknown): Promise<void> {
    await this.#run(() => {
      this.#shared.check(token);
    });
  }

  /**
   * How the authority asks its site for a page, from now on: what makes a view's artifacts — and,
   * where the host knows it of the build it serves, where the site serves its routes (`SiteShape`),
   * which a route's gate reads a request's path by from the first request on.
   */
  site(fetchSite: SiteFetch | undefined, shape?: SiteShape): void {
    this.#site = fetchSite;
    if (shape !== undefined) {
      this.#shared.told(shape);
    }
  }

  /**
   * The root a frame's signed subscription names, rendered again for the session that presents it,
   * for the view its page shows (`ViewRequest`): each part the request names with the sites it
   * names, with the inputs it sends, and every other part as the subscription names it, or at first,
   * at one revision, as `render` renders the root, and a subscription that follows the view. A view
   * the root's parts do not read is refused (400).
   */
  async view(sessionId: unknown, request: unknown): Promise<RenderResult> {
    const { projection, subscription, view } = viewRequestOf(request);
    const rendered = this.#run(async () =>
      viewedOf(this.#core, this.#following(sessionId, subscription), view),
    );
    const outgoing = this.#outgoing(projection);
    return outgoing === undefined ? rendered : outgoing(await rendered);
  }

  /**
   * One write to a field, as a page's setter sends it (`FieldOperation`). A resend under its
   * operation id answers the first one's receipt without writing again, once the binding's path
   * says the session may still write it; an id sent again for another write is refused.
   */
  async update(sessionId: unknown, request: unknown): Promise<FieldReceipt> {
    return writeOf(this.#writing, sessionId, request);
  }

  /**
   * One server operation (`OperationCall`), run once however often it is sent under one operation
   * id: a resend answers the first one's receipt, or its refusal.
   */
  async operate(sessionId: unknown, request: unknown): Promise<OperationReceipt> {
    return operationOf(this.#writing, sessionId, request);
  }

  /**
   * Marks every kept view of a reader's user dirty — of the session it names (`{ session }`), or of
   * the user the application's server names (`{ user }`) — so that each is evaluated as it is next
   * rendered: what the application's server asks where it changed what the user may see, or wrote
   * the user's data itself, before it expires what its deployment's cache keeps — lets the memo go
   * of the user's renderings, which an evaluation would take otherwise, and holds the user's next
   * kept renders to a read of the stores' logs begun after now (`expiredUser`). Outside the queue,
   * at once, as a commit's mark is; of a session that names none, it does nothing.
   */
  expireKept(reader: unknown): void {
    const named = expiredReaderOf(reader);
    if ('user' in named) {
      expiredUser(this.#keeping, named.user);
      return;
    }
    const session = this.#sessions.resolve(named.session);
    if (session?.key !== undefined) expiredUser(this.#keeping, session.userId);
  }

  /**
   * The root a subscription follows, rendered for the session that presents it, for its event
   * stream: what it shows, and what a commit must change for it to show anything else.
   */
  async watch(sessionId: unknown, subscription: unknown): Promise<Watched> {
    return this.#run(async () =>
      watchedOf(this.#core, this.#following(sessionId, subscription), this.#keeping),
    );
  }

  async stats(): Promise<Stats> {
    return this.#run(() => {
      return {
        ...this.#metrics,
        buildId: this.#registry.buildId,
        evaluationsByComponent: Object.fromEntries(
          [...this.#evaluatedBy].toSorted(([a], [b]) => (a < b ? -1 : Number(a > b))),
        ),
        follow: this.#diagnostics.stats,
        memoEntries: this.#memo.size,
        operations: this.#db.operationCount(),
        personalViews: this.#keeping.personal.size,
        revision: this.#db.revision(),
        sharedStreams: this.#shared.streams,
        sharedViews: this.#shared.size,
      };
    });
  }

  /** Closes the authority after pending call outcomes. Every caller waits for the same shutdown. */
  async close(): Promise<void> {
    this.#closing ??= this.#shutdown();
    return this.#closing;
  }
}
