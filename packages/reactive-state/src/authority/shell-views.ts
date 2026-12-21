import {
  GATE_ACCEPT_HEADER,
  GATE_SHELL,
  type GateAnswer,
  type GateRequest,
  GENERATION_HEADER,
  NOT_A_SHELL,
  type RouteParams,
  type RouteRegistration,
  type ShellResumeAnswer,
  type ShellResumeRequest,
  type SiteShape,
} from '../routing.ts';
import { HTTP_FORBIDDEN, HTTP_UNAUTHORIZED } from '../status.ts';
import { AfterPages } from './after-pages.ts';
import { type ArtifactFit, fitOf } from './artifact-deployments.ts';
import { sessionTag } from './bindings.ts';
import { canonicalJson } from './canonical.ts';
import { AuthorityError, describeThrown, isAuthorityError, refusal } from './errors.ts';
import { CallTimeoutError } from './evaluation.ts';
import { frameOf } from './frames.ts';
import {
  CAPTURE_PASS,
  decidedBy,
  forbiddenAnswer,
  PASS,
  representationOf,
  respondedAnswer,
  unavailableAnswer,
} from './gate-answers.ts';
import type { Core, Session } from './model.ts';
import { completedView } from './parts.ts';
import { rootPropsOf, viewParamsOf } from './route-registry.ts';
import { type Entry, type EvaluationFault, partsOf } from './shared-entry.ts';
import { bytesOf } from './shared-generate.ts';
import type { SharedJobs } from './shared-jobs.ts';
import type { SharedStore, StoredArtifact } from './shared-store.ts';
import { type KeptShell, ReadShells, shellAnswerOf } from './shell-artifacts.ts';
import { admitted, resumeToken } from './shell-gate.ts';
import { tellShellFault } from './view-faults.ts';
import { type ShellClaims, shellOf } from './view-tokens.ts';
import type { DeferredView, Root } from './views.ts';

/**
 * The shells of the application's shell routes (`ShellRegistration`), as a gate answers them and a
 * resume completes them. They are views as `SharedViews` keeps every other — evaluated, dirtied by
 * a commit in its transaction, made again behind it, kept and let go of — of one artifact each, the
 * shell (`shell-artifacts.ts`); this is what is a shell's own of them.
 *
 * A visitor's request for a shell route's document is decided for the visitor first, at the
 * revision the queue holds: the route's guards and its root's own code, as a render of the route
 * runs them (`admitted`). A visitor they refuse is let through to the page — which renders the
 * refusal as it always did, for the request — or answered the generic 403 where a guard of the
 * route's middleware refused, and nothing of the shell is read for it, nor the view taken in. A
 * visitor they admit is answered the shell, where the view is current and its shell was made by
 * the request's deployment, with a token of the visitor's own for the resume; where it is not, the
 * request goes on to the page, which renders it for the request — never a shell of a view a commit
 * made dirty, nor one made of another deployment's page — and the shell is made behind it. Nothing
 * waits for a shell to be made: a request that finds none costs what the page costs, and no more.
 *
 * A resume is a request of its own, decided again: the token is the gate's, for the session that
 * presents it, of the route and the params the page renders, and the visitor is admitted again at
 * the revision the queue holds then. Where the view is still the generation the shell was of —
 * evaluated again first where a commit made it dirty, which keeps the generation where it shows the
 * same — the parts the shell left to come are rendered for the session at that revision, and framed
 * with the whole they complete. Otherwise the parts are not rendered: the shell is no more current
 * (`moved`), and the page renders the root again before it shows any part; or the visitor may see
 * the root no more (`denied`).
 */

