import { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ASSERTED_SESSION_HEADER, type AssertedSession, assertedHeader } from '../src/asserted.ts';
import type { AuthorityEngine } from '../src/authority/engine.ts';
import { createAuthorityServer } from '../src/authority/index.ts';
import { nodeSql } from '../src/authority/node-sql.ts';
import { PersonalNotices } from '../src/authority/personal-notices.ts';
import { openEventStream } from '../src/authority/sse.ts';
import { httpClient } from '../src/client/index.ts';
import { authority } from '../src/next/authority.ts';
import type { RenderResult, Result, RootRequest } from '../src/program.ts';
import { failingSql, heard, noticeFaults, noticeSaid, uncaught } from './support/notices.ts';
import {
  asserted,
  BUILD,
  counted,
  moduleState,
  note,
  type Opened,
  openedOf,
  refusing,
  START,
  unnoted,
} from './support/personal-views.ts';

/**
 * A render's ask to be answered of the view the authority keeps (`RootRequest.kept`), as it
 * crosses to the authority: the HTTP client sends it, and the authority reads it — `true`, or
 * nothing, and refuses any other value. The binding client's own row is in `client-binding.test.ts`.
 * And `expireKept`, as it crosses: the HTTP client's `POST /api/kept/expire`, of the session as any
 * call names it or of a user in its body, which the Node authority answers; an authority that is
 * not there answers it as any call. And the notices of a user's views (`personal-notices.ts`) on
 * the Node authority's streams: a bare one after the opening and its first frame, one of each view
 * of the user's that changed, and, to a client that reads slowly, a bare one in place of those it
 * had yet to take, once it took what it was sent.
 */

const ROOT: RootRequest = { build: BUILD, component: note.component, props: { id: 'a' } };
const TOKEN = 'test-token';
/** The pump's period: the least from one evaluation's start to the next. */
const PERIOD_MS = 50;

describe('a render’s ask to be answered of the view the authority keeps', () => {
  it('is sent by the HTTP client, and none where it asks none', async () => {
    const bodies: unknown[] = [];
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      bodies.push(JSON.parse(typeof init?.body === 'string' ? init.body : 'null'));
      const refused = { code: 'NOT_HERE', message: 'No authority here.', ok: false, status: 400 };
      return Promise.resolve(Response.json(refused, { status: 400 }));
    });
    onTestFinished(() => {
      fetched.mockRestore();
    });
    const client = httpClient({ token: 'test-token', url: 'http://127.0.0.1:1' });

    await client.render('s1', { ...ROOT, kept: true });
    await client.render('s1', { ...ROOT, kept: { fence: 'fence-one' } });
    await client.render('s1', ROOT);

    expect(bodies).toStrictEqual([
      { root: { ...ROOT, kept: true } },
      { root: { ...ROOT, kept: { fence: 'fence-one' } } },
      { root: ROOT },
    ]);
  });

  it('is read by the authority as `true`, a fence or nothing, and refused of any other value', async () => {
    const { engine } = await openedOf();
    const alice = asserted();

    await expect(engine.render(alice, { ...ROOT, kept: true })).resolves.toMatchObject({
      status: 'rendered',
    });
    await expect(
      engine.render(alice, { ...ROOT, kept: { fence: 'fence-one' } }),
    ).resolves.toMatchObject({ status: 'rendered' });

    for (const kept of [
      1,
      'true',
      false,
      null,
      {},
      { fence: '' },
      { fence: 1 },
      { fence: 'fence-one', more: true },
      { fence: 'x'.repeat(257) },
    ]) {
      await expect(engine.render(alice, { ...ROOT, kept })).rejects.toMatchObject({
        code: 'INVALID_ROOT',
        status: 400,
      });
    }
  });
});

/** Where `input`, what `fetch` was handed, asks. */
function hrefOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

