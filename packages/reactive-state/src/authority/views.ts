import type { Json, View as PageView, RenderStatus } from '../program.ts';
import { ownValueOf, type RouteParams, type RouteRegistration } from '../routing.ts';
import type { TableRead } from '../server/context.ts';
import { HTTP_UNAUTHORIZED } from '../status.ts';
import { type Assembler, type Assembly, assemble } from './assemble.ts';
import { type BindingClaims, signBinding } from './bindings.ts';
import { digest } from './canonical.ts';
import { Deferral, type DeferredPart } from './deferral.ts';
import { Dependencies } from './dependencies.ts';
import { AuthorityError, isAuthorityError, refusal } from './errors.ts';
import { Call, type Scope } from './evaluation.ts';
import { admittedGuard, type InitialGuardAdmission } from './guard-admissions.ts';
import { guardsOf, runGuards } from './guards.ts';
import type { MemoUse } from './memo.ts';
import type { Core, Session } from './model.ts';
import { renderRoot } from './render.ts';
import type { Deferring, Renderer } from './renderer.ts';
import { fillSites } from './sites.ts';
import type { SkeletonInstance } from './skeleton.ts';

/**
 * A session's render of a page's root, in one call of the application's code: the root's status
 * for the session, the tree and its fields' values where it rendered — each dynamic site rendered
 * for the page's view — a digest of what it shows, the view it shows, everything it read, and what
 * of it no commit announces the change of, which times it. A page's frame is made of it, and so is
 * each check of an event stream.
 */

/** How long a binding lasts: as long as a session does, a day. */
const BINDING_TTL_MS = 86_400_000;

/** A page's root: the component, and the props the page renders it with. */
export interface Root {
  readonly component: string;
  readonly props: Readonly<Record<string, Json>>;
}

export interface View {
  readonly status: RenderStatus;
  readonly assembly: Assembly;
  /** A digest of what the page shows: the status, the tree as rendered, and the fields' values. */
  readonly digest: string;
  readonly revision: number;
  /** What the render read — empty for a session the root did not render for at all. */
  readonly dependencies: Dependencies | undefined;
  /** The view it shows: the inputs of each site it rendered. */
  readonly shown: PageView;
  /**
   * What a subscription names of it: the parts that show otherwise than at first. A render for the
   * subscription finds the others again as they show at first, so that a page of many parts, most
   * showing what they showed at first, is followed by a short subscription.
   */
  readonly named: PageView;
  /**
   * What the render deferred, where it was asked to and did (`deferral.ts`): what its second step
   * renders the parts from, in the same turn. Its tree holds a placeholder in each one's place.
   */
  readonly deferred?: DeferredView | undefined;
  /**
   * What the render read that no commit announces the change of — the clock, chance, another
   * service, a statement its follow could not plan — by the first such read's name, where it read
   * one (`Call.untracked`), a component the memo handed it included: what makes the view timed, as
   * no change the authority hears of tells when it shows otherwise. None of a view every visitor
   * shares, which such a read makes the request's instead.
   */
  readonly untracked?: string | undefined;
}

/** A render's first step, as its second renders the parts it deferred (`parts.ts`). */
export interface DeferredView {
  /** The outer render's absolute deadline, retained after its call closes. */
  readonly deadline: number;
  /** The root's rendering, its sites not filled yet. */
  readonly root: SkeletonInstance;
  readonly parts: readonly DeferredPart[];
  /** Their names, as the first step's tree names them (`Assembly.deferred`). */
  readonly names: ReadonlySet<string>;
  /** What the first step read, its guards' too. */
  readonly dependencies: Dependencies;
  /**
   * The components the first step counted toward the render's limit, the parts aside, and its
   * sites' aside too: what the second counts on from, as it renders the parts — one render, one
   * limit. The second fills every site again, of `root` as it stood before they were filled, and
   * counts what each renders as it does: counted here as well, a site's components would count
   * twice.
   */
  readonly instances: number;
  /**
   * Of a shell's, that its parts refuse a visitor of no session (401), which refuses the whole page
   * for one (`unauthenticated`): no shell is answered such a visitor.
   */
  readonly refusesNone?: true;
  /**
   * Of a shell's, that the route's gate let no visitor of no session past as it was evaluated, so
   * that its parts were asked nothing of one: a visitor of none the gate lets past since — by what
   * no commit announces, the clock, chance, what a module keeps — is let through to the page, and
   * the view evaluated again.
   */
  readonly noneUnasked?: true;
  /** What the first step read untracked (`View.untracked`), which times the whole view. */
  readonly untracked?: string | undefined;
}