export interface ShellViewsHost {
  readonly core: Core;
  readonly secret: string;
  readonly store: SharedStore;
  readonly jobs: SharedJobs;
  /** Runs `body` in the engine's queue. */
  readonly run: <T>(body: () => Promise<T> | T) => Promise<T>;
  /** Whether the authority knows a site to ask for a page of. */
  readonly knowsSite: () => boolean;
  /** The session `id` names, where it is active; none otherwise. */
  readonly session: (id: unknown) => Session | undefined;
  /** In the queue: the view of `key`, kept from now on; none where there is no room for it. */
  readonly observe: (
    key: string,
    route: RouteRegistration,
    params: RouteParams,
  ) => Entry | undefined;
  /** The view of `key` held now; none where none is. */
  readonly entry: (key: string) => Entry | undefined;
  /**
   * In the queue: `entry` evaluated at the revision the queue holds, and what follows of it —
   * within the allowance of what asks for it, where it says one (`deadline`): a resume's. `fault`
   * is told whether a fault it met needs no more telling (`EvaluationFault`).
   */
  readonly evaluate: (entry: Entry, fault: EvaluationFault, deadline?: number) => Promise<void>;
  /** How long work behind a navigation waits for its page to render, at most (`AfterPages`). */
  readonly pageWaitMs?: number | undefined;
}

/** A gate's question of a shell route, as the views read it. */
export interface ShellQuestion {
  readonly request: GateRequest;
  readonly route: RouteRegistration;
  readonly params: RouteParams;
  /** The view's key (`SharedViews.keyOf`). */
  readonly key: string;
  /** Whether the request is of the path the site renders the page at: what its shell is made of. */
  readonly spelled: boolean;
  /**
   * Where the site of the request's deployment serves its routes, where something said: what the
   * shell's capture is asked at, as a shared view's artifacts are; the build's site stands in.
   */
  readonly site: SiteShape | undefined;
  /** The session the request's cookie names, unread. */
  readonly session: unknown;
  /** Whether the visitor still waits for the answer, where its host can tell: always, unless said. */
  readonly alive?: (() => boolean) | undefined;
}

/**
 * How long a view evaluated again for a visitor of no session its gate let past is not again
 * (`#againForNone`): what no commit announces may flip the gate's answer as often as it likes, and
 * the queue's time is every request's.
 */
const NONE_AGAIN_MS = 60_000;
/**
 * How long a view that is no shell is left so before a navigation has it evaluated again
 * (`#againPrivate`): a capture its Function refused — a moment's fault among what it refuses — holds
 * it from a shell no longer, nor an evaluation that read what no commit announces.
 */
const PRIVATE_AGAIN_MS = 300_000;
/** The longest a view that is no shell is left so, found so again and again: a day. */
const MAX_PRIVATE_AGAIN_MS = 86_400_000;
/**
 * How long the gate's host waits for its answer (`GATE_TIMEOUT_MS` of the edge's gate), and a
 * resume's (`REQUEST_TIMEOUT_MS` of the client), by the authority's clock: what waited in the queue
 * past it has nobody to be decided for, nor rendered for.
 */
const GATE_HOST_WAIT_MS = 20_000;
const RESUME_HOST_WAIT_MS = 15_000;
/** How long work behind a navigation waits for its page to render, at most (`AfterPages`). */
const PAGE_WAIT_MS = 2000;

const DENIED: ShellResumeAnswer = Object.freeze({ kind: 'denied' });
const MOVED: ShellResumeAnswer = Object.freeze({ kind: 'moved' });

/**
 * Whether the view of `entry` moved past the shell `claims` name, as no evaluation brings back: of
 * another epoch, or generation, or of another deployment than the request's.
 */
function movedPast(entry: Entry, claims: ShellClaims, deployment: string | undefined): boolean {
  return (
    entry.epoch !== claims.epoch ||
    entry.generation !== claims.generation ||
    (deployment !== undefined && deployment !== claims.deployment)
  );
}

/** Whether `entry` is to be evaluated before anything is answered of it. */
function unsettled(entry: Entry): boolean {
  return entry.status === 'dirty' || entry.status === 'new';
}

/**
 * The claims of a resume's token, where it is one the gate handed for the route and the params the
 * page renders, of the build the authority runs: none of any other, which resumes nothing.
 */