describe('expireKept, as it crosses to the authority', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is sent by the HTTP client: the session as any call names it, a user in the body', async () => {
    const sent: {
      readonly body: unknown;
      readonly session: string | null;
      readonly url: string;
    }[] = [];
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
      sent.push({
        body: JSON.parse(typeof init?.body === 'string' ? init.body : 'null'),
        session: new Headers(init?.headers).get(ASSERTED_SESSION_HEADER),
        url: hrefOf(url),
      });
      return Promise.resolve(Response.json({ ok: true }));
    });
    onTestFinished(() => {
      fetched.mockRestore();
    });
    const client = httpClient({ token: 'test-token', url: 'http://127.0.0.1:1' });
    const alice = asserted();

    await expect(client.expireKept({ session: alice })).resolves.toStrictEqual({
      ok: true,
      value: null,
    });

    await client.expireKept({ user: 'alice' });

    expect(sent).toStrictEqual([
      {
        body: {},
        session: assertedHeader(alice),
        url: 'http://127.0.0.1:1/api/kept/expire',
      },
      { body: { user: 'alice' }, session: null, url: 'http://127.0.0.1:1/api/kept/expire' },
    ]);
  });

  it('is answered by the Node authority, to its token alone, and refused of a reader it cannot read', async () => {
    const { engine, kept, stats } = await openedOf();
    const token = 'test-token';
    const server = await createAuthorityServer({ engine, internalToken: token });
    onTestFinished(async () => {
      await server.close();
    });
    const client = httpClient({ token, url: server.url });
    const alice = asserted();
    await kept(alice, note, { id: 'a' });
    const before = await stats();

    await expect(client.expireKept({ session: alice })).resolves.toStrictEqual({
      ok: true,
      value: null,
    });

    await kept(alice, note, { id: 'a' });
    const between = await stats();

    await expect(client.expireKept({ user: 'alice' })).resolves.toMatchObject({ ok: true });

    await kept(alice, note, { id: 'a' });
    const after = await stats();
    const refused = await client.expireKept({ user: 'not a user id' });
    const untold = await fetch(`${server.url}/api/kept/expire`, { body: '{}', method: 'POST' });

    expect(counted(before, between, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(counted(between, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(refused).toMatchObject({ code: 'INVALID_READER', ok: false, status: 400 });
    // Of no internal token: the application's server's alone.
    expect(untold.status).toBe(403);
  });

  it('is answered 404 NOT_FOUND by Node authority routes that know no such path, as an older build’s', async () => {
    const { engine } = await openedOf();
    const token = 'test-token';
    const server = await createAuthorityServer({ engine, internalToken: token });
    onTestFinished(async () => {
      await server.close();
    });

    // The routes of an authority of an older build, which know no `/api/kept/expire`: a path of
    // none of them stands in for it.
    const original = globalThis.fetch.bind(globalThis);
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const asked = url instanceof Request ? url.url : url.toString();
      return original(asked.replace('/api/kept/expire', '/api/kept/expire-of-no-build'), init);
    });
    onTestFinished(() => {
      fetched.mockRestore();
    });
    const client = httpClient({ token, url: server.url });

    await expect(client.expireKept({ user: 'alice' })).resolves.toStrictEqual({
      code: 'NOT_FOUND',
      message: 'Not found.',
      ok: false,
      status: 404,
    });
  });

  it('is answered as any call by an authority that is not there', async () => {
    vi.stubEnv('REACTIVE_ENGINE_URL', '');
    vi.stubEnv('REACTIVE_ENGINE_TOKEN', '');

    await expect(authority().expireKept({ user: 'alice' })).resolves.toMatchObject({
      code: 'AUTHORITY_NOT_CONFIGURED',
      ok: false,
      status: 503,
    });
  });
});

/** A result's value; a refusal fails the test with what the authority said. */
function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(`${String(result.status)} ${result.code}: ${result.message}`);
  }
  return result.value;
}

/** The text of a stream as it comes, read until the test ends. */
interface StreamText {
  /** Reads on until the text holds `count` blocks, each ended by a blank line, and answers it. */
  readonly until: (count: number) => Promise<string>;
}

function textOf(stream: ReadableStream<Uint8Array>): StreamText {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  onTestFinished(async () => {
    await reader.cancel();
  });
  let text = '';
  return {
    until: async (count) => {
      while (text.split('\n\n').length - 1 < count) {
        const { done, value } = await reader.read();
        if (done) {
          throw new Error('The event stream ended.');
        }
        text += decoder.decode(value, { stream: true });
      }
      return text;
    },
  };
}

