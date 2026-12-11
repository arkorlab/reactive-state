import { DurableObject } from 'cloudflare:workers';

import { type DatabaseHost, hostOf } from '../authority/database-host.ts';
import { diagnosticsEveryOf } from '../authority/diagnostics.ts';
import { AuthorityEngine } from '../authority/engine.ts';
import {
  type AuthorityErrorEvent,
  type FaultOptions,
  type OnError,
  type Report,
  reporterOf,
} from '../authority/error-hook.ts';
import { AuthorityError, describeThrown } from '../authority/errors.ts';
import type { Application, AuthorityEngineOptions, Stats } from '../authority/model.ts';
import { HOST, type Hosting, nextTurn } from '../authority/parts.ts';
import { registryOf } from '../authority/programs.ts';
import { fieldOperationOf, operationCallOf, rootOf, viewRequestOf } from '../authority/requests.ts';
import { routeRegistryOf } from '../authority/route-registry.ts';
import { sharedEventStream } from '../authority/shared-events.ts';
import type { SiteFetch } from '../authority/shared-generate.ts';
import type {
  AuthorityRpc,
  Caller,
  PublicView,
  RenderWire,
  SessionId,
  SharedRenderWire,
  SignedIn,
} from '../client/contract.ts';
import type { PublicPage } from '../delivery/site.ts';
import type {
  FieldOperation,
  FieldReceipt,
  OperationCall,
  OperationReceipt,
  PartsAnswer,
  RenderResult,
  Result,
  RootRequest,
  ViewRequest,
} from '../program.ts';
import type {
  GateAnswer,
  GateRequest,
  GuardAnswer,
  GuardRequest,
  SharedRenderAnswer,
  SharedRenderRequest,
} from '../routing.ts';
import { ObjectAlarm, scheduleExternalAlarm } from './alarm.ts';
import { DELIVERY_DELAY_MS, pagesOf, SiteDelivery } from './delivery.ts';
import { type AuthorityEnv, siteOf } from './env.ts';
import { durableObjectSql } from './sql.ts';
import { EventStreams } from './stream.ts';

/**
 * The authority as a Durable Object: the engine the Node authority runs (`AuthorityEngine`), over
 * the object's own SQLite, answering the application's server over its binding. Its RPC methods are
 * the client contract's (`AuthorityClient`): a page's root rendered once, with every reactive
 * component its tree renders, at one revision; a write to a field through a binding the render
 * issued; a server operation, run once however often it is sent; and the event stream a page
 * follows its root by. Every one answers a `Result`: a refusal of the authority's is an answer,
 * which the caller reads by its status and code — across an RPC a thrown error is no
 * `AuthorityError` on the caller's side, whatever fields of it the runtime carries. Anything else
 * thrown is a fault, and is thrown — for the caller, an answer it never had.
 *
 * One object is the whole authority — every session, record and change of the application, for
 * every component and server operation it compiled — and every deployment of the application
 * reaches it by one name (`AUTHORITY_OBJECT_NAME`). It delivers its own change log to the
 * application from its alarm (`delivery.ts`).
 */

/**
 * What the object runs, as a compile registers it (`<out>/authority.mts`): every component's
 * program, the `'use server'` modules they import, the application's database, and the build.
 */
export type AuthorityApplication = Application;

export interface AuthorityObjectOptions extends Omit<FaultOptions, 'onError'> {
  /**
   * The application's hook for the authority's errors (`OnError`), given the object's environment
   * as a third argument: a reporter's key and host are there. A hook of two parameters is as
   * before.
   */
  readonly onError?: ObjectOnError | undefined;
  /**
   * How long after a commit the change log goes out; the commits within it go in one request. A
   * second unless given.
   */
  readonly deliveryDelayMs?: number;
  /**
   * The pages the application renders without a session (`/public`), each with the records whose
   * public fields it shows: a delivery waits for a page to show a change to one of them, and a new
   * deployment has its pages checked. Without any, the site is told of each change, and that is
   * all.
   */
  readonly pages?: readonly PublicPage[];
  /** How often each store's change log is read while a stream follows: a second unless given. */
  readonly externalPollMs?: number | undefined;
}

