import { type ComponentProgram, componentRef, type Frame, VIEW_LIMITS } from '../program.ts';
import type { RouteParams, RouteRegistration, ShellRegistration } from '../routing.ts';
import { HTTP_UNAUTHORIZED } from '../status.ts';
import { assemble } from './assemble.ts';
import { digest } from './canonical.ts';
import { Deferral } from './deferral.ts';
import { Dependencies } from './dependencies.ts';
import { AuthorityError, isAuthorityError, refusal } from './errors.ts';
import { Call, CallTimeoutError, type Scope } from './evaluation.ts';
import type { Core } from './model.ts';
import { completedView } from './parts.ts';
import { renderRoot } from './render.ts';
import type { Renderer } from './renderer.ts';
import { renderingDigest } from './rendering-digest.ts';
import { rootPropsOf } from './route-registry.ts';
import { type SharedOutcome, sharedFrame, showsSites } from './shared-render.ts';
import { admitsNone, shellPropsOf } from './shell-gate.ts';
import { fillSites } from './sites.ts';
import type { SkeletonInstance } from './skeleton.ts';
import type { DeferredView, Root, View } from './views.ts';

/**
 * A shell route's view (`ShellRegistration`), rendered for every visitor at once: its root past its
 * guards — the one element the root answers there, in the root's place, none of its guards run,
 * which each visitor's gate runs instead — and every component that element renders, in one call
 * with no session, every read noted. Each component a `<Suspense>` holds directly is left to each
 * visitor's resume, a placeholder in its place (`Deferral`); a shared child is every viewer's
 * rendering of it (`ChildSharing`). A read of the session's identity, or of anything nothing tracks,
 * outside those parts makes the view the request's (`private`), and so does a binding of a
 * session's or a site of the page's own; a component the element renders that refuses
 * (`forbidden()`) as the root's own place denies it. The tree is rooted at the route's root, as a
 * session's render of it is, so that each placeholder's name is the part's name in that render.
 */

/** The user a shell's memo entries are kept under: no session's id is ever this, nor a shared one's. */
const SHELL_USER = '\0shell';

/** The scope of a shell's render: no session, and every read of one noted as the request's. */
function shellScope(core: Core, call: Call): Scope {
  const bound = (what: string): never => {
    call.boundToRequest(what);
    throw refusal(HTTP_UNAUTHORIZED, 'REQUEST_DEPENDENT', 'This render is every visitor’s.');
  };
  return {
    call,
    onRead: () => {
      core.metrics.appReads += 1;
    },
    optionalUser: () => bound('currentUser()'),
    shared: true,
    tables: core.tables,
    user: () => bound('requireUser()'),
  };
}

/**
 * The programs a shell renders with: the application's, the root's in its place answering the
 * shell's element alone (`props`) — its guards and what else it runs left to each visitor's gate.
 */
function programsOf(
  core: Core,
  root: string,
  shell: ShellRegistration,
  props: Readonly<Record<string, string>>,
): ReadonlyMap<string, ComponentProgram> {
  const program = core.registry.programs.get(root);
  const programs = new Map(core.registry.programs);
  if (program !== undefined) {
    const child = componentRef(shell.child);
    programs.set(root, {
      ...program,
      evaluate: (_props, $) => $.h(child, props),
    });
  }
  return programs;
}

/** A renderer of `call` for every visitor at once, deferring what `deferral` defers. */
function shellRenderer(
  core: Core,
  call: Call,
  programs: ReadonlyMap<string, ComponentProgram>,
  deferral: Deferral,
): Renderer {
  return {
    buildId: core.registry.buildId,
    children: core.children,
    counts: core.metrics,
    definition: core.definition,
    deferring: deferral,
    evaluatedBy: core.evaluatedBy,
    instances: 0,
    memo: core.memo,
    programs,
    report: core.report,
    scope: shellScope(core, call),
    userId: SHELL_USER,
  };
}

/**
 * The frame a shell is shown at, every visitor's: as a shared view's (`sharedFrame`), its parts
 * still to come, and naming the view it is of — which a visitor's resume completes with the frame of
 * the visitor's session (`Frame.shell`).
 */
