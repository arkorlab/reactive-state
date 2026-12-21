import type { PartsAnswer, Rendered, Result } from '../program.ts';
import { HTTP_INTERNAL_ERROR } from '../status.ts';
import { assemble } from './assemble.ts';
import { digest } from './canonical.ts';
import { spliced } from './deferral.ts';
import { Dependencies } from './dependencies.ts';
import { AuthorityError, describeThrown } from './errors.ts';
import { Call } from './evaluation.ts';
import { frameOf } from './frames.ts';
import type { Hold } from './holds.ts';
import type { Asked, Core, Later, Session } from './model.ts';
import { instanceOf } from './render.ts';
import { fillSites } from './sites.ts';
import type { SkeletonInstance } from './skeleton.ts';
import type { SqlDriver } from './sql.ts';
import {
  assemblerOf,
  type DeferredView,
  rendererOf,
  type Root,
  timedView,
  type View,
  viewOf,
} from './views.ts';

/**
 * The second step of a session's render that deferred parts (`deferral.ts`): the parts rendered
 * where they stand, in the turn the first step answered in — at its revision, before anything
 * queued after it, a commit included — and the rendering of the whole made of them, its sites
 * filled, assembled and framed as any render. Handed to the host after the first step's answer, on
 * the call that asked for the render (`RenderResult.parts`): never a request of its own, nor
 * anything the authority holds for one. A page's first render stays one call to the authority.
 */

/**
 * The parts of a session's render of `root`, as its first step deferred them (`deferred`): each
 * rendered where it stands, the rendering of the whole made of them, its sites filled for the view
 * at first, and the whole assembled — each part kept apart by its name — with bindings for the
 * session: the parts' trees, the whole view — timed of what either step read untracked
 * (`View.untracked`), counted once of the root, and of no probe — its frame made of it by the
 * caller. A shell's first step is every visitor's, and its resume the parts' of a visitor of none
 * as well as a session's.
 */
export async function completedView(
  core: Core,
  session: Session | undefined,
  root: Root,
  deferred: DeferredView & {
    /** Where what the parts read is noted, as they render or refuse: a caller's own, who asks. */
    readonly read?: Dependencies;
    /**
     * Told as the render faults, whether its own code told the application's `onError` of the fault
     * already (`Call.reported`): the caller tells of it, as of any fault of its own, but once.
     */
    readonly faulted?: (told: boolean) => void;
    /**
     * Whether no render is served of it: a shell's probe of its parts for a visitor of no session
     * (`refusesNone`), of which nothing is counted timed.
     */
    readonly probe?: true;
  },
): Promise<{ readonly parts: Readonly<Record<string, Rendered>>; readonly view: View }> {
  const call = new Call(
    `The deferred parts of ${root.component}`,
    core.timeoutMs,
    undefined,
    deferred.deadline,
  );
  try {
    const expired = call.fault;
    if (expired !== undefined) throw expired.error;
    const renderer = rendererOf(core, call, session);
    // One render, one limit: the parts count on from what the first step counted of the rest.
    renderer.instances = deferred.instances;
    const dependencies = deferred.read ?? new Dependencies();
    dependencies.merge(deferred.dependencies);
    const rendering = new Map<SkeletonInstance, SkeletonInstance>();
    for (const part of deferred.parts) {
      const { asView, node, place, placeholder } = part;
      rendering.set(placeholder, await instanceOf(renderer, node, place, { asView, dependencies }));
    }
    const filled = await fillSites(
      renderer,
      spliced(deferred.root, rendering),
      undefined,
      dependencies,
    );
    if (call.fault !== undefined) {
      throw call.fault.error;
    }
    const assembler = assemblerOf(core, session, root, { bindings: true, parts: deferred.names });
    const assembly = assemble(assembler, filled.root);
    const view: View = {
      assembly,
      dependencies,
      digest: digest({ fields: assembly.fields, status: 'rendered', tree: filled.root }),
      named: filled.named,
      revision: core.db.revision(),
      shown: filled.view,
      status: 'rendered',
      ...(deferred.untracked !== undefined && { untracked: deferred.untracked }),
    };
    // Timed of what the first step read untracked, or the parts read now: once a render.
    const timed = deferred.probe === true ? view : timedView(core, root, view, call.untracked);
    return { parts: assembly.parts, view: timed };
  } catch (error) {
    deferred.faulted?.(call.reported);
    // A fault is the render's outcome, whatever came after it.
    throw call.fault === undefined ? error : call.fault.error;
  } finally {
    call.close();
  }
}