/** The object's environment, as its hook is told of it: its bindings, whatever they are. */
type StoreEnv = AuthorityEnv & Readonly<Record<string, unknown>>;

/** `OnError` of an object: it is also told the object's environment. */
type ObjectOnError = (
  error: unknown,
  event: AuthorityErrorEvent,
  env: StoreEnv,
) => void | Promise<void>;

/** What the object counts: the engine's figures, and the event streams open now. */
export interface AuthorityStats extends Stats {
  readonly streams: number;
}

interface AuthoritySetup extends AuthorityApplication, Omit<FaultOptions, 'onError'> {
  readonly onError?: ObjectOnError | undefined;
  readonly deliveryDelayMs?: number | undefined;
  readonly pages: readonly PublicPage[];
  readonly externalPollMs?: number | undefined;
}

/**
 * `onError`, whose answer the object is kept for: a promise (or any thenable) passed to
 * `waitUntil` prevents the object's eviction until it settles, or for up to 15 minutes, whichever
 * comes first, which a promise that waits on no I/O (a timer) is not kept by otherwise. Its
 * rejection is kept from the runtime: the engine logs it.
 */
export function waitingFor(
  ctx: DurableObjectState,
  onError: ObjectOnError,
  env: StoreEnv,
): OnError {
  return (error, event) => {
    // Normalized once: a thenable that is no promise would run its `then` for each who awaits it.
    // eslint-disable-next-line promise/no-promise-in-callback -- the hook is the caller's callback
    const kept = Promise.resolve(onError(error, event, env));
    ctx.waitUntil(settled(kept));
    return kept;
  };
}

/** `work`, whatever it comes to. */
async function settled(work: void | PromiseLike<void>): Promise<void> {
  try {
    await work;
  } catch {
    // Logged by the engine.
  }
}

/** How often a shared view's stream with nothing to say says so. */
const HEARTBEAT_MS = 15_000;
/** Where the object's storage notes the build whose change log it made: its start need not wait. */
const LOG_MADE = 'reactive-state:log-made';
/** How often the object prunes the change log of a database it opened, from its alarm. */
const PRUNE_EVERY_MS = 600_000;
/**
 * How long the object's start waits for its database's change log, at most: a third of the 30 s
 * Cloudflare lets `blockConcurrencyWhile` wait before it resets the object. Past it, the log is
 * made on while calls go on.
 */
const OPEN_WAIT_MS = 10_000;

/** Waits for `work`, at most `milliseconds`: what is not done then goes on, unwaited. */
async function within(work: Promise<void>, milliseconds: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, milliseconds);
  });
  try {
    await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * How the object asks its site for a route's page, to make a shared view's artifacts of: the site
 * its change log goes to, through the project's access protection where it has a bypass; none for
 * an object that knows no site, which makes no artifact.
 */
function siteFetchOf(env: AuthorityEnv): SiteFetch | undefined {
  const site = siteOf(env);
  if (site.kind !== 'site') {
    return undefined;
  }
  const bypass = site.bypass === undefined ? {} : { [site.bypass.header]: site.bypass.value };
  return async (path, headers, signal) => {
    return fetch(`${site.origin}${path}`, {
      headers: { ...headers, ...bypass },
      redirect: 'manual',
      ...(signal !== undefined && { signal }),
    });
  };
}

/** A call's answer as a `Result`: the authority's refusals included, and nothing else caught. */
export async function answer<T>(body: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await body() };
  } catch (error) {
    if (error instanceof AuthorityError) {
      return { code: error.code, message: error.message, ok: false, status: error.status };
    }
    throw delivered(error);
  }
}

