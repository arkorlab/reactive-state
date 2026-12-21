import type { IncomingMessage, ServerResponse } from 'node:http';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthorityEngine } from '../src/authority/engine.ts';
import type { CommitEvent, Watched } from '../src/authority/model.ts';
import { openEventStream } from '../src/authority/sse.ts';
import { EventStreams } from '../src/cloudflare/stream.ts';

const LIMIT = 256;
/** The visitors of none's share of the streams. */
const VISITORS = 128;
/** How a test names a visitor of none's subscription, which the fake engine counts as one. */
const VISITOR = 'visitor';
/** The subscription every visitor of none of one public page holds alike, and another. */
const PAGE = `${VISITOR}-page`;
const OTHER = `${VISITOR}-other`;
const FULL = { code: 'TOO_MANY_LIVE_STREAMS', status: 503 };
const initial: Watched = {
  dependsOn: () => false,
  digest: 'same',
  issued: 'same',
  revision: 1,
  status: 'rendered',
};

/** The end of a following the fake engine never began. */
function unfollowed(): void {
  // Nothing was followed.
}

function testEngine() {
  const listeners = new Set<(event: CommitEvent) => void>();
  const watch = vi.fn((): Promise<Watched> => Promise.resolve(initial));
  const expiresIn = vi.fn(() => Promise.resolve(60_000));
  const onCommit = vi.fn((listener: (event: CommitEvent) => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  });
  const engine = {
    // The place a session's stream takes in the authority, which these tests do not bound.
    admitStream: () => vi.fn<() => void>(),
    // A visitor of none's subscription, as the authority counts one: here, any a test names so.
    countsAsVisitor: (subscription: string) => subscription.startsWith(VISITOR),
    expiresIn,
    // What a stream holds while it is open: the external stores' logs followed, of which it has none.
    following: () => unfollowed,
    onCommit,
    revision: () => 1,
    watch,
  } as unknown as AuthorityEngine;
  return { engine, expiresIn, listeners, onCommit, watch };
}

class Events {
  readonly #listeners = new Map<string, (() => void)[]>();
  on(name: string, listener: () => void): void {
    const listeners = this.#listeners.get(name) ?? [];
    listeners.push(listener);
    this.#listeners.set(name, listeners);
  }
  emit(name: string): void {
    const listeners = this.#listeners.get(name);
    if (listeners !== undefined) {
      for (const listener of listeners) listener();
    }
  }
}