/** What keeps work done after an answer from being let go of: a Durable Object's `waitUntil`. */
type Keep = (work: Promise<unknown>) => void;

/**
 * What an engine is handed, under a symbol of this module's (`HOST`), by a host that lets go of work
 * once it answered and holds an answer back until what was written before it is confirmed: a
 * Durable Object, whose output gate does. Nothing of the authority's API names it — no application
 * says it — and Node, whose process runs on after an answer and whose writes hold none back, hands
 * none.
 */
export const HOST: unique symbol = Symbol('arkorlab.reactive-state.host');

/** What a host does for what an engine does after an answer (`HOST`). */
export interface Host {
  /** What keeps it from being let go of: the object's `waitUntil`. */
  readonly keep: Keep;
  /** Settles once what was written so far is confirmed, as the answer is let out then: `sync()`. */
  readonly confirmed: () => Promise<void>;
}

/** What an engine's options carry, under `HOST`, where its host does anything after an answer. */
export interface Hosting {
  readonly [HOST]: Host;
}

/**
 * `sql`, each statement that writes — every `run`, in a transaction or not — counted by `writes`:
 * whether a turn of the queue wrote, the engine reads by it.
 */
export function writesOf(sql: SqlDriver): {
  readonly sql: SqlDriver;
  readonly writes: () => number;
} {
  let written = 0;
  return {
    sql: {
      all: (query, ...parameters) => sql.all(query, ...parameters),
      close: () => {
        sql.close();
      },
      get: (query, ...parameters) => sql.get(query, ...parameters),
      run: (query, ...parameters) => {
        written += 1;
        sql.run(query, ...parameters);
      },
      transaction: (body) => sql.transaction(body),
    },
    writes: () => written,
  };
}

/**
 * One turn of the event loop, and no more: an immediate where the runtime has one — Node, and
 * workerd under `nodejs_compat` — rather than a timer of no delay, which Node holds a millisecond at
 * least, the authority's queue idle all along; a timer where the runtime has no immediate.
 */
async function nextTurn(): Promise<void> {
  const scope = globalThis as Partial<Pick<typeof globalThis, 'setImmediate'>>;
  await new Promise<void>((resolve) => {
    if (scope.setImmediate === undefined) {
      setTimeout(resolve, 0);
    } else {
      scope.setImmediate(resolve);
    }
  });
}

/**
 * Waits for an answer to be out: once what its turn wrote is confirmed, where it wrote and its host
 * holds an answer back until then (`confirmed`), and a turn of the event loop. Never refused: what
 * comes after the answer comes whatever the host says.
 */
async function answerOut(confirmed: (() => Promise<void>) | undefined): Promise<void> {
  try {
    await confirmed?.();
  } catch {
    // A host that cannot tell — a Durable Object whose storage failed, which is reset and its
    // answer with it — holds nothing back any more.
  }
  await nextTurn();
}

/**
 * Runs `body` in its turn of the authority's queue (`run`), answering as soon as it answers: what it
 * leaves for later (`later`) — a render's second step — runs after it in the same turn, before
 * anything queued after it, once the answer is out (`answerOut`), kept by the host (`host`).
 */
export async function answering<T>(
  {
    host,
    run,
    writes,
  }: {
    readonly host: Host | undefined;
    readonly run: (turn: () => Promise<void>) => Promise<void>;
    /** The engine's statements that wrote so far (`writesOf`). */
    readonly writes: () => number;
  },
  body: (later: Later) => Promise<T>,
): Promise<T> {
  const answer = Promise.withResolvers<T>();
  const left: (() => Promise<void>)[] = [];
  const turn = run(async () => {
    const before = writes();
    answer.resolve(
      await body((work) => {
        left.push(work);
      }),
    );
    if (left.length > 0) {
      // The answer goes out first: a step that reads SQLite alone never yields, and Node sends a
      // written line, workerd an RPC's answer, only once the microtasks run out — a Durable Object's
      // once what was written before it is confirmed, too, which is waited for where the turn wrote.
      // What another call wrote before the turn holds the answer back as well while it is being
      // confirmed, and is not waited for: the queue would be held for writes the turn never made.
      // The queue is the turn's still, so what comes after is of the same revision.
      await answerOut(writes() === before ? undefined : host?.confirmed);
    }
    for (const work of left) {
      await work();
    }
  });
  // Never refused: a failure before the answer is its caller's, and the rest answers its own. What
  // runs after the answer is the host's to keep, which waits for it no longer.
  const kept = (async (): Promise<void> => {
    try {
      await turn;
    } catch (error) {
      answer.reject(error);
    }
  })();
  host?.keep(kept);
  return answer.promise;
}