/**
 * What a fault is delivered as: a copy of its name, message and stack, made before anything
 * awaits. The application's `onError` is told of the error itself, on a later turn, and may change
 * it; nothing the call awaits after (the delivery's arming) can then change what it answers.
 */
function delivered(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  // Of the same class (`instanceof`), with the fields it had when it was met, copied once.
  const copy: Error = new Error(error.message);
  Object.setPrototypeOf(copy, Reflect.getPrototypeOf(error));
  // Every own property, as the error had it: `cause`, an aggregate's `errors`, the application's.
  return Object.defineProperties(copy, {
    ...Object.getOwnPropertyDescriptors(error),
    name: { configurable: true, value: error.name, writable: true },
    stack: { configurable: true, value: error.stack, writable: true },
  });
}

/**
 * The parts a render deferred, on a stream of their own across the RPC, which carries no promise:
 * one line of JSON, written once the authority has rendered them, in the turn it answered in. The
 * stream is pulled in the request it is of — the render's — and waits there on the turn's promise,
 * as a stream of events waits on a commit's.
 */
function partsStreamOf(parts: Promise<Result<PartsAnswer>>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      controller.enqueue(new TextEncoder().encode(`${JSON.stringify(await parts)}\n`));
      controller.close();
    },
  });
}

/** A render as it crosses the RPC: the parts it deferred on their stream (`RenderWire`). */
function wired({ parts, ...result }: RenderResult): RenderWire {
  return parts === undefined ? result : { ...result, partsStream: partsStreamOf(parts) };
}

/** A route's render as it crosses the RPC: its render as `RenderWire` (`SharedRenderWire`). */
function wiredShared(rendered: SharedRenderAnswer): SharedRenderWire {
  return { ...rendered, result: wired(rendered.result) };
}

export class AuthorityObject extends DurableObject<AuthorityEnv> implements AuthorityRpc {
  readonly #engine: AuthorityEngine;
  readonly #streams: EventStreams;
  readonly #delivery: SiteDelivery;
  /** The object's one alarm, which its database's log is pruned at too. */
  readonly #alarm: ObjectAlarm;
  /** What the application's database brings, of one of `reactiveDb`'s: its log. */
  readonly #host: DatabaseHost | undefined;
  /** How the object tells the application's `onError` of what its own work of the log meets. */
  readonly #report: Report;
  /** The object's storage, and the build it runs: what notes the log it made (`LOG_MADE`). */
  readonly #storage: DurableObjectStorage;
  readonly #buildId: string | undefined;
  /** Where the object keeps what runs on beside a call (`waitUntil`). */
  readonly #keep: (work: Promise<void>) => void;
  /** Whether the log was made before, and its making again is owed to the first render. */
  #owed = false;
  /** Whether the database's change log is made, and its making under way, and since when. */
  #open = false;
  #opening: Promise<void> | undefined;
  #openingSince = 0;
  /** Whether the alarm of its first prune is armed, which a storage that failed it may not have. */
  #armed = false;
  /** When the object last pruned its database's change log, by its clock. */
  #prunedAt = 0;