/** A route a root is rendered for, and its params: whose middleware's guards run first. */
interface RouteContext {
  readonly route: RouteRegistration;
  /** The params the root's props give the route, where they give them (`routeOfRoot`). */
  readonly params: RouteParams | undefined;
}

/**
 * A call's scope: the application's tables, and the session's user while the session lasts; for a
 * request of no session, the authority's refusal (401) of `requireUser`, and `null` of
 * `currentUser`.
 */
export function scopeOf(core: Core, call: Call, session: Session | undefined): Scope {
  const onRead = (): void => {
    core.metrics.appReads += 1;
  };
  const onTableReads = (reads: readonly TableRead[]): void => {
    core.diagnostics.read(reads);
  };
  if (session === undefined) {
    return {
      call,
      onRead,
      onTableReads,
      optionalUser: () => null,
      tables: core.tables,
      user: () => {
        throw refusal(HTTP_UNAUTHORIZED, 'UNAUTHENTICATED', 'Sign in first.');
      },
    };
  }
  return {
    call,
    onRead,
    onTableReads,
    tables: core.tables,
    user: () => ({ id: core.current(session).userId }),
  };
}

/**
 * What a renderer is asked to do besides rendering: defer parts, render for an event stream, or use
 * the memo otherwise than a request's render does (`MemoUse`).
 */
interface RenderMode {
  readonly deferring?: Deferring | undefined;
  readonly streamed?: boolean | undefined;
  readonly memo?: MemoUse | undefined;
}

/**
 * A renderer for one call of the session's, or of a request of none — deferring what `deferring`
 * defers, where it is given, an event stream's if `streamed`, and of the memo as `memo` uses it,
 * the memo itself unless given.
 */
export function rendererOf(
  core: Core,
  call: Call,
  session: Session | undefined,
  { deferring, memo = core.memo, streamed = false }: RenderMode = {},
): Renderer {
  return {
    buildId: core.registry.buildId,
    children: core.children,
    counts: core.metrics,
    definition: core.definition,
    ...(deferring !== undefined && { deferring }),
    evaluatedBy: core.evaluatedBy,
    instances: 0,
    report: core.report,
    memo,
    programs: core.registry.programs,
    scope: { ...scopeOf(core, call, session), streamed },
    userId: session?.userId ?? '',
  };
}

/**
 * What assembles the session's render of `root` (`Assembler`): with bindings signed for its
 * persistent states where `bindings` says so — for the session, the root and the build, a day from
 * now — and the parts a first step deferred kept apart, where `parts` names them.
 */
export function assemblerOf(
  core: Core,
  session: Session | undefined,
  root: Root,
  options: { readonly bindings: boolean; readonly parts?: ReadonlySet<string> },
): Assembler {
  const now = core.clock();
  const bind = (
    claims: Omit<BindingClaims, 'build' | 'exp' | 'root' | 'session' | 'user'>,
    bound: Session,
  ): string => {
    return signBinding(core.secret, {
      ...claims,
      build: core.registry.buildId,
      exp: now + BINDING_TTL_MS,
      root,
      session: bound.id,
      user: bound.userId,
    });
  };
  return {
    bind:
      session !== undefined && options.bindings
        ? (path, key, field) =>
            bind({ field: field.field, key, path, record: field.id, table: field.table }, session)
        : undefined,
    parts: options.parts,
    programs: core.registry.programs,
  };
}