/** What a fault of a render's second step is answered as: nothing of what it threw. */
const FAULT: Result<PartsAnswer> = Object.freeze({
  code: 'INTERNAL_ERROR',
  message: 'Internal error',
  ok: false,
  status: HTTP_INTERNAL_ERROR,
});

/** What a refusal of the authority is answered as: itself, of anything else nothing. */
function refusalOf(error: unknown): Result<PartsAnswer> | undefined {
  try {
    if (error instanceof AuthorityError) {
      return { code: error.code, message: error.message, ok: false, status: error.status };
    }
  } catch {
    // What refuses `instanceof` is no refusal of the authority's.
  }
  return undefined;
}

/**
 * What a failure of a render's second step is answered as: a refusal as it is; anything else a
 * fault, answered without its message as the authority answers any, and told as a render's fault
 * is (`told`: whether the render's own code told of it already) — to the application's `onError`,
 * or else logged where the authority logs, in Node on stderr, in workerd in the object's log. A
 * value that refuses to be read is among the faults, which no question of it answers.
 */
function failureOf(
  core: Core,
  root: Root,
  failure: { readonly error: unknown; readonly told: boolean },
): Result<PartsAnswer> {
  const { error, told } = failure;
  const refused = refusalOf(error);
  if (refused !== undefined) {
    return refused;
  }
  core.report(
    error,
    { component: root.component, kind: 'render' },
    `A render's deferred parts failed: ${describeThrown(error)}`,
    told,
  );
  return FAULT;
}

/** What renders a session's render of a root in two steps where it may (`Deferrable`). */
export class Deferrer {
  readonly #core: () => Core;
  /** What a test holds the renders that defer back at (`Holds`); none but in test mode. */
  readonly #hold: Hold | undefined;

  constructor(core: () => Core, hold?: Hold) {
    this.#core = core;
    this.#hold = hold;
  }

  /** The render's second step: its parts and the frame of the whole, or why there are none. */
  async #complete(
    { root, session }: { readonly root: Root; readonly session: Session },
    deferred: DeferredView,
  ): Promise<Result<PartsAnswer>> {
    const core = this.#core();
    let told = false;
    try {
      await this.#hold?.('parts');
      const { parts, view } = await completedView(core, session, root, {
        ...deferred,
        faulted: (reported) => {
          told = reported;
        },
      });
      core.metrics.partsAnswered += 1;
      return { ok: true, value: { frame: frameOf(core, session, root, view), parts } };
    } catch (error) {
      return failureOf(core, root, { error, told });
    }
  }

  /**
   * The session's render of `root`, at first, with bindings — of the guards the request was
   * admitted past (`admission`), where it was: deferring parts where `deferrable` asks it to — its
   * second step left to `deferrable.later`, the parts it renders answered after the render — and
   * whole otherwise.
   */
  async view(
    session: Session | undefined,
    root: Root,
    { admission, deferring: deferrable }: Asked,
  ): Promise<{ readonly view: View; readonly parts?: Promise<Result<PartsAnswer>> }> {
    const core = this.#core();
    const defer = deferrable?.defer === true && session !== undefined;
    if (defer) {
      await this.#hold?.('outer');
    }
    const view = await viewOf(core, session, root, { admission, bindings: true, defer });
    const { deferred } = view;
    if (deferred === undefined || deferrable === undefined || session === undefined) {
      return { view };
    }
    const parts = Promise.withResolvers<Result<PartsAnswer>>();
    deferrable.later(async () => {
      // Settled whatever comes of the step: the host waits for it.
      let answered = FAULT;
      try {
        answered = await this.#complete({ root, session }, deferred);
      } finally {
        parts.resolve(answered);
      }
    });
    return { parts: parts.promise, view };
  }
}