  constructor(ctx: DurableObjectState, env: AuthorityEnv, setup: AuthoritySetup) {
    super(ctx, env);
    this.#host = hostOf(setup.database);
    const onError =
      setup.onError === undefined ? undefined : waitingFor(ctx, setup.onError, env as StoreEnv);
    this.#report = reporterOf(onError);
    this.#storage = ctx.storage;
    this.#buildId = setup.buildId;
    this.#keep = (work) => {
      ctx.waitUntil(work);
    };
    // Before the start below, which asks the log of the alarm, not after: a runtime that calls
    // `blockConcurrencyWhile`'s callback at once, and not once the constructor ends as workerd
    // does, would else find none.
    const alarm = new ObjectAlarm(ctx.storage);
    this.#alarm = alarm;
    const host = this.#host;
    if (host !== undefined) {
      // A log this object made for this build is there: no call waits for a round trip of D1's
      // before its first byte. It is made again beside the first render (`#remadeAt`), as a
      // migration may have dropped what makes it log, and an alarm that wakes the object with no
      // page to render leaves it be.
      if (setup.buildId !== undefined && ctx.storage.kv.get(LOG_MADE) === setup.buildId) {
        this.#open = true;
        this.#owed = true;
      }
      // As Cloudflare starts an object: each call waits for what `blockConcurrencyWhile` runs, and
      // `#opened` rejects nothing, which would reset the object, nor waits past the time Cloudflare
      // resets it at.
      // eslint-disable-next-line sonarjs/no-async-constructor, @typescript-eslint/no-floating-promises -- see above
      ctx.blockConcurrencyWhile(async () => this.#opened());
    }
    const site = siteFetchOf(env);
    // Of no site to make a shared view's artifacts of, no view is shared: each is its request's.
    const sharing = site === undefined ? false : setup.shareViews;
    // Opened synchronously, as the object's storage is read: the schema is applied as the engine's
    // database opens, in one transaction, and the data is the object's from then on. A database of
    // another schema is refused, and the object with it, rather than read as something else.
    const sql = durableObjectSql(ctx.storage);
    const options: AuthorityEngineOptions & Hosting = {
      buildId: setup.buildId,
      database: setup.database,
      [HOST]: {
        // A render's second step begins once its answer is out: the output gate holds an answer
        // until what was written before it is confirmed — its first step's own writes among it —
        // which a step that never yields would hold back in turn.
        confirmed: async () => ctx.storage.sync(),
        // And runs on after the answer: the object is not let go of meanwhile.
        keep: (work) => {
          ctx.waitUntil(work);
        },
      },
      // The external stores' turns: the object's one alarm, shared with delivery, armed once what
      // the answer wrote is confirmed; and a read that runs on after an answer, kept meanwhile.
      externalHost: {
        keep: (work) => {
          ctx.waitUntil(work);
        },
        schedule: async (at) => scheduleExternalAlarm(ctx.storage, alarm, at),
      },
      middleware: setup.middleware,
      operations: setup.operations,
      programs: setup.programs,
      routes: setup.routes,
      ...(setup.sessions !== undefined && { sessions: setup.sessions }),
      ...(onError !== undefined && { onError }),
      ...(sharing !== undefined && { shareViews: sharing }),
      diagnosticsEveryMs: diagnosticsEveryOf(env.REACTIVE_DIAGNOSTICS),
      externalPollMs: setup.externalPollMs,
      sql,
    };
    this.#engine = new AuthorityEngine(options);
    this.#engine.site(site);
    this.#streams = new EventStreams(this.#engine);
    this.#delivery = new SiteDelivery({
      alarm,
      delayMs: setup.deliveryDelayMs ?? DELIVERY_DELAY_MS,
      engine: this.#engine,
      env,
      pages: setup.pages,
      sql,
      storage: ctx.storage,
    });
    this.#engine.onCommit(() => {
      this.#delivery.committed();
    });
    this.#delivery.resume();
  }

  /**
   * Has the change log made again beside the call, once, of an object that made it before, after the
   * first render has asked D1 for what it reads: the making is a batch of writes, which what the render
   * asks would wait behind on the same database. A change made between the two is seen all the same:
   * the making logs an entry of each table, which what read the table renders again for. Where it
   * cannot be made it is said, and the next call that asks makes it, as of a log never made.
   */
  #remadeAt(): void {
    const host = this.#host;
    if (host === undefined || !this.#owed) return;
    this.#owed = false;
    this.#keep(this.#remade(host));
  }

  /** Makes the change log again, of an object that made it before: say where it cannot. */
  async #remade(host: DatabaseHost): Promise<void> {
    try {
      await host.open();
    } catch (error) {
      this.#open = false;
      // eslint-disable-next-line no-console
      console.error(
        `The change log of the application's database could not be made again: ${describeThrown(error)}. Run the application's migrations: the next render makes it.`,
      );
    }
  }

  /**
   * Makes the change log of the database, of one of `reactiveDb`'s, unless it is made: where it
   * cannot be, of tables the application's migrations have not made yet, says why, and asks again
   * at the next render — a page's first call, a route's root's (`renderShared`) too — or alarm —
   * where what the object follows is read — while every other call goes on. The alarm of its first
   * prune is armed with it, and asked again by the same calls where the storage failed it, whether
   * or not the log is made: with no other alarm armed, none would prune the log again.
   */
  async #opened(): Promise<void> {
    const host = this.#host;
    if (host === undefined || (this.#open && this.#armed)) return;
    if (this.#opening === undefined) this.#openingSince = Date.now();
    this.#opening ??= (async () => {
      try {
        if (!this.#open) {
          try {
            await host.open();
            this.#open = true;
            if (this.#buildId !== undefined) this.#storage.kv.put(LOG_MADE, this.#buildId);
          } catch (error) {
            // eslint-disable-next-line no-console
            console.error(
              `The change log of the application's database could not be made: ${describeThrown(error)}. Run the application's migrations: the next render makes it.`,
            );
          }
        }
        // Its first prune, or else its next try of a log it could not make, of no call to ask. Said,
        // not thrown: `blockConcurrencyWhile` resets the object of a callback that throws, and a call
        // that asked for the log would fail of an alarm, when the log is made all the same.
        try {
          await this.#alarm.arm(Date.now() + PRUNE_EVERY_MS);
          this.#armed = true;
        } catch (error) {
          // eslint-disable-next-line no-console
          console.error(
            `The alarm that prunes the change log could not be armed: ${describeThrown(error)}. The next render arms it.`,
          );
        }
      } finally {
        this.#opening = undefined;
      }
    })();
    // The log is there (made before, as far as it is known): what is still made, the alarm, goes on
    // beside the call.
    if (this.#open) return;
    // Of every call that asks, `OPEN_WAIT_MS` at most of its making's start: past it, the calls go
    // on as it is made.
    await within(this.#opening, this.#openingSince + OPEN_WAIT_MS - Date.now());
  }

  /**
   * Prunes the change log of the database the object opened, at most every `PRUNE_EVERY_MS`: a
   * failure is told to the application's `onError`, or logged where it has none, and the next prune
   * is the next one due.
   */
  async #pruned(): Promise<void> {
    const host = this.#host;
    const now = Date.now();
    if (host === undefined || now - this.#prunedAt < PRUNE_EVERY_MS) return;
    this.#prunedAt = now;
    try {
      await host.prune();
    } catch (error) {
      this.#report(
        error,
        { kind: 'log' },
        `Pruning the change log failed: ${describeThrown(error)}`,
      );
    }
  }

  /**
   * A call that may commit, answered once the delivery its commit asks for is armed: an object
   * reset in between would otherwise have a change the site takes only once it starts again. A
   * fault is thrown only then too, since an operation commits before what it does after may fault.
   */
  async #committing<T>(body: () => Promise<T>): Promise<Result<T>> {
    try {
      return await answer(body);
    } finally {
      await this.#delivery.armed();
    }
  }

  /**
   * Notes a render's caller for the delivery (`noteCaller`): before the render is answered, where it
   * deferred nothing; after its parts, where it deferred some, under the object's keep — what the
   * note writes would hold the answer back until it is confirmed, and the parts wait for the answer
   * to be out. The check is the delivery's own business either way, asked again by the next render
   * where an object reset in between never made it.
   */
  async #noted(caller: Caller | undefined, parts: Promise<unknown> | undefined): Promise<void> {
    if (parts === undefined) {
      await this.#delivery.noteCaller(caller);
      return;
    }
    this.ctx.waitUntil(
      (async () => {
        await parts;
        // The parts' line goes out before anything the note writes would hold it back.
        await nextTurn();
        await this.#delivery.noteCaller(caller);
      })(),
    );
  }

  async login(user: string): Promise<Result<SignedIn>> {
    return answer(async () => this.#engine.login(user));
  }

  async logout(session: SessionId): Promise<Result<null>> {
    return this.#committing(async () => {
      await this.#engine.logout(session);
      return null;
    });
  }

  /**
   * Reads each external store's change log now, and announces what it says changed: for the
   * application's own code, after a write of its own, which would else be read within a second.
   */
  async poke(): Promise<Result<null>> {
    return this.#committing(async () => {
      await this.#engine.poke();
      return null;
    });
  }

  /** Ends every session the application's server asserted under `key`, and their streams. */
  async endSession(key: string): Promise<Result<null>> {
    return this.#committing(async () => {
      await this.#engine.endSession(key);
      return null;
    });
  }

  /**
   * A page's root and every reactive component its tree renders, for the session, at one
   * revision: the tree, and the frame it is shown at — and the parts it deferred, where it was asked
   * to defer, on a stream after it (`RenderWire`). A deployment the object has not heard from has
   * its pages checked (`#noted`). The root is read for its fields alone (`rootOf`), whatever else
   * the caller's object carried across the RPC.
   */
  async render(
    session: SessionId,
    root: RootRequest,
    caller?: Caller,
  ): Promise<Result<RenderWire>> {
    await this.#opened();
    const rendered = await answer(async () => this.#engine.render(session, rootOf(root)));
    this.#remadeAt();
    await this.#noted(caller, rendered.ok ? rendered.value.parts : undefined);
    return rendered.ok ? { ok: true, value: wired(rendered.value) } : rendered;
  }

  /**
   * The root a frame's subscription names, rendered again for the view a page shows, as it crossed
   * the RPC: nothing but the request's own fields (`viewRequestOf`).
   */
  async view(
    session: SessionId,
    request: ViewRequest,
    caller?: Caller,
  ): Promise<Result<RenderResult>> {
    const answered = await answer(async () => this.#engine.view(session, viewRequestOf(request)));
    await this.#delivery.noteCaller(caller);
    return answered;
  }

  /**
   * One write to a field, as it crossed the RPC: its `value`, for a `set`, reaches the engine as the
   * caller sent it, and nothing but the fields a write names (`fieldOperationOf`).
   */
  async update(session: SessionId, operation: FieldOperation): Promise<Result<FieldReceipt>> {
    return this.#committing(async () => this.#engine.update(session, fieldOperationOf(operation)));
  }

  /**
   * One server operation, as it crossed the RPC: the fields an operation names alone
   * (`operationCallOf`), its arguments each a form's entries or JSON, and the application's
   * preparation of it (`prepared`) as JSON, which the object keeps nowhere.
   */
  async operate(session: SessionId, call: OperationCall): Promise<Result<OperationReceipt>> {
    return this.#committing(async () => this.#engine.operate(session, operationCallOf(call)));
  }

  /** A record's public fields, and not what the authority's cache made of them. */
  async publicView(table: string, id: string): Promise<Result<PublicView>> {
    return answer(async (): Promise<PublicView> => {
      const snapshot = await this.#engine.publicSnapshot(table, id);
      return {
        id: snapshot.id,
        resultVersion: snapshot.resultVersion,
        revision: snapshot.revision,
        table: snapshot.table,
        values: snapshot.values,
      };
    });
  }

  /**
   * The session's event stream for a rendered root, by the subscription its frame was issued with.
   * The root is rendered before the stream is handed over: a refusal of it is answered as one, and
   * no stream is left open for it.
   */
  async events(
    session: SessionId,
    subscription: string,
  ): Promise<Result<ReadableStream<Uint8Array>>> {
    return answer(async () => this.#streams.open(session, subscription));
  }

  /**
   * A route's root as its page renders it: the shared view, or the session's render of a route that
   * is the request's or of props of no view — the request read for the fields it names alone
   * (`sharedRequestOf`). A deployment the object has not heard from has its pages checked, as a
   * `render` has them.
   */
  async renderShared(
    session: SessionId,
    request: SharedRenderRequest,
    caller?: Caller,
  ): Promise<Result<SharedRenderWire>> {
    await this.#opened();
    const rendered = await answer(async () => this.#engine.renderShared(session, request));
    this.#remadeAt();
    await this.#noted(caller, rendered.ok ? rendered.value.result.parts : undefined);
    return rendered.ok ? { ok: true, value: wiredShared(rendered.value) } : rendered;
  }

  /** A route's gate's answer to a request for its page. */
  async gate(request: GateRequest): Promise<Result<GateAnswer>> {
    return answer(async () => this.#engine.gate(request));
  }

  /**
   * A route's guards, run for the session as a render of its root runs them: the request read for
   * the route and the URL alone (`guardRequestOf`), the route's params read of the URL.
   */
  async guardRoute(session: SessionId, request: GuardRequest): Promise<Result<GuardAnswer>> {
    return answer(async () => this.#engine.guardRoute(session, request));
  }

  /** A shared view's event stream, by the token its page holds: no session reads it. */
  async sharedEvents(view: string, head?: true): Promise<Result<ReadableStream<Uint8Array>>> {
    return answer(async () => {
      if (head === true) {
        await this.#engine.checkShared(view);
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.close();
          },
        });
      }
      return sharedEventStream(await this.#engine.followShared(view), HEARTBEAT_MS);
    });
  }

  /** The engine's figures and the open streams, as the Node authority's `/internal/stats`. */
  async stats(): Promise<AuthorityStats> {
    const stats = await this.#engine.stats();
    return { ...stats, streams: this.#streams.size + stats.sharedStreams };
  }

  override async alarm(): Promise<void> {
    await this.#opened();
    await Promise.all([this.#engine.pollExternal(), this.#delivery.run()]);
    // After the log's read: what it prunes is read by then.
    await this.#pruned();
    // Of no other to arm one, as of no page that reads and no commit, the next prune's own.
    if (this.#host !== undefined) await this.#alarm.arm(this.#prunedAt + PRUNE_EVERY_MS);
  }
}

/** A class of the authority's object for one application, as a Worker exports it. */
export type AuthorityObjectClass = new (
  ctx: DurableObjectState,
  env: AuthorityEnv,
) => AuthorityObject;

/**
 * The authority's Durable Object for an application — what its compile registered, and its
 * database — for a Worker to export under the class name its binding names: a Durable Object
 * module is `authorityObject({ buildId, database, operations, programs })` of the compile's
 * `<out>/authority.mts`, with its public pages, if it has any.
 *
 * What it is given is checked here, as the Worker loads, and not only as the object first starts:
 * a program compiled for another protocol or another build, a server operation module that is
 * none, a declaration that is no `database()`'s, or a page the object could never see show a
 * change fails the Worker's own start, with why, rather than every request — or every delivery —
 * after it.
 */
export function authorityObject(
  application: AuthorityApplication,
  options: AuthorityObjectOptions = {},
): AuthorityObjectClass {
  const { buildId, database, middleware, operations, programs, routes, sessions, shareViews } =
    application;
  routeRegistryOf(
    { middleware, routes, shareViews },
    registryOf({ buildId, operations, programs }),
  );
  const pages = pagesOf(options.pages ?? [], database);
  const { deliveryDelayMs, externalPollMs, onError } = options;
  const setup = {
    buildId,
    database,
    deliveryDelayMs,
    externalPollMs,
    middleware,
    onError,
    operations,
    pages,
    programs,
    routes,
    sessions,
    shareViews,
  };
  return class extends AuthorityObject {
    constructor(ctx: DurableObjectState, env: AuthorityEnv) {
      super(ctx, env, setup);
    }
  };
}