function shellFrame(core: Core, root: Root, view: View, key: string): Frame {
  return { ...sharedFrame(core, root, view), deferred: true, shell: key };
}

/**
 * What the shell's render left to each visitor's resume: the parts it deferred, where they stand in
 * the rendering before its sites were filled, and what it counted of the rest (`DeferredView`).
 */
function deferredOf(
  deferral: Deferral,
  first: { readonly root: SkeletonInstance; readonly counted: number; readonly deadline: number },
  dependencies: Dependencies,
  names: readonly string[],
): DeferredView | undefined {
  if (deferral.count === 0) {
    return undefined;
  }
  return {
    deadline: first.deadline,
    dependencies,
    instances: first.counted - deferral.count,
    names: new Set(names),
    parts: deferral.parts,
    root: first.root,
  };
}

/** What a shell's render is of: its route's root for the params, kept as the view of `key`. */
interface ShellOf {
  readonly key: string;
  readonly params: RouteParams;
  readonly root: Root;
  readonly route: RouteRegistration;
  /** Whether the evaluation runs within the allowance of what asks for it — a resume's — alone. */
  readonly lent: boolean;
}

/** What `deferred` says of a visitor of no session: that the parts refuse one, or were not asked. */
function forNone(
  deferred: DeferredView,
  {
    admits,
    refuses,
  }: { readonly admits: boolean | undefined; readonly refuses: boolean | undefined },
): DeferredView {
  // What the evaluation's allowance cut short says nothing of a visitor of none — no pass, nor a
  // refusal: the parts are noted unasked, and asked again behind such a visitor.
  if (admits !== true || refuses === undefined) {
    return { ...deferred, noneUnasked: true };
  }
  return refuses ? { ...deferred, refusesNone: true } : deferred;
}

/** What the render answered once it finished: nothing more than its reads say. */
async function settled(
  core: Core,
  { deferral, renderer }: { readonly deferral: Deferral; readonly renderer: Renderer },
  { key, lent, params, root, route }: ShellOf,
): Promise<SharedOutcome> {
  let render = await renderRoot(renderer, root);
  deferral.close();
  const first = {
    counted: renderer.instances,
    deadline: renderer.scope.call.deadline,
    root: render.root,
  };
  const dependencies = new Dependencies();
  if (render.root.output.kind !== 'refused') {
    const filled = await fillSites(renderer, render.root, undefined, render.dependencies);
    render = { ...render, root: filled.root };
  }
  const { call } = renderer.scope;
  if (call.fault !== undefined) {
    throw call.fault.error;
  }
  dependencies.merge(render.dependencies);
  if (call.requestBound !== undefined) {
    return { kind: 'private', reason: call.requestBound };
  }
  const revision = core.db.revision();
  if (render.root.output.kind === 'refused') {
    return { dependencies, kind: 'denied', revision };
  }
  const asked = { binding: false };
  const assembly = assemble(
    {
      bind: () => {
        asked.binding = true;
        return '';
      },
      programs: core.registry.programs,
    },
    render.root,
  );
  if (asked.binding) {
    return { kind: 'private', reason: 'a state the page writes, which binds a session' };
  }
  if (showsSites(assembly.tree)) {
    return { kind: 'private', reason: 'a site of the page’s own' };
  }
  const deferred = deferredOf(deferral, first, dependencies, assembly.deferred);
  const parts = deferred?.names.size ?? 0;
  if (deferred === undefined || parts === 0 || parts > VIEW_LIMITS.parts) {
    // A hole the child renders of some params or some data alone, or of each of many: no shell of
    // what it read now — and, of those reads, evaluated again as a commit changes one.
    return {
      dependencies,
      kind: 'private',
      reason: `a shell of ${String(parts)} parts to come, of 1 to ${String(VIEW_LIMITS.parts)}`,
    };
  }
  // Asked of a route whose gate lets a visitor of no session past alone — what the gate read held
  // to the shell too, for a commit that changes its answer to have the shell evaluated again — and
  // of another, noted unasked.
  const admits = await admitsNone(core, route, params, { deadline: first.deadline, dependencies });
  const refuses = admits === true ? await refusesNone(core, root, deferred, dependencies) : false;
  // An allowance a caller lent cut what it asks of a visitor of none short: what the view holds is
  // the caller's to leave alone, never every visitor's to be answered by.
  if (lent && (admits === undefined || refuses === undefined)) {
    throw new CallTimeoutError(
      `The shell of ${route.route} did not settle within its caller's allowance.`,
    );
  }
  const view: View = {
    assembly,
    deferred: forNone(deferred, { admits, refuses }),
    dependencies,
    // What the host renders, the tree assembled, in the order it renders in, which a change of
    // order changes — a shared child by its own digest (`renderingDigest`).
    digest: digest({
      fields: assembly.fields,
      status: 'rendered',
      tree: renderingDigest(assembly.tree),
    }),
    named: {},
    revision,
    shown: {},
    status: 'rendered',
  };
  return { dependencies, frame: shellFrame(core, root, view, key), kind: 'rendered', root, view };
}