function claimsOf(
  core: Core,
  secret: string,
  request: ShellResumeRequest,
): { readonly claims: ShellClaims; readonly route: RouteRegistration } | undefined {
  const claims = shellOf(secret, request.token, core.clock());
  if (claims?.route !== request.route || claims.build !== core.registry.buildId) {
    return undefined;
  }
  const route = core.routes.routes.get(claims.route);
  const params = route === undefined ? undefined : viewParamsOf(route, request.props);
  return params === undefined ||
    route?.shell === undefined ||
    canonicalJson(params) !== canonicalJson(claims.params)
    ? undefined
    : { claims, route };
}

export class ShellViews {
  readonly #host: ShellViewsHost;
  readonly #read = new ReadShells();
  /** When each view was last evaluated again for a visitor of no session (`#againForNone`). */
  readonly #againAt = new WeakMap<Entry, number>();
  /**
   * Of each view that is no shell, since when a navigation found it so, and how often it was
   * evaluated again since it was last a shell (`#againPrivate`).
   */
  readonly #privately = new WeakMap<
    Entry,
    { readonly since?: number; readonly tries: number; readonly generation: number }
  >();
  /** The bytes of each shell read (`#read`), counted once a shell rather than at each answer. */
  readonly #bytes = new WeakMap<KeptShell, number>();
  /** The work navigations leave behind them, held until their pages are rendered. */
  readonly #after: AfterPages;
  /** Of each view, the deployments a navigation left its shell to make for, held: one at a time. */
  readonly #moving = new WeakMap<Entry, Set<string>>();

  constructor(host: ShellViewsHost) {
    this.#host = host;
    this.#after = new AfterPages(host.pageWaitMs ?? PAGE_WAIT_MS);
  }

  /**
   * In the queue: `entry` evaluated where it is not settled — whether it settled. A fault of the
   * application's code leaves it unsettled, as a shared view's does (`SharedJobs.faulted`): the
   * request goes on to the page, which renders it as the fault lets it.
   */
  async #settled(entry: Entry, deadline?: number): Promise<boolean> {
    if (!unsettled(entry)) {
      return true;
    }
    const fault: EvaluationFault = { told: false };
    try {
      await this.#host.evaluate(entry, fault, deadline);
      return true;
    } catch (error) {
      tellShellFault(this.#host.core, entry.route.route, error, fault.told);
      return false;
    }
  }

