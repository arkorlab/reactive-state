import { randomBytes } from 'node:crypto';

import {
  ownValueOf,
  type ResponseDescriptor,
  type RouteParams,
  type RouteRegistration,
  type ShellRegistration,
} from '../routing.ts';
import { HTTP_PAYLOAD_TOO_LARGE, HTTP_UNAUTHORIZED } from '../status.ts';
import { sessionTag } from './bindings.ts';
import { canonicalJson } from './canonical.ts';
import { Dependencies } from './dependencies.ts';
import { AuthorityError } from './errors.ts';
import { Call, CallTimeoutError, type Scope } from './evaluation.ts';
import { guardsOf, runGuards } from './guards.ts';
import type { Core, Session } from './model.ts';
import { evaluated, isForbidden } from './render.ts';
import type { Renderer } from './renderer.ts';
import { rootPropsOf } from './route-registry.ts';
import { type ShellClaims, signShell } from './view-tokens.ts';
import { scopeOf } from './views.ts';

/**
 * Whether a visitor is let past a shell route's gate (`ShellRegistration`): the route's guards run
 * for the visitor's session, as a render of the route runs them — its middleware's, outermost first,
 * then its root's own code, which runs to the element it answers and no further — at the revision
 * the queue holds, every read counted as the gate's (`authReads`). The visitor is admitted where the
 * root answers exactly the shell's element of the route's params; refused where a guard or the root
 * refuses (`forbidden()`), the session is refused (401), or the root answers anything else — which
 * the page then renders as it always does, for the request. What a guard answers itself, it answers.
 */

/** How long the token a shell's resume carries holds: the shell's own response, and no more. */
const RESUME_TTL_MS = 30_000;
/** The bytes of a resume token's nonce. */
const NONCE_BYTES = 12;

export type ShellAdmission =
  | {
      readonly kind: 'admitted';
      readonly session: Session | undefined;
      /** What the guards and the root's own code read to admit it. */
      readonly dependencies: Dependencies;
    }
  | { readonly kind: 'refused'; readonly by?: string }
  | { readonly kind: 'responded'; readonly response: ResponseDescriptor; readonly by: string };

/**
 * The props the shell's element is rendered with, of the route's params: each the map's own; none
 * where a param the element is given is missing.
 */
export function shellPropsOf(
  shell: ShellRegistration,
  params: RouteParams,
): Readonly<Record<string, string>> | undefined {
  const props: [string, string][] = [];
  for (const [prop, param] of Object.entries(shell.props)) {
    const value = ownValueOf(params, param);
    if (value === undefined) {
      return undefined;
    }
    props.push([prop, value]);
  }
  return Object.fromEntries(props);
}

/** The scope of a gate's run: the session's, every read counted as the gate's. */
function gateScope(core: Core, call: Call, session: Session | undefined): Scope {
  return {
    ...scopeOf(core, call, session),
    onRead: () => {
      core.metrics.appReads += 1;
      core.metrics.authReads += 1;
    },
  };
}

/** A renderer of `scope` for the session: what runs the guards and the root's own code. */
function gateRenderer(core: Core, scope: Scope, session: Session | undefined): Renderer {
  return {
    buildId: core.registry.buildId,
    counts: core.metrics,
    definition: core.definition,
    evaluatedBy: core.evaluatedBy,
    instances: 0,
    memo: core.memo,
    programs: core.registry.programs,
    report: core.report,
    scope,
    userId: session?.userId ?? '',
  };
}

/** Whether `answered`, what the root answered, is the shell's element of `props` and nothing else. */
function isShellElement(
  answered: unknown,
  child: string,
  props: Readonly<Record<string, string>>,
): boolean {
  if (typeof answered !== 'object' || answered === null) {
    return false;
  }
  const node = answered as Partial<Record<string, unknown>>;
  return (
    node['kind'] === 'instance' &&
    node['component'] === child &&
    node['key'] === null &&
    node['children'] === undefined &&
    typeof node['nodes'] === 'object' &&
    node['nodes'] !== null &&
    Object.keys(node['nodes']).length === 0 &&
    canonicalJson(node['props']) === canonicalJson(props)
  );
}

/** Whether `thrown` refuses the visitor: its access (`forbidden()`), or its session (401). */
function isRefusal(thrown: unknown): boolean {
  return (
    isForbidden(thrown) || (thrown instanceof AuthorityError && thrown.status === HTTP_UNAUTHORIZED)
  );
}

/**
 * What the guards of `route`, and its root's own code, say of the renderer's session for `params`:
 * each read noted in `dependencies`, those before a refusal too, and each a guard reads told
 * `onRead`, where it is a visitor's gate's.
 */