/** The Node authority over `engine`, served until the test ends, and its HTTP client's stream of a page. */
async function servedOf(
  engine: AuthorityEngine,
): Promise<(session: unknown, page: RenderResult) => Promise<StreamText>> {
  const server = await createAuthorityServer({ engine, internalToken: TOKEN });
  onTestFinished(async () => {
    await server.close();
  });
  const client = httpClient({ token: TOKEN, url: server.url });
  return async (session, page) =>
    textOf(valueOf(await client.events(session as never, page.frame.subscription)));
}

/** A response as a Node response is one, which says it is full while the test has it so. */
// eslint-disable-next-line unicorn/prefer-event-target -- a Node response is an EventEmitter, which the stream listens to
class SlowResponse extends EventEmitter {
  readonly destroyed = false;
  readonly socket = { destroyed: false };
  readonly written: string[] = [];
  /** Whether the client has yet to take what was written: each write says so while it is. */
  full = false;
  /** Whether the stream ended the response. */
  ended = false;

  writeHead(): this {
    return this;
  }

  write(chunk: string): boolean {
    this.written.push(chunk);
    return !this.full;
  }

  /** What was written since the first `from` characters, as text. */
  since(from: number): string {
    return this.written.join('').slice(from);
  }

  end(): void {
    this.ended = true;
    this.emit('close');
  }
}

/**
 * A stream of `page`'s for `session`, opened on the Node authority's follower over a response that
 * says it is full from its first write past the opening — so that each notice told after it is
 * dropped and owed — and closed as the test ends.
 */
async function slowStreamOf(
  engine: AuthorityEngine,
  session: AssertedSession,
  page: RenderResult,
  full = true,
): Promise<SlowResponse> {
  const res = new SlowResponse();
  // eslint-disable-next-line unicorn/prefer-event-target -- a Node request is an EventEmitter too
  const req = Object.assign(new EventEmitter(), { destroyed: false });
  onTestFinished(() => {
    req.emit('close');
  });
  res.full = full;
  openEventStream(req as unknown as IncomingMessage, res as unknown as ServerResponse, {
    engine,
    expiresIn: 3_600_000,
    initial: await engine.watch(session, page.frame.subscription),
    release: vi.fn(),
    sessionId: session,
    streams: new Set(),
    subscription: page.frame.subscription,
  });
  return res;
}

/** Ends Alice's session `k-alice`, as the application's server does at its sign-out. */
async function endedKey({ engine }: Opened): Promise<void> {
  await engine.endSession('k-alice');
}

/**
 * Carries the authority's clock past Alice's session's expiry, a minute on, and commits what the
 * page's root read, which its stream reads again for: refused.
 */
async function pastExpiry({ advance, operate }: Opened): Promise<void> {
  advance(61_000);
  await operate(asserted('bob'), 'write', 'b', 'B2');
}