async function outcome<T>(promise: Promise<T>): Promise<T | Error> {
  try {
    return await promise;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * The streams a test opens, which it cancels as it ends, and its attempts at more: each one's
 * stream, kept to be cancelled too where it opened, or why it did not.
 */
function opening(streams: EventStreams) {
  const opened: ReadableStream<Uint8Array>[] = [];
  const attempts: Promise<ReadableStream<Uint8Array> | Error>[] = [];
  return {
    attempt: async (session: string | null, subscription: string) => {
      const attempted = outcome(streams.open(session, subscription));
      attempts.push(attempted);
      return attempted;
    },
    end: async () => {
      const settled = await Promise.all(attempts);
      for (const attempted of settled) {
        if (!(attempted instanceof Error)) opened.push(attempted);
      }
      await Promise.all(opened.map(async (stream) => stream.cancel()));
    },
    opened,
  };
}

class Request extends Events {
  destroyed = false;
}

class Response extends Events {
  destroyed = false;
  socket = { destroyed: false };
  headersSent = false;
  writeHead(): this {
    this.headersSent = true;
    return this;
  }
  write(): boolean {
    return true;
  }
  end(): this {
    this.destroyed = true;
    return this;
  }
}

describe('live stream capacity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('limits Node followers before headers or listeners and admits one after close', () => {
    const { engine, listeners, onCommit } = testEngine();
    const streams = new Set<ServerResponse>();
    const requests: Request[] = [];
    const open = (req: Request, res: Response): void => {
      openEventStream(req as unknown as IncomingMessage, res as unknown as ServerResponse, {
        engine,
        expiresIn: 60_000,
        initial,
        release: vi.fn<() => void>(),
        sessionId: null,
        streams,
        subscription: 'same',
      });
    };
    try {
      for (let index = 0; index < LIMIT; index += 1) {
        const req = new Request();
        requests.push(req);
        open(req, new Response());
      }

      expect(streams.size).toBe(LIMIT);

      const timers = vi.getTimerCount();
      const req = new Request();
      const res = new Response();
      requests.push(req);

      expect(() => {
        open(req, res);
      }).toThrow(expect.objectContaining({ status: 503, code: 'TOO_MANY_LIVE_STREAMS' }));
      expect(res.headersSent).toBe(false);
      expect(onCommit).toHaveBeenCalledTimes(LIMIT);
      expect(vi.getTimerCount()).toBe(timers);

      requests[0]?.emit('close');
      open(req, res);

      expect(streams.size).toBe(LIMIT);
    } finally {
      for (const req of requests) req.emit('close');
    }

    expect(listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('limits Cloudflare followers and admits one after cancellation', async () => {
    const { engine, listeners, onCommit } = testEngine();
    const streams = new EventStreams(engine);
    const opened: ReadableStream<Uint8Array>[] = [];
    let extraOutcome: Promise<ReadableStream<Uint8Array> | Error> | undefined;
    try {
      for (let index = 0; index < LIMIT; index += 1) opened.push(await streams.open(null, 'same'));

      expect(streams.size).toBe(LIMIT);

      const timers = vi.getTimerCount();
      const extra = streams.open(null, 'same');
      extraOutcome = outcome(extra);

      await expect(extra).rejects.toMatchObject({ status: 503, code: 'TOO_MANY_LIVE_STREAMS' });
      expect(onCommit).toHaveBeenCalledTimes(LIMIT);
      expect(vi.getTimerCount()).toBe(timers);

      await opened.pop()?.cancel();
      opened.push(await streams.open(null, 'same'));

      expect(streams.size).toBe(LIMIT);
    } finally {
      const unexpected = await extraOutcome;
      if (unexpected !== undefined && !(unexpected instanceof Error)) opened.push(unexpected);
      await Promise.all(opened.map(async (stream) => stream.cancel()));
    }

    expect(listeners.size).toBe(0);
    expect(streams.size).toBe(0);
  });

  it('reserves openings before watch and releases reservations and listeners on failure', async () => {
    const { engine, expiresIn, listeners, onCommit, watch } = testEngine();
    const streams = new EventStreams(engine);
    const deferred = Promise.withResolvers<Watched>();
    watch.mockImplementation(() => deferred.promise);
    const pending = Array.from({ length: LIMIT }, () => outcome(streams.open(null, 'same')));
    const extra = outcome(streams.open(null, 'same'));
    try {
      expect(streams.size).toBe(0);
      expect(onCommit).toHaveBeenCalledTimes(LIMIT);
      await expect(extra).resolves.toMatchObject({ status: 503, code: 'TOO_MANY_LIVE_STREAMS' });
    } finally {
      deferred.reject(new Error('watch failed'));
      await Promise.all([...pending, extra]);
    }

    expect(listeners.size).toBe(0);
    expect(streams.size).toBe(0);

    watch.mockResolvedValue(initial);
    expiresIn.mockRejectedValueOnce(new Error('expiry failed'));

    await expect(streams.open(null, 'same')).rejects.toThrow('expiry failed');

    expect(listeners.size).toBe(0);

    const reopened = await streams.open(null, 'same');

    expect(streams.size).toBe(1);

    await reopened.cancel();
  });

  describe('of visitors of none', () => {
    it('refuses a visitor of none past the visitors’ half, which leaves the other half for sessions', async () => {
      const { engine, listeners, watch } = testEngine();
      const streams = new EventStreams(engine);
      const { attempt, end, opened } = opening(streams);
      try {
        // One subscription, as a public page's visitors hold one: the visitors' whole half of it.
        for (let index = 0; index < VISITORS; index += 1) {
          opened.push(await streams.open(null, PAGE));
        }

        expect(streams.size).toBe(VISITORS);

        const watched = watch.mock.calls.length;

        await expect(attempt(null, PAGE)).resolves.toMatchObject(FULL);
        await expect(attempt(null, OTHER)).resolves.toMatchObject(FULL);
        // Refused before the authority renders the root for them.
        expect(watch).toHaveBeenCalledTimes(watched);

        for (let index = VISITORS; index < LIMIT; index += 1) {
          opened.push(await streams.open('session', 'same'));
        }

        expect(streams.size).toBe(LIMIT);
        await expect(attempt('session', 'same')).resolves.toMatchObject(FULL);
      } finally {
        await end();
      }

      expect(listeners.size).toBe(0);
      expect(streams.size).toBe(0);
    });

    it('lets streams of a session take the places the visitors leave', async () => {
      const { engine, listeners } = testEngine();
      const streams = new EventStreams(engine);
      const { attempt, end, opened } = opening(streams);
      const visiting = VISITORS / 2;
      try {
        for (let index = 0; index < visiting; index += 1) {
          opened.push(await streams.open(null, PAGE));
        }
        for (let index = visiting; index < LIMIT; index += 1) {
          opened.push(await streams.open('session', 'same'));
        }

        expect(streams.size).toBe(LIMIT);
        await expect(attempt(null, OTHER)).resolves.toMatchObject(FULL);
        await expect(attempt('session', 'same')).resolves.toMatchObject(FULL);

        // A session's place let go of is anybody's: a visitor's too, within the visitors' half.
        await opened.pop()?.cancel();
        opened.push(await streams.open(null, OTHER));

        expect(streams.size).toBe(LIMIT);
      } finally {
        await end();
      }

      expect(listeners.size).toBe(0);
      expect(streams.size).toBe(0);
    });

    it('counts a visitor’s openings before the authority renders them, and lets them go as they fail', async () => {
      const { engine, listeners, watch } = testEngine();
      const streams = new EventStreams(engine);
      const deferred = Promise.withResolvers<Watched>();
      watch.mockImplementation(() => deferred.promise);
      const pending = Array.from({ length: VISITORS }, () => outcome(streams.open(null, PAGE)));
      const extra = outcome(streams.open(null, OTHER));
      const session = outcome(streams.open('session', 'same'));
      try {
        // The visitors' openings take their half while they wait on their renders; not a session's.
        expect(watch).toHaveBeenCalledTimes(VISITORS + 1);
        await expect(extra).resolves.toMatchObject(FULL);
      } finally {
        deferred.reject(new Error('watch failed'));
        await Promise.all([...pending, extra, session]);
      }

      expect(listeners.size).toBe(0);

      watch.mockResolvedValue(initial);
      const reopened = await Promise.all(
        Array.from({ length: VISITORS }, async () => streams.open(null, PAGE)),
      );

      expect(streams.size).toBe(VISITORS);

      await Promise.all(reopened.map(async (stream) => stream.cancel()));
    });
  });
});