/**
 * The route `root` is the root of, with the params its props give it: the route a page renders it
 * by, whose middleware's guards hold of every render and every write of it, whoever asks — the
 * request never says which. Its props give no params where a prop the route reads one of is no
 * text — a list, a number, or no prop at all — or two props of one param differ, of which a guard
 * would be asked of one while the root reads the other. No route for a root no route registered; a
 * root is one route's, as the registry refuses one two routes render (`routeRegistryOf`).
 */
function routeOfRoot(core: Core, root: Root): RouteContext | undefined {
  for (const route of core.routes.routes.values()) {
    if (route.root !== root.component) {
      continue;
    }
    // Each the map's own, whatever its name, as the gate's are (`paramsOfPath`).
    const params = new Map<string, string>();
    for (const [prop, param] of Object.entries(route.props)) {
      const value = ownValueOf(root.props, prop);
      if (typeof value !== 'string' || (params.get(param) ?? value) !== value) {
        return { params: undefined, route };
      }
      params.set(param, value);
    }
    return { params: Object.fromEntries(params), route };
  }
  return undefined;
}

/**
 * What the guards of the route `root` is of say of the session: whether it may go on to the root. A
 * root of props that give its route no params, which no guard can be asked of, is refused where
 * its route's middleware has a guard — never rendered past it — and goes on where it has none.
 */
export async function guardedBy(
  core: Core,
  renderer: Renderer,
  root: Root,
  admission?: InitialGuardAdmission,
): Promise<{ readonly refused: boolean; readonly dependencies: Dependencies }> {
  const dependencies = new Dependencies();
  const routed = routeOfRoot(core, root);
  if (routed === undefined) {
    return { dependencies, refused: false };
  }
  const guards = guardsOf(core, routed.route.middleware);
  if (routed.params === undefined) {
    return { dependencies, refused: guards.length > 0 };
  }
  if (admission !== undefined && admittedGuard(core, admission, routed.route, routed.params)) {
    return { dependencies, refused: false };
  }
  const guarded = await runGuards(core, renderer, guards, {
    dependencies,
    params: routed.params,
    route: routed.route.route,
  });
  return { dependencies, refused: guarded.kind !== 'pass' };
}

const EMPTY: Assembly = { deferred: [], fields: {}, parts: {}, tree: null };

/** A view of a root the session may not see: its status alone. */
export function statusView(core: Core, status: RenderStatus, dependencies?: Dependencies): View {
  return {
    assembly: EMPTY,
    dependencies,
    digest: digest({ fields: {}, status, tree: null }),
    named: {},
    revision: core.db.revision(),
    shown: {},
    status,
  };
}

/**
 * What a render deferred, as its second step renders it (`DeferredView`): none where it deferred
 * nothing — and none where it was not asked to.
 */
function deferredOf(
  core: Core,
  deferral: Deferral | undefined,
  first: {
    readonly deadline: number;
    readonly root: SkeletonInstance | undefined;
    readonly dependencies: Dependencies;
    readonly instances: number;
    readonly untracked: string | undefined;
  },
  assembly: Assembly,
): DeferredView | undefined {
  const { deadline, dependencies, instances, root, untracked } = first;
  if (deferral === undefined || root === undefined || deferral.count === 0) {
    return undefined;
  }
  core.metrics.deferredRenders += 1;
  core.metrics.deferredParts += deferral.count;
  return {
    deadline,
    dependencies,
    instances: instances - deferral.count,
    names: new Set(assembly.deferred),
    parts: deferral.parts,
    root,
    ...(untracked !== undefined && { untracked }),
  };
}

/**
 * `view`, of a render of `root` whose code read `untracked` (`Call.untracked`), where it read
 * anything so: noted on the view, which it times, and counted of the root (`Diagnostics.timed`) —
 * once a render: a view its first step timed already (`DeferredView.untracked`), and counted then,
 * keeps what timed it first, and is counted no more.
 */
export function timedView(core: Core, root: Root, view: View, untracked: string | undefined): View {
  if (untracked === undefined || view.untracked !== undefined) {
    return view;
  }
  core.diagnostics.timed(root.component, untracked);
  return { ...view, untracked };
}