describe('the notices of the Node authority’s stream', () => {
  it('says a bare one after its opening, and one of another root of the user’s the pump evaluated otherwise', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const follow = await servedOf(engine);
    const alice = asserted();
    const other = await kept(alice, note, { id: 'a' });
    const page = await kept(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const stream = await follow(alice, page);
    const opening = await stream.until(2);

    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);
    const told = await stream.until(3);
    const next = await kept(alice, note, { id: 'a' });

    expect(opening).toBe(`: open\n\n${noticeSaid(listened.opened)}`);
    expect(told).toBe(
      `${opening}${noticeSaid({
        digest: next.frame.digest,
        life: listened.opened.life,
        revision: engine.revision(),
        rootKey: other.frame.rootKey,
        changed: 1,
        seq: 1,
      })}`,
    );
  });

  it('says the bare one after the frame its render as it opens says', async () => {
    onTestFinished(() => {
      moduleState.value = 'one';
    });
    const { advance, engine, kept } = await openedOf();
    const follow = await servedOf(engine);
    const alice = asserted();
    moduleState.value = 'one';
    const page = await kept(alice, unnoted);
    moduleState.value = 'two';
    // Past the memo's while: the stream renders what nothing notes again as it opens.
    advance(31_000);

    const stream = await follow(alice, page);
    const blocks = (await stream.until(3)).split('\n\n');
    const listened = heard(engine, alice);

    expect(blocks[0]).toBe(': open');
    expect(blocks[1]).toMatch(/^event: frame\n/u);
    // The render, taken as the view, told the user's count on before the stream listened.
    expect(`${blocks[2] ?? ''}\n\n`).toBe(noticeSaid({ ...listened.opened, changed: 1, seq: 1 }));
    expect(listened.opened.seq).toBe(1);
  });

  it('drops the notices a client that reads slowly has yet to take, says a bare one once it took what it was sent, and unregisters as it closes', async () => {
    const { elapse, engine, kept, operate } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, { id: 'a' });
    const page = await kept(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const listen = vi.spyOn(PersonalNotices.prototype, 'listen');
    onTestFinished(() => {
      listen.mockRestore();
    });
    const res = new SlowResponse();
    // eslint-disable-next-line unicorn/prefer-event-target -- a Node request is an EventEmitter too
    const req = Object.assign(new EventEmitter(), { destroyed: false });
    onTestFinished(() => {
      req.emit('close');
    });
    res.full = true;
    openEventStream(req as unknown as IncomingMessage, res as unknown as ServerResponse, {
      engine,
      expiresIn: 3_600_000,
      initial: await engine.watch(alice, page.frame.subscription),
      release: vi.fn(),
      sessionId: alice,
      streams: new Set(),
      subscription: page.frame.subscription,
    });
    const [registered] = listen.mock.results;
    const stop = vi.spyOn(
      registered?.type === 'return' ? registered.value : { stop: vi.fn() },
      'stop',
    );

    await operate(bob, 'write', 'a', 'A2');
    await elapse(10);
    await operate(bob, 'write', 'a', 'A3');
    // The pump's next evaluation, no sooner than its period, 50 ms, after the last began.
    await elapse(50);
    const whileFull = res.written.join('');
    res.full = false;
    res.emit('drain');
    const drained = res.written.join('').slice(whileFull.length);
    req.emit('close');

    expect(whileFull).toBe(`: open\n\n${noticeSaid(listened.opened)}`);
    expect(listened.notices.map((each) => each.seq)).toStrictEqual([1, 2]);
    expect(drained).toBe(
      noticeSaid({ life: listened.opened.life, revision: engine.revision(), changed: 2, seq: 2 }),
    );
    expect(stop).toHaveBeenCalledExactlyOnceWith();
  });

  it('serializes nothing of the notices told while its client is behind (pin)', async () => {
    const { elapse, engine, fresh, kept, operate } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, { id: 'a' });
    const page = await fresh(alice, note, { id: 'b' });
    const res = await slowStreamOf(engine, alice, page);
    const serialized = vi.spyOn(JSON, 'stringify');
    onTestFinished(() => {
      serialized.mockRestore();
    });

    await operate(bob, 'write', 'a', 'A2');
    await elapse(10);
    await operate(bob, 'write', 'a', 'A3');
    await elapse(50);
    const ofNotices = serialized.mock.calls.filter(
      ([value]) => typeof value === 'object' && value !== null && 'notice' in value,
    );

    expect({
      notices: ofNotices.length,
      written: res.since(0).split('event: notice').length - 1,
    }).toStrictEqual({ notices: 0, written: 1 });
  });

  it('says the bare notice owed a slow client before the frame due as it takes what it was sent', async () => {
    const { elapse, engine, fresh, kept, operate } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, { id: 'a' });
    // A page of a root kept for no one: its stream's renders are taken as no view.
    const page = await fresh(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const res = await slowStreamOf(engine, alice, page);
    await operate(bob, 'write', 'a', 'A2');
    await elapse(10);
    // A commit the page's root read, while the client is behind: a frame is due once it is not.
    await operate(bob, 'write', 'b', 'B2');
    const whileFull = res.since(0).length;

    res.full = false;
    res.emit('drain');
    await vi.waitFor(() => {
      expect(res.since(whileFull)).toContain('event: frame\n');
    });

    const blocks = res.since(whileFull).split('\n\n');

    // Of the notice dropped: its count and its revision.
    expect(`${blocks[0] ?? ''}\n\n`).toBe(
      noticeSaid({
        ...listened.opened,
        revision: listened.notices[0]?.revision ?? 0,
        changed: 1,
        seq: 1,
      }),
    );
    expect(blocks[1]).toMatch(/^event: frame\n/u);
  });

  it.each([
    {
      end: endedKey,
      id: 'its key ended',
      said: /^event: revoked\n[^\n]*\n\n$/u,
      saying: 'revoked',
    },
    {
      end: pastExpiry,
      id: 'past its expiry',
      said: /^event: renew\n[^\n]*\n\n$/u,
      saying: 'renew',
    },
  ] as const)(
    'discards the bare notice owed a slow client whose session lasts no more — $id — and says `$saying`',
    async ({ end, said }) => {
      const opened = await openedOf();
      const { elapse, engine, fresh, kept, operate } = opened;
      const alice = asserted('alice', 'k-alice', START + 60_000);
      await kept(alice, note, { id: 'a' });
      const page = await fresh(alice, note, { id: 'b' });
      const listened = heard(engine, alice);
      const res = await slowStreamOf(engine, alice, page);
      await operate(asserted('bob'), 'write', 'a', 'A2');
      await elapse(10);
      await end(opened);
      const whileFull = res.since(0).length;

      res.full = false;
      res.emit('drain');
      await vi.waitFor(() => {
        expect(res.ended).toBe(true);
      });

      expect(listened.notices.map((notice) => notice.seq)).toStrictEqual([1]);
      expect(res.since(0).slice(0, whileFull)).toBe(`: open\n\n${noticeSaid(listened.opened)}`);
      expect(res.since(whileFull)).toMatch(said);
    },
  );

  it('withholds, from a microtask, a notice of a session it could not verify, throwing nothing, and says the bare one of the miss before the next', async () => {
    const thrown = uncaught();
    const faults = noticeFaults();
    const { driver, failing } = failingSql(nodeSql(':memory:'));
    const { elapse, engine, fresh, kept, operate } = await openedOf({ sql: driver });
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, refusing);
    await kept(alice, note, { id: 'f' });
    const page = await fresh(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const res = await slowStreamOf(engine, alice, page, false);
    const opening = res.since(0).length;
    // The pump lets the refused root's view go, of a session it asks nothing of: its let-go is told
    // from a microtask, which reads whether Alice's key was ended — refused.
    await operate(bob, 'write', 'a', 'refuse');
    const refusedAt = engine.revision();
    failing.push(/FROM ended/u);
    await elapse(10);
    const withheld = res.since(opening);

    failing.length = 0;
    await operate(bob, 'write', 'f', 'F2');
    await elapse(PERIOD_MS);
    const told = res.since(opening);

    expect({ faults: faults(), thrown, withheld }).toStrictEqual({
      faults: [expect.stringContaining('could not read')],
      thrown: [],
      withheld: '',
    });
    expect(listened.notices.map((notice) => notice.seq)).toStrictEqual([2]);
    expect(told).toBe(
      `${noticeSaid({ ...listened.opened, revision: refusedAt, changed: 0, seq: 1 })}${noticeSaid(
        listened.notices[0] ?? listened.opened,
      )}`,
    );
  });

  it('pays nothing on drain where it could not verify the session, throwing nothing, and pays the owed notice at the next occasion', async () => {
    const thrown = uncaught();
    const faults = noticeFaults();
    const { driver, failing } = failingSql(nodeSql(':memory:'));
    const { elapse, engine, fresh, kept, operate } = await openedOf({ sql: driver });
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, { id: 'f' });
    await kept(alice, note, { id: 'g' });
    const page = await fresh(alice, note, { id: 'b' });
    const listened = heard(engine, alice);
    const res = await slowStreamOf(engine, alice, page);
    await operate(bob, 'write', 'f', 'F2');
    await elapse(10);
    const whileFull = res.since(0).length;
    failing.push(/FROM ended/u);

    res.full = false;
    const draining = (): void => {
      res.emit('drain');
    };

    expect(draining).not.toThrow();

    const drained = res.since(whileFull);
    failing.length = 0;
    await operate(bob, 'write', 'g', 'G2');
    await elapse(PERIOD_MS);

    expect({ drained, ended: res.ended, faults: faults(), thrown }).toStrictEqual({
      drained: '',
      ended: false,
      faults: [expect.stringContaining('could not read')],
      thrown: [],
    });

    const [first, second] = listened.notices;

    expect(res.since(whileFull)).toBe(
      `${noticeSaid({ ...listened.opened, revision: first?.revision ?? 0, changed: 1, seq: 1 })}${noticeSaid(
        second ?? listened.opened,
      )}`,
    );
  });
});