/**
 * Whether the parts `deferred` leaves to come refuse a visitor of no session (401) — which refuses
 * the whole page for one, as a render of the root answers (`unauthenticated`) — as such a visitor's
 * resume would complete them: what they read held to the shell's evaluation (`dependencies`), for a
 * commit that changes it to have the shell evaluated again. One that faults is taken for a refusal:
 * such a visitor is let through to the page, which answers as it would. Ones the evaluation's
 * allowance cut short say neither (`undefined`).
 */
async function refusesNone(
  core: Core,
  root: Root,
  deferred: DeferredView,
  dependencies: Dependencies,
): Promise<boolean | undefined> {
  const read = new Dependencies();
  try {
    await completedView(core, undefined, root, {
      ...deferred,
      // The evaluation's allowance, not one of its own: the queue waits on all of it.
      deadline: deferred.deadline,
      dependencies: new Dependencies(),
      // No render is served of it: what the parts read untracked here is counted of nothing.
      probe: true,
      read,
    });
    return false;
  } catch (error) {
    return error instanceof CallTimeoutError ? undefined : true;
  } finally {
    // What they read before they refused too: a commit that changes it may let them render.
    dependencies.merge(read);
  }
}

/**
 * The shell of `route` for `params`, rendered for every visitor at the revision the queue holds:
 * kept as the view of `key`. Within the allowance of what asks for it, where it says one
 * (`deadline`): a resume's, which waits on it.
 */
export async function shellOutcome(
  core: Core,
  route: RouteRegistration,
  params: RouteParams,
  { deadline, key }: { readonly key: string; readonly deadline?: number | undefined },
): Promise<SharedOutcome> {
  const { shell } = route;
  const props = shell === undefined ? undefined : shellPropsOf(shell, params);
  if (shell === undefined || props === undefined) {
    return { kind: 'private', reason: 'a route of no shell, or params its shell is not given' };
  }
  core.metrics.shellEvaluations += 1;
  const call = new Call(`The shell of ${route.route}`, core.timeoutMs, undefined, deadline);
  const deferral = new Deferral();
  const renderer = shellRenderer(core, call, programsOf(core, route.root, shell, props), deferral);
  const root: Root = { component: route.root, props: rootPropsOf(route, params) };
  const lent = deadline !== undefined;
  try {
    return await settled(core, { deferral, renderer }, { key, lent, params, root, route });
  } catch (error) {
    if (call.requestBound !== undefined) {
      return { kind: 'private', reason: call.requestBound };
    }
    const thrown = call.fault === undefined ? error : call.fault.error;
    if (thrown instanceof AuthorityError && thrown.status === HTTP_UNAUTHORIZED) {
      return { kind: 'private', reason: 'a refusal of the session' };
    }
    // A fault of the application's code, told where it is met, as a shared view's is
    // (`sharedOutcome`) — but an allowance a caller lent that ran out, which is no fault of the
    // render's: the view is evaluated again with an allowance of its own, which tells of its own.
    if (!isAuthorityError(thrown) && !(lent && thrown instanceof CallTimeoutError)) {
      core.report(thrown, { component: route.root, kind: 'render' }, undefined, call.reported);
    }
    throw thrown;
  } finally {
    call.close();
  }
}