  /**
   * `entry` evaluated behind the request — after its page (`AfterPages`) — and its shell made where
   * the authority knows a site, as the jobs make one (`SharedJobs.#make`): where it is still the view
   * its key holds. One let go of meanwhile, its key another view's since, asks for nothing, which
   * would hold the jobs of the key for a view they no more evaluate (`#again`).
   */
  #behind(entry: Entry): void {
    this.#after.later(entry.key, () => {
      if (this.#host.entry(entry.key) !== entry) {
        return;
      }
      if (this.#host.knowsSite()) {
        this.#host.jobs.kick(entry);
      } else {
        this.#host.jobs.evaluate(entry);
      }
    });
  }

  /**
   * `entry` evaluated again behind the request, where its gate let past a visitor of no session it
   * let none past as the view was evaluated — what no commit announces moved — and its shell
   * answered meanwhile as it was, to whoever its evaluation said: once a while at most
   * (`NONE_AGAIN_MS`), however often the gate's answer flips. Nothing a commit changed, nothing of
   * the view is withdrawn should the evaluation fault (`SharedJobs.faulted`).
   */
  #againForNone(entry: Entry): void {
    const now = this.#host.core.clock();
    const last = this.#againAt.get(entry);
    // A clock gone back since counts as the while gone by.
    if (last !== undefined && now >= last && now - last < NONE_AGAIN_MS) {
      return;
    }
    this.#againAt.set(entry, now);
    this.#again(entry, 'ready');
  }

  /**
   * `entry` evaluated again behind the request — after its page (`AfterPages`) — where it is still
   * the view its key holds, of `status`: asked for, as a navigation of it is, and an output other
   * than it was made behind it, as a commit's would be.
   */
  #again(entry: Entry, status: Entry['status']): void {
    this.#after.later(entry.key, () => {
      const fault: EvaluationFault = { told: false };
      void this.#host
        .run(async () => {
          if (this.#host.entry(entry.key) !== entry || entry.status !== status) {
            return;
          }
          // Asked for now, before a sweep reads when it was asked for last (`observe`).
          entry.observed = this.#host.core.clock();
          this.#host.observe(entry.key, entry.route, entry.params);
          await this.#host.evaluate(entry, fault);
          this.#moveOn(entry, 'pass');
        })
        .catch((error: unknown) => {
          tellShellFault(this.#host.core, entry.route.route, error, fault.told);
        });
    });
  }

  /**
   * `entry`, a view that is no shell, evaluated again behind a navigation once a navigation found it
   * so a while ago (`PRIVATE_AGAIN_MS`) — or at once, one a restarted authority took in so
   * (`takenIn`) — twice as long each time it is found so again since it was last a shell, a day at
   * most, a clock gone back since counting as the while gone by — and its shell made of it where it
   * is one now (`#again`).
   */
  #againPrivate(entry: Entry): void {
    const now = this.#host.core.clock();
    const known = this.#privately.get(entry);
    // A view that published a shell since it was found no shell — whether a navigation was answered
    // it or not — starts its backoff anew.
    const { generation } = entry;
    const { since, tries } = known?.generation === generation ? known : { tries: 0 };
    if (since === undefined) {
      this.#privately.set(entry, { generation, since: now, tries });
      return;
    }
    const wait = Math.min(PRIVATE_AGAIN_MS * 2 ** tries, MAX_PRIVATE_AGAIN_MS);
    if (now >= since && now - since < wait) {
      return;
    }
    this.#privately.set(entry, { generation, tries: tries + 1 });
    this.#again(entry, 'private');
  }

  /** The 503 of a navigation the gate decided nothing of in time (`shellTimeouts`), said. */
  #timedOut(request: GateRequest, route: string, why: string): GateAnswer {
    this.#host.core.metrics.shellTimeouts += 1;
    // eslint-disable-next-line no-console
    console.error(`The gate of ${route} answered 503: ${why}.`);
    return unavailableAnswer(request);
  }

  /** The request let through to its page, which renders it for the request: no shell to answer. */
  #fallback(): GateAnswer {
    this.#host.core.metrics.shellFallbacks += 1;
    return PASS;
  }

  /**
   * The shell of `entry` made, behind a request it could not answer (`fit`): its generation's, of
   * the request's deployment — none of another deployment's artifact made a moment ago (`pass`), nor
   * of one the store holds of the request's (`answer`) — or the generation pending, as the jobs make
   * one (`SharedJobs.#make`); none while the authority knows no site.
   */
  #moveOn(entry: Entry, fit: ArtifactFit): void {
    if (!this.#host.knowsSite()) {
      return;
    }
    if (entry.status !== 'ready') {
      this.#host.jobs.kick(entry);
    } else if (fit === 'make' || fit === 'remake') {
      this.#host.jobs.makeProfile(entry, 'shell');
    }
  }

  /**
   * The shell of `entry` made behind `request`, which it could not answer — after the request's page
   * (`AfterPages`), as the rest a navigation leaves behind it is, once of a deployment however many
   * navigations ask: where the view its key holds is still `entry`, decided, of the shell it needs
   * then (`fitOf`, which reads no shell's bytes).
   */
  #moveOnLater(entry: Entry, request: GateRequest): void {
    const deployment = request.deployment ?? '';
    const moving = this.#moving.get(entry) ?? new Set<string>();
    if (moving.has(deployment)) {
      return;
    }
    moving.add(deployment);
    this.#moving.set(entry, moving);
    this.#after.later(entry.key, () => {
      moving.delete(deployment);
      const { core, store } = this.#host;
      if (this.#host.entry(entry.key) !== entry || unsettled(entry)) {
        return;
      }
      const stamp =
        entry.status === 'ready' ? store.stampOf(entry.key, entry.generation, 'shell') : undefined;
      this.#moveOn(entry, fitOf(stamp, request, core.clock()));
    });
  }

  /**
   * The shell `artifact` keeps, as the gate answers `session`'s request with it; the request let
   * through to its page where the visitor's token would be too long to resume the shell with.
   */
  #answer(entry: Entry, artifact: StoredArtifact, session: Session | undefined): GateAnswer {
    const { core } = this.#host;
    const deferred = session === undefined ? entry.published?.deferred : undefined;
    // A visitor of no session the gate let past where it let none past as the shell was evaluated,
    // by what no commit announces: the parts asked nothing of one, and the view evaluated again.
    if (deferred?.noneUnasked === true) {
      this.#againForNone(entry);
      return this.#fallback();
    }
    // One whom the shell's parts refuse, as they refuse the whole page for one.
    if (deferred?.refusesNone === true) {
      return this.#fallback();
    }
    const shell = this.#read.of(artifact);
    const resume = resumeToken(core, session, {
      build: core.registry.buildId,
      capture: shell.capture,
      deployment: artifact.deployment,
      epoch: entry.epoch,
      generation: entry.generation,
      params: entry.params,
      parts: partsOf(entry.published) ?? [],
      route: entry.route.route,
      view: entry.key,
    });
    if (resume === undefined) {
      return this.#fallback();
    }
    this.#privately.delete(entry);
    core.metrics.shellHits += 1;
    const bytes = this.#bytes.get(shell) ?? bytesOf(shell.html) + bytesOf(shell.postponed);
    this.#bytes.set(shell, bytes);
    core.metrics.shellBytes += bytes;
    return {
      kind: 'shell',
      shell: shellAnswerOf(artifact, shell, { resume, route: entry.route.route }),
    };
  }

  /**
   * In the queue: what the gate answers the visitor of a document of a shell route (see above) — its
   * guards run within what its host still waits for (`remaining`), the queue let go then at most.
   */
  async #decide(question: ShellQuestion, remaining: number): Promise<GateAnswer> {
    const { key, params, request, route } = question;
    const { core, store } = this.#host;
    // A view that is no shell answers none, whoever asks: the page decides the request, as it would.
    if (this.#host.entry(key)?.status === 'private') {
      return this.#fallback();
    }
    const session = this.#host.session(question.session);
    // The allowance, of what its host still waits for at most.
    const deadline = performance.now() + Math.min(core.timeoutMs, remaining);
    let admission: Awaited<ReturnType<typeof admitted>>;
    try {
      admission = await admitted(core, route, params, { deadline, session });
    } catch (error) {
      // Guards that run past the allowance decide nothing in time: the 503 of a decision the
      // authority did not make in time, at once — not the page, whose render would run them past it
      // again, the queue held twice. Guards that fault decide nothing either: the page decides the
      // request as the fault lets it, as it decides one of a view that is no shell.
      if (error instanceof CallTimeoutError) {
        return this.#timedOut(request, route.route, error.message);
      }
      // eslint-disable-next-line no-console
      console.error(`The gate of ${route.route} failed to decide: ${describeThrown(error)}`);
      return this.#fallback();
    }
    if (admission.kind === 'refused') {
      // The root's own refusal is the page's to render, as it always was; a guard's of the route's
      // middleware, the generic 403 every refused request of the route is answered.
      return admission.by === undefined
        ? PASS
        : decidedBy(forbiddenAnswer(request), admission.by, true);
    }
    if (admission.kind === 'responded') {
      return decidedBy(respondedAnswer(admission.response, request), admission.by, false);
    }
    const entry = this.#host.observe(key, route, params);
    if (entry === undefined) {
      return this.#fallback();
    }
    entry.site = question.site ?? entry.site;
    if (unsettled(entry)) {
      // Nothing waits for a shell: a view no evaluation decided — new, or dirtied by a commit — is
      // evaluated behind the request, its shell made of it, and the request goes on to the page.
      this.#behind(entry);
      return this.#fallback();
    }
    const artifact =
      entry.status === 'ready' ? store.artifact(key, entry.generation, 'shell') : undefined;
    const fit = fitOf(artifact, request, core.clock());
    if (fit === 'answer' && artifact !== undefined && entry.status === 'ready') {
      return this.#answer(entry, artifact, session);
    }
    this.#moveOnLater(entry, request);
    return this.#fallback();
  }

  /**
   * In the queue: the parts the shell of `entry` left to come, rendered for `session` (see above),
   * where the shell `claims` name is still current; `moved` otherwise.
   */
  async #completed(
    claims: ShellClaims,
    session: Session | undefined,
    {
      deadline,
      deployment,
      read,
    }: {
      /** The resume's one allowance, which the visitor's admission took its part of. */
      readonly deadline: number;
      readonly deployment: string | undefined;
      readonly read: DeferredView['dependencies'];
    },
  ): Promise<ShellResumeAnswer> {
    const { core } = this.#host;
    const entry = this.#host.entry(claims.view);
    // A view a commit made dirty evaluated within the resume's allowance too: one for all of it —
    // but not one past its shell already, which no evaluation brings back.
    if (
      entry === undefined ||
      movedPast(entry, claims, deployment) ||
      !(await this.#settled(entry, deadline))
    ) {
      core.metrics.shellMoved += 1;
      return MOVED;
    }
    const deferred = entry.published?.deferred;
    if (
      deferred === undefined ||
      entry.status !== 'ready' ||
      entry.generation !== claims.generation ||
      entry.epoch !== claims.epoch ||
      (deployment !== undefined && deployment !== claims.deployment)
    ) {
      core.metrics.shellMoved += 1;
      return MOVED;
    }
    const root: Root = {
      component: entry.route.root,
      props: rootPropsOf(entry.route, entry.params),
    };
    // What the visitor was admitted by is read beside what the shell and its parts read: the
    // frame's subscription follows both, as a session's render of the root does.
    read.merge(deferred.dependencies);
    let completed: Awaited<ReturnType<typeof completedView>>;
    let told = false;
    try {
      completed = await completedView(core, session, root, {
        ...deferred,
        deadline,
        dependencies: read,
        faulted: (reported) => {
          told = reported;
        },
      });
    } catch (error) {
      // Parts that refuse a visitor of no session refuse the whole page for one: the root hidden.
      if (error instanceof AuthorityError && error.status === HTTP_UNAUTHORIZED) {
        core.metrics.shellDenied += 1;
        return DENIED;
      }
      // Parts the allowance cut short: the page renders the root for the visitor itself.
      if (error instanceof CallTimeoutError) {
        core.metrics.shellMoved += 1;
        return MOVED;
      }
      // A fault of a part's code, told where it is met as a render's is: the resume answers it.
      if (!isAuthorityError(error)) {
        core.report(error, { component: root.component, kind: 'render' }, undefined, told);
      }
      throw error;
    }
    const { parts, view } = completed;
    return {
      frame: { ...frameOf(core, session, root, view), shell: entry.key },
      kind: 'parts',
      parts,
    };
  }

  /**
   * A request for a shell route's page, as its gate decides it: the shell's own request for its
   * generation let through to be captured; a document its host says takes a shell
   * (`GATE_ACCEPT_HEADER`), decided for the visitor (see above); any other — a `HEAD`, the router's
   * payload, a prefetch, the page at another spelling, a request the edge composes no document for
   * — let through to the page, which decides it for the request itself, as the fifth version's did.
   */
  async gate(question: ShellQuestion): Promise<GateAnswer> {
    const { key, request, spelled } = question;
    const { core, jobs } = this.#host;
    const generation = request.headers[GENERATION_HEADER];
    if (generation !== undefined && jobs.asks.passes(generation, key, core.clock())) {
      return CAPTURE_PASS;
    }
    // A shell is decided for a request its host says takes one alone: a browser's navigation the
    // edge composes a document for, at the spelling the shell is of. Any other goes to the page.
    const accepts = request.headers[GATE_ACCEPT_HEADER] === GATE_SHELL;
    if (!accepts || !spelled || representationOf(request) !== 'document') {
      return PASS;
    }
    // A view that is no shell answers none: the page decides the request, with no wait in the queue
    // for an answer that needs nothing of it — read as it stands, where one a moment old only lets
    // the request through to the page, which is never wrong — and has it evaluated again a while on.
    const known = this.#host.entry(key);
    if (known?.status === 'private') {
      // Asked for, as a sweep and the room the views take read it — kept by the store as the view
      // is evaluated again (`#againPrivate`) — and captured, where it is a shell by then, where the
      // site of the request's deployment serves its page, as a decision keeps it (`#decide`).
      known.observed = core.clock();
      known.site = question.site ?? known.site;
      this.#againPrivate(known);
      return this.#fallback();
    }
    // How long it waits its turn, by a clock no setting of the time of day moves back.
    const asked = core.monotonic();
    return this.#host.run(async () => {
      if (question.alive?.() === false) {
        return this.#timedOut(request, question.route.route, 'its visitor left before its turn');
      }
      const waited = core.monotonic() - asked;
      return waited > GATE_HOST_WAIT_MS
        ? this.#timedOut(
            request,
            question.route.route,
            `it waited ${String(waited)} ms to be decided`,
          )
        : this.#decide(question, GATE_HOST_WAIT_MS - waited);
    });
  }

  /**
   * `entry`, a view that is no shell a restarted authority took in (`SharedViews.load`): evaluated
   * again behind its first navigation (`#againPrivate`) — since when it was no shell is not known, and
   * a fault of a moment may have made it so, which nothing else would have it evaluated again of.
   */
  takenIn(entry: Entry): void {
    const since = this.#host.core.clock() - PRIVATE_AGAIN_MS;
    this.#privately.set(entry, { generation: entry.generation, since, tries: 0 });
  }

  /** A page of the view `key` rendered: what navigations left behind them, done now (`AfterPages`). */
  pageRendered(key: string): void {
    this.#after.rendered(key);
  }

  /** Nothing a navigation left behind it done any more: the authority closes. */
  stop(): void {
    this.#after.stop();
  }

  /**
   * A shell's resume, for the session `id` names (see above): its parts and the frame of the whole
   * they complete; `moved` or `denied`; refused (403) where the token is no shell's the gate answered
   * for the route and the params the page renders.
   */
  async resume(
    request: ShellResumeRequest,
    id: unknown,
    alive?: () => boolean,
  ): Promise<ShellResumeAnswer> {
    const { core, secret } = this.#host;
    const resumed = claimsOf(core, secret, request);
    if (resumed === undefined) {
      core.metrics.shellRefusals += 1;
      throw refusal(HTTP_FORBIDDEN, NOT_A_SHELL, 'The resume names no shell the gate answered.');
    }
    const { claims, route } = resumed;
    const asked = core.monotonic();
    return this.#host.run(async () => {
      core.metrics.shellResumes += 1;
      // A visitor who left, or whose host gave up, as the resume waited its turn — by a clock no
      // setting of the time of day moves back: nobody to render the parts for, nor to admit.
      const waited = core.monotonic() - asked;
      if (alive?.() === false || waited > RESUME_HOST_WAIT_MS) {
        core.metrics.shellMoved += 1;
        return MOVED;
      }
      const session = this.#host.session(id);
      const tag = session === undefined ? '' : sessionTag(secret, session.id);
      // One allowance for the visitor's admission and the parts together, of what its host still
      // waits for at most: the queue waits on both.
      const deadline = performance.now() + Math.min(core.timeoutMs, RESUME_HOST_WAIT_MS - waited);
      let admission: Awaited<ReturnType<typeof admitted>> | undefined;
      try {
        admission =
          tag === claims.session
            ? await admitted(core, route, claims.params, { deadline, session })
            : undefined;
      } catch (error) {
        // The allowance cut the visitor's admission short: the page renders the root for them.
        if (error instanceof CallTimeoutError) {
          core.metrics.shellMoved += 1;
          return MOVED;
        }
        throw error;
      }
      if (admission?.kind !== 'admitted') {
        core.metrics.shellDenied += 1;
        return DENIED;
      }
      return this.#completed(claims, session, {
        deadline,
        deployment: request.deployment,
        read: admission.dependencies,
      });
    });
  }
}
