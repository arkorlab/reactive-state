import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AuthorityEngine as Engine } from '../src/authority/engine.ts';
import { refusal } from '../src/authority/errors.ts';
import { Engine as NodeEngine } from '../src/authority/index.ts';
import type { CommitEvent, Watched } from '../src/authority/model.ts';
import { openEventStream } from '../src/authority/sse.ts';
import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  PROTOCOL_VERSION,
  type RenderScope,
} from '../src/program.ts';
import { boolean, currentUser, database, forbidden, table, text } from '../src/server/index.ts';

/** The record the followed root read, and the one it did not. */
const READ = 'todos:t1';
const UNREAD = 'todos:t3';

/** The build of the authority a stream follows a root of, where a test runs one. */
const BUILD = 'b_sse';

const db = database(
  { projects: table({ published: boolean(), title: text({ maxLength: 200 }) }) },
  { seed: { projects: { p1: { published: true, title: 'Development' } } } },
);

/** A project's public board as a page's root, judged alike: refused where it is not published. */
const board: ComponentProgram = {
  buildId: BUILD,
  component: 'components/board',
  evaluate: async (props: Readonly<Record<string, unknown>>, $: RenderScope) => {
    const project = await db.projects.get(String(props['projectId']));
    if (project?.published !== true) {
      forbidden();
    }
    return $.h('section', null, project.title);
  },
  protocolVersion: PROTOCOL_VERSION,
  shareable: true,
  updaters: {},
  writable: [],
};