/** Tells the application of a render's fault, unless it is a refusal or was told where it was met. */
function reportRender(core: Core, root: Root, call: Call, thrown: unknown): void {
  if (!isAuthorityError(thrown)) {
    core.report(thrown, { component: root.component, kind: 'render' }, undefined, call.reported);
  }
}

/** What a session's render of a root is asked: see `viewOf`. */
interface ViewOptions {
  readonly admission?: string | undefined;
  readonly bindings: boolean;
  readonly streamed?: boolean;
  readonly view?: PageView | undefined;
  readonly defer?: boolean;
  /** What of the memo the render uses: the memo itself unless given (`MemoUse`). */
  readonly memo?: MemoUse | undefined;
}

/**
 * Renders the session's view of `root` — its sites for the view `requested`, or at first where it
 * names none — with bindings signed for its persistent states where `bindings` says so: a page's
 * render does; an event stream's, which only compares, does not (`streamed` says it is a stream's).
 * A session's render at first may be asked to defer (`defer`): what it deferred comes with it, for
 * its second step. What its code read untracked times the view (`View.untracked`). A render no
 * request asked for uses less of the memo (`memo`).
 */
export async function viewOf(
  core: Core,
  session: Session | undefined,
  root: Root,
  options: ViewOptions,
): Promise<View> {
  core.metrics.renders += 1;
  const call = new Call(`The render of ${root.component}`, core.timeoutMs);
  const view = await renderedBy(core, call, { root, session }, options);
  return timedView(core, root, view, call.untracked);
}

/** The view of `root` that `call` renders for `session` (`viewOf`). */
async function renderedBy(
  core: Core,
  call: Call,
  { root, session }: { readonly root: Root; readonly session: Session | undefined },
  options: ViewOptions,
): Promise<View> {
  const { bindings, view: requested } = options;
  // A view's render, and one of no session, render whole: a part of a session's own is what waits.
  const deferral =
    session !== undefined && requested === undefined && options.defer === true
      ? new Deferral()
      : undefined;
  let rendered: Awaited<ReturnType<typeof renderRoot>>;
  let first: SkeletonInstance | undefined;
  let counted: number;
  let shown: PageView = {};
  let named: PageView = {};
  try {
    const renderer = rendererOf(core, call, session, {
      deferring: deferral,
      memo: options.memo,
      streamed: options.streamed,
    });
    const guarded = await guardedBy(
      core,
      renderer,
      root,
      options.admission === undefined ? undefined : { session, token: options.admission },
    );
    if (guarded.refused) {
      return statusView(core, 'forbidden', guarded.dependencies);
    }
    rendered = await renderRoot(renderer, root);
    deferral?.close();
    first = rendered.root;
    // Before the sites are filled: the second step fills them all again, and counts them as it does.
    counted = renderer.instances;
    rendered.dependencies.merge(guarded.dependencies);
    if (rendered.root.output.kind !== 'refused') {
      const filled = await fillSites(renderer, rendered.root, requested, rendered.dependencies);
      rendered = { ...rendered, root: filled.root };
      ({ named, view: shown } = filled);
    }
    if (call.fault !== undefined) {
      throw call.fault.error;
    }
  } catch (error) {
    // A fault is the render's outcome, whatever came after it.
    const thrown = call.fault === undefined ? error : call.fault.error;
    reportRender(core, root, call, thrown);
    if (thrown instanceof AuthorityError && thrown.status === HTTP_UNAUTHORIZED) {
      return statusView(core, 'unauthenticated');
    }
    throw thrown;
  } finally {
    call.close();
  }
  const { dependencies, root: node } = rendered;
  if (node.output.kind === 'refused') {
    return statusView(core, 'forbidden', dependencies);
  }
  const assembly = assemble(assemblerOf(core, session, root, { bindings }), node);
  return {
    assembly,
    deferred: deferredOf(
      core,
      deferral,
      {
        deadline: call.deadline,
        dependencies,
        instances: counted,
        root: first,
        untracked: call.untracked,
      },
      assembly,
    ),
    dependencies,
    digest: digest({ fields: assembly.fields, status: 'rendered', tree: node }),
    named,
    revision: core.db.revision(),
    shown,
    status: 'rendered',
  };
}