async function decided(
  core: Core,
  renderer: Renderer,
  {
    dependencies,
    onRead,
    params,
    route,
  }: {
    readonly dependencies: Dependencies;
    readonly onRead?: () => void;
    readonly params: RouteParams;
    readonly route: RouteRegistration;
  },
): Promise<ShellAdmission> {
  const { shell } = route;
  const props = shell === undefined ? undefined : shellPropsOf(shell, params);
  const program = core.registry.programs.get(route.root);
  if (shell === undefined || props === undefined || program === undefined) {
    return { kind: 'refused' };
  }
  const guarded = await runGuards(core, renderer, guardsOf(core, route.middleware), {
    dependencies,
    params,
    route: route.route,
    ...(onRead !== undefined && { onRead }),
  });
  if (guarded.kind === 'refused') {
    return { by: guarded.id, kind: 'refused' };
  }
  if (guarded.kind === 'respond') {
    return { by: guarded.id, kind: 'responded', response: guarded.response };
  }
  const instance = { children: undefined, nodes: {}, props: rootPropsOf(route, params) };
  const answered = await evaluated(renderer, program, instance, dependencies);
  return isShellElement(answered, shell.child, props)
    ? { dependencies, kind: 'admitted', session: undefined }
    : { kind: 'refused' };
}

/**
 * Whether `session` — or a visitor of none — is let past the gate of `route` for `params`, in the
 * queue: see above. A fault of the application's code is thrown, which the gate answers as one it
 * cannot decide. Within the allowance of what asks it, where it says one (`deadline`): a resume's.
 */
export async function admitted(
  core: Core,
  route: RouteRegistration,
  params: RouteParams,
  { deadline, session }: { readonly session: Session | undefined; readonly deadline?: number },
): Promise<ShellAdmission> {
  core.metrics.shellDecisions += 1;
  // Said of the while it is allowed: of a deadline it is handed, what remains of it.
  const allowed =
    deadline === undefined ? core.timeoutMs : Math.max(0, Math.round(deadline - performance.now()));
  const call = new Call(`The gate of ${route.route}`, allowed, undefined, deadline);
  try {
    const renderer = gateRenderer(core, gateScope(core, call, session), session);
    const decision = await decided(core, renderer, {
      dependencies: new Dependencies(),
      // A read of the guard of a middleware is the gate's as much as one of the root's.
      onRead: () => {
        core.metrics.authReads += 1;
      },
      params,
      route,
    });
    if (call.fault !== undefined) {
      throw call.fault.error;
    }
    return decision.kind === 'admitted' ? { ...decision, session } : decision;
  } catch (error) {
    const thrown = call.fault === undefined ? error : call.fault.error;
    if (isRefusal(thrown)) {
      return { kind: 'refused' };
    }
    throw thrown;
  } finally {
    call.close();
  }
}

/**
 * Whether the gate of `route` lets a visitor of no session past for `params`, at the revision the
 * queue holds — what a shell's evaluation asks before it renders the parts for one: each read noted
 * in `dependencies`, counted as a render's (`appReads`, a guard's `middlewareReads`) and as no
 * visitor's gate's (`authReads`). A fault of the application's code is taken for a pass: the parts
 * are asked as they would be. Within the evaluation's allowance (`deadline`), not one of its own:
 * where it cut the gate short, neither (`undefined`).
 */
export async function admitsNone(
  core: Core,
  route: RouteRegistration,
  params: RouteParams,
  { deadline, dependencies }: { readonly dependencies: Dependencies; readonly deadline: number },
): Promise<boolean | undefined> {
  const label = `The gate of ${route.route}, for no session`;
  const call = new Call(label, core.timeoutMs, undefined, deadline);
  try {
    const renderer = gateRenderer(core, scopeOf(core, call, undefined), undefined);
    const decision = await decided(core, renderer, { dependencies, params, route });
    if (call.fault?.error instanceof CallTimeoutError) {
      return undefined;
    }
    return call.fault !== undefined || decision.kind === 'admitted';
  } catch (error) {
    const thrown = call.fault === undefined ? error : call.fault.error;
    return thrown instanceof CallTimeoutError ? undefined : !isRefusal(thrown);
  } finally {
    call.close();
  }
}

/**
 * The token a shell's resume carries for `session` — a visitor of none's where it is none — of the
 * view the gate answered, until a short while from now (`RESUME_TTL_MS`), with a nonce of its own;
 * none where it would be longer than the authority reads back — a shell of many parts, of long
 * params — which resumes nothing.
 */
export function resumeToken(
  core: Core,
  session: Session | undefined,
  claims: Omit<ShellClaims, 'exp' | 'nonce' | 'revision' | 'session'>,
): string | undefined {
  try {
    return signShell(core.secret, {
      ...claims,
      exp: core.clock() + RESUME_TTL_MS,
      nonce: randomBytes(NONCE_BYTES).toString('base64url'),
      revision: core.db.revision(),
      session: session === undefined ? '' : sessionTag(core.secret, session.id),
    });
  } catch (error) {
    if (error instanceof AuthorityError && error.status === HTTP_PAYLOAD_TOO_LARGE) {
      return undefined;
    }
    throw error;
  }
}