/** The viewer's own part of a hub, which a session's render asked to defer leaves for after it. */
const mine: ComponentProgram = {
  buildId: BUILD,
  component: 'components/mine',
  evaluate: async (_props: Readonly<Record<string, unknown>>, $: RenderScope) => {
    const user = await currentUser();
    return $.h('p', null, user?.id ?? 'nobody');
  },
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

/** A hub of the board: the board, and the viewer's own part inside a `<Suspense>`. */
const hub: ComponentProgram = {
  buildId: BUILD,
  component: 'components/hub',
  evaluate: (props: Readonly<Record<string, unknown>>, $: RenderScope) => {
    const part = $.h(componentRef(mine.component), {});
    const boundary = $.h(moduleRef('react', 'Suspense'), { fallback: null }, part);
    return $.h(
      'main',
      null,
      $.h(componentRef(board.component), { projectId: props['projectId'] }),
      boundary,
    );
  },
  protocolVersion: PROTOCOL_VERSION,
  updaters: {},
  writable: [],
};

/** An authority of the board, which a server operation unpublishes a project of. */
function boardAuthority(): NodeEngine {
  const engine = new NodeEngine({
    buildId: BUILD,
    database: db,
    operations: {
      'actions/projects': {
        async unpublish(id: unknown): Promise<void> {
          await db.transaction(async () => {
            await db.projects.update(String(id), { published: false });
          });
        },
      },
    },
    programs: [board, hub, mine],
  });
  onTestFinished(async () => {
    await engine.close();
  });
  return engine;
}

/**
 * A render of the root at `revision` showing `digest`, which depends on `READ` alone, for a page
 * that shows `shown`.
 */
function watched(revision: number, digest: string): Watched {
  return {
    dependsOn: (event) => event.changed.includes(READ),
    digest,
    issued: 'shown',
    revision,
    status: 'rendered',
  };
}

/**
 * A response whose client takes nothing written until the test says, as a slow client's does — or,
 * made not `full`, takes everything at once.
 */
// eslint-disable-next-line unicorn/prefer-event-target -- a Node response is an EventEmitter, which the stream listens to
class SlowResponse extends EventEmitter {
  #full: boolean;
  readonly destroyed = false;
  readonly socket = { destroyed: false };
  readonly written: string[] = [];
  ended = false;

  constructor(full = true) {
    super();
    this.#full = full;
  }

  writeHead(): this {
    return this;
  }

  write(chunk: string): boolean {
    this.written.push(chunk);
    return !this.#full;
  }

  end(): void {
    this.ended = true;
    this.emit('close');
  }

  /** The client takes what was written, and takes what comes next at once. */
  drain(): void {
    this.#full = false;
    this.emit('drain');
  }

  /** The frames written, by their revision. */
  frames(): readonly number[] {
    return this.written
      .filter((chunk) => chunk.startsWith('event: frame'))
      .map((chunk) => {
        const data = JSON.parse(chunk.split('data: ', 2)[1] ?? '{}') as {
          frame: { revision: number };
        };
        return data.frame.revision;
      });
  }
}

/**
 * An authority as a stream sees one, at `revision`: it renders the root as `render` does, and
 * announces each commit, as changing `READ` unless it says otherwise.
 */
function authority(
  render: () => Promise<Watched>,
  revision = 0,
): {
  readonly engine: Engine;
  readonly commit: (changed?: readonly string[]) => void;
  readonly watch: ReturnType<typeof vi.fn>;
} {
  const listeners = new Set<(event: CommitEvent) => void>();
  const watch = vi.fn(render);
  const engine = {
    onCommit: (listener: (event: CommitEvent) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    // What a stream holds while it is open: the external stores' logs followed, of which it has none.
    following: () => unfollowed,
    revision: () => revision,
    watch,
  } as unknown as Engine;
  return {
    commit: (changed = [READ]) => {
      for (const listener of listeners) {
        listener({ changed, kind: 'state', revision: 1, rows: [] });
      }
    },
    engine,
    watch,
  };
}

/** The end of a following the fake engine never began. */
function unfollowed(): void {
  // Nothing was followed.
}

/** Opens a stream of the root onto `res`, whose page shows what `initial` was issued for. */
function open(engine: Engine, res: SlowResponse, initial: Watched = watched(0, 'shown')): void {
  // eslint-disable-next-line unicorn/prefer-event-target -- a Node request is an EventEmitter too
  const req = Object.assign(new EventEmitter(), { destroyed: false });
  openEventStream(req as unknown as IncomingMessage, res as unknown as ServerResponse, {
    engine,
    expiresIn: 60_000,
    initial,
    release: vi.fn<() => void>(),
    sessionId: 'session',
    streams: new Set(),
    subscription: 'subscription',
  });
}

describe('an event stream', () => {
  it('says `denied` of a render that refuses the root to the viewer, for the page to hide it at once', () => {
    const res = new SlowResponse(false);
    const refused: Watched = { ...watched(3, 'refused'), status: 'forbidden' };

    open(authority(() => Promise.resolve(refused)).engine, res, refused);

    expect(res.written.filter((chunk) => chunk.startsWith('event: denied'))).toHaveLength(1);
    expect(res.frames()).toStrictEqual([]);

    res.end();
  });

  it('says `denied` of a root judged alike for every viewer once it refuses the viewer, as of any root', async () => {
    const engine = boardAuthority();
    const alice = (await engine.login('alice')).sessionId;
    const { frame } = await engine.render(alice, {
      build: BUILD,
      component: board.component,
      props: { projectId: 'p1' },
    });
    await engine.operate(alice, {
      args: [{ json: 'p1' }],
      build: BUILD,
      module: 'actions/projects',
      name: 'unpublish',
      operationId: 'op-unpublish',
    });
    const res = new SlowResponse(false);

    open(engine, res, await engine.watch(alice, frame.subscription));

    expect(res.written.filter((chunk) => chunk.startsWith('event: denied'))).toHaveLength(1);
    expect(res.frames()).toStrictEqual([]);

    res.end();
  });

  it('announces at once a render that shows something other than the page, and nothing otherwise', () => {
    const behind = new SlowResponse(false);
    const current = new SlowResponse(false);

    open(authority(() => Promise.resolve(watched(2, 'newer'))).engine, behind, watched(2, 'newer'));
    open(authority(() => Promise.resolve(watched(0, 'shown'))).engine, current);

    expect(behind.frames()).toStrictEqual([2]);
    expect(current.frames()).toStrictEqual([]);

    behind.end();
    current.end();
  });

  it('renders the root again for a commit to what it read, and for none other', async () => {
    const { commit, engine, watch } = authority(() => Promise.resolve(watched(1, 'changed')));
    const res = new SlowResponse(false);
    open(engine, res);

    commit([UNREAD]);
    commit(['session:another']);
    await sleep(10);

    expect(watch).not.toHaveBeenCalled();

    commit([READ]);

    await vi.waitFor(() => {
      expect(res.frames()).toStrictEqual([1]);
    });

    expect(watch).toHaveBeenCalledExactlyOnceWith('session', 'subscription');

    res.end();
  });

  it('announces a render again only where it shows something else', async () => {
    let digest = 'shown';
    const { commit, engine, watch } = authority(() => Promise.resolve(watched(1, digest)));
    const res = new SlowResponse(false);
    open(engine, res);

    commit();
    await vi.waitFor(() => {
      expect(watch).toHaveBeenCalledTimes(1);
    });
    digest = 'changed';
    commit();

    await vi.waitFor(() => {
      expect(res.frames()).toStrictEqual([1]);
    });

    expect(watch).toHaveBeenCalledTimes(2);

    res.end();
  });

  it('renders nothing for a client that has yet to take the last frame, and the newest once it has', async () => {
    const { commit, engine, watch } = authority(() => Promise.resolve(watched(3, 'newest')));
    const res = new SlowResponse();
    open(engine, res, watched(1, 'older'));

    commit();
    commit();
    commit();
    await sleep(10);

    expect(watch).not.toHaveBeenCalled();
    expect(res.frames()).toStrictEqual([1]);

    res.drain();

    await vi.waitFor(() => {
      expect(res.frames()).toStrictEqual([1, 3]);
    });

    expect(watch).toHaveBeenCalledExactlyOnceWith('session', 'subscription');

    res.end();
  });

  it('ends with `revoked` when a render is refused the session, at the revision it was refused at, and without it on a fault', async () => {
    const signedOut = 'Sign in first.';
    const refused = authority(() => Promise.reject(refusal(401, 'UNAUTHENTICATED', signedOut)), 6);
    const failed = authority(() => Promise.reject(new Error('did not settle within 5000 ms')));
    const revokedRes = new SlowResponse(false);
    const failedRes = new SlowResponse(false);
    open(refused.engine, revokedRes);
    open(failed.engine, failedRes);

    refused.commit();
    failed.commit();

    await vi.waitFor(() => {
      expect(revokedRes.ended && failedRes.ended).toBe(true);
    });

    expect(revokedRes.written.at(-1)).toBe(
      `event: revoked\ndata: ${JSON.stringify({ code: 'UNAUTHENTICATED', error: signedOut, revision: 6 })}\n\n`,
    );
    // A fault ends this stream alone: the browser opens another, whose render may well succeed.
    expect(failedRes.written.some((chunk) => chunk.startsWith('event: revoked'))).toBe(false);
  });

  it('says, as it ends with `revoked` for a session signed out, the revision of the sign-out', async () => {
    const engine = boardAuthority();
    const alice = (await engine.login('alice')).sessionId;
    const { frame } = await engine.render(alice, {
      build: BUILD,
      component: board.component,
      props: { projectId: 'p1' },
    });
    const res = new SlowResponse(false);
    // eslint-disable-next-line unicorn/prefer-event-target -- a Node request is an EventEmitter too
    const req = Object.assign(new EventEmitter(), { destroyed: false });
    openEventStream(req as unknown as IncomingMessage, res as unknown as ServerResponse, {
      engine,
      expiresIn: 60_000,
      initial: await engine.watch(alice, frame.subscription),
      release: vi.fn<() => void>(),
      sessionId: alice,
      streams: new Set(),
      subscription: frame.subscription,
    });

    await engine.logout(alice);

    await vi.waitFor(() => {
      expect(res.ended).toBe(true);
    });

    expect(engine.revision()).toBeGreaterThan(frame.revision);
    expect(res.written.at(-1)).toBe(
      `event: revoked\ndata: ${JSON.stringify({ code: 'UNAUTHENTICATED', error: 'Sign in first.', revision: engine.revision() })}\n\n`,
    );
  });

  it('follows a render that deferred a part by the subscription of the rest, says it shows less than the whole, and ends with `revoked` once the session ends', async () => {
    const engine = boardAuthority();
    const alice = (await engine.login('alice')).sessionId;
    const rest = await engine.render(alice, {
      build: BUILD,
      component: hub.component,
      defer: true,
      props: { projectId: 'p1' },
    });
    await rest.parts;

    expect(rest.frame.deferred).toBe(true);

    const res = new SlowResponse(false);
    // eslint-disable-next-line unicorn/prefer-event-target -- a Node request is an EventEmitter too
    const req = Object.assign(new EventEmitter(), { destroyed: false });
    openEventStream(req as unknown as IncomingMessage, res as unknown as ServerResponse, {
      engine,
      expiresIn: await engine.expiresIn(alice, rest.frame.subscription),
      initial: await engine.watch(alice, rest.frame.subscription),
      release: vi.fn<() => void>(),
      sessionId: alice,
      streams: new Set(),
      subscription: rest.frame.subscription,
    });

    // The authority renders the root whole, which shows more than the rest did.
    expect(res.frames()).toStrictEqual([rest.frame.revision]);

    await engine.logout(alice);

    await vi.waitFor(() => {
      expect(res.ended).toBe(true);
    });

    expect(res.written.at(-1)).toMatch(/^event: revoked\n/u);
  });
});
