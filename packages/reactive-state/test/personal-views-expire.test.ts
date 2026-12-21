import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, onTestFinished } from 'vitest';

import { type ComponentProgram, PROTOCOL_VERSION } from '../src/program.ts';
import type { MiddlewareProgram, RouteRegistration } from '../src/routing.ts';
import { forbidden, requireUser } from '../src/server/index.ts';
import {
  asserted,
  BUILD,
  counted,
  guarded,
  note,
  numbered,
  openedOf,
  shown,
  START,
} from './support/personal-views.ts';

/**
 * `expireKept` (`AuthorityEngine.expireKept`): what the application's server asks where it changed
 * what a user may see, or wrote the user's data itself — the reader's own write, a member removed —
 * marks every view the authority keeps of that user dirty, at once and in its row, whatever each
 * read: one of a table the authority follows, one of nothing, one of a refusal. Each is evaluated as
 * it is next rendered, across a restart too, and an evaluation under way as it is asked keeps
 * nothing; another user's views are answered as before. A session that names none expires
 * nothing.
 */

const KEYS = ['personalAnswers', 'personalDirtied', 'renders'] as const;

/** What `call` threw; a test fails where it threw nothing. */
function thrownBy(call: () => void): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error('Nothing was thrown.');
}

/** A file for an authority's database, removed as the test ends. */
async function databaseFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'personal-views-expire-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return path.join(directory, 'authority.sqlite');
}

describe('expireKept', () => {
  it('has every view of the user evaluated as it is next rendered, a refusal too, and no other user’s', async () => {
    const { engine, kept, stats } = await openedOf();
    const alice = asserted('alice');
    const bob = asserted('bob');
    await kept(alice, note, { id: 'a' });
    await kept(alice, numbered, { n: 1 });
    const refused = await kept(alice, guarded);
    await kept(bob, note, { id: 'a' });
    const before = await stats();

    engine.expireKept({ session: alice });
    const expired = await stats();
    await kept(alice, note, { id: 'a' });
    await kept(alice, numbered, { n: 1 });
    await kept(alice, guarded);
    const evaluated = await stats();
    const bobs = await kept(bob, note, { id: 'a' });
    const answered = await stats();
    await kept(alice, note, { id: 'a' });
    const after = await stats();

    expect(refused.status).toBe('forbidden');
    expect(counted(before, expired, KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalDirtied: 3,
      renders: 0,
    });
    expect(counted(expired, evaluated, KEYS)).toStrictEqual({
      personalAnswers: 0,
      personalDirtied: 0,
      renders: 3,
    });
    expect(shown(bobs)).toContain('bob: A');
    expect(counted(evaluated, answered, KEYS)).toMatchObject({ personalAnswers: 1, renders: 0 });
    // Kept again as it was evaluated.
    expect(counted(answered, after, KEYS)).toMatchObject({ personalAnswers: 1, renders: 0 });
  });

  it('expires the user it is told of by name, and nothing of a session that names none', async () => {
    const { engine, kept, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, note, { id: 'a' });
    const before = await stats();

    engine.expireKept({ session: null });
    engine.expireKept({ session: 'no-such-session' });
    engine.expireKept({ session: asserted('alice', 'k-alice', START) });
    await kept(alice, note, { id: 'a' });
    const between = await stats();
    engine.expireKept({ user: 'alice' });
    await kept(alice, note, { id: 'a' });
    const after = await stats();

    expect(counted(before, between, KEYS)).toMatchObject({ personalAnswers: 1, renders: 0 });
    expect(counted(between, after, KEYS)).toMatchObject({ personalAnswers: 0, renders: 1 });

    for (const reader of [
      { user: 'not a user id' },
      { session: alice, user: 'alice' },
      { users: 'alice' },
      {},
      null,
    ]) {
      expect(
        thrownBy(() => {
          engine.expireKept(reader);
        }),
      ).toMatchObject({ code: 'INVALID_READER', status: 400 });
    }
  });

  it('keeps the views it marked dirty in their rows: evaluated once the authority starts again', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const alice = asserted();
    const first = await openedOf({ filename }, clock);
    await first.kept(alice, note, { id: 'a' });
    await first.kept(alice, note, { id: 'b' });
    first.engine.expireKept({ user: 'alice' });
    await first.engine.close();

    const second = await openedOf({ filename }, clock);
    const before = await second.stats();
    const again = await second.kept(alice, note, { id: 'a' });
    const after = await second.stats();

    expect(before.personalViews).toBe(2);
    expect(shown(again)).toContain('alice: A');
    expect(counted(before, after, KEYS)).toMatchObject({ personalAnswers: 0, renders: 1 });
  });

  it('has an evaluation under way as it is asked keep nothing: what it read may be what changed', async () => {
    const entered = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    onTestFinished(() => {
      gate.resolve(undefined);
    });
    const slow: ComponentProgram = {
      buildId: BUILD,
      component: 'components/slow',
      evaluate: async (_props, $) => {
        entered.resolve(undefined);
        await gate.promise;
        return $.h('p', null, 'read before the change');
      },
      protocolVersion: PROTOCOL_VERSION,
      updaters: {},
      writable: [],
    };
    const { engine, kept, stats } = await openedOf({ programs: [slow] });
    const alice = asserted();

    const pending = kept(alice, slow);
    await entered.promise;
    engine.expireKept({ session: alice });
    gate.resolve(undefined);
    await pending;
    const before = await stats();
    await kept(alice, slow);
    const between = await stats();
    await kept(alice, slow);
    const after = await stats();

    expect(counted(before, between, KEYS)).toMatchObject({ personalAnswers: 0, renders: 1 });
    expect(counted(between, after, KEYS)).toMatchObject({ personalAnswers: 1, renders: 0 });
  });

  it('has a guard of what nothing notes run again, which refuses a reader whose access went', async () => {
    // The application's own record of who may see the secret, which no commit announces.
    let allowed = true;
    const secret: ComponentProgram = {
      buildId: BUILD,
      component: 'components/secret',
      evaluate: (_props, $) => $.h('p', null, 'the secret'),
      protocolVersion: PROTOCOL_VERSION,
      updaters: {},
      writable: [],
    };
    const access: MiddlewareProgram = {
      buildId: BUILD,
      guard: () => {
        if (!allowed) {
          forbidden();
        }
      },
      id: 'access',
      protocolVersion: PROTOCOL_VERSION,
    };
    const route: RouteRegistration = {
      blocking: true,
      guarded: true,
      middleware: ['access'],
      page: 'secret/page.tsx',
      params: [],
      props: {},
      root: secret.component,
      route: '/secret',
      shared: false,
    };
    const { engine, kept, stats } = await openedOf({
      middleware: { access },
      programs: [secret],
      routes: [route],
    });
    const alice = asserted('alice');
    await kept(alice, secret);
    const shownBefore = await kept(alice, secret);
    const before = await stats();

    allowed = false;
    engine.expireKept({ user: 'alice' });
    const revoked = await kept(alice, secret);
    const after = await stats();

    expect(shown(shownBefore)).toContain('the secret');
    expect(before.personalAnswers).toBe(1);
    expect({ status: revoked.status, tree: revoked.tree }).toStrictEqual({
      status: 'forbidden',
      tree: null,
    });
    expect(
      counted(before, after, ['guardEvaluations', 'personalAnswers', 'renders']),
    ).toStrictEqual({ guardEvaluations: 1, personalAnswers: 0, renders: 1 });
  });

  it('lets go of the memo’s renderings of the user, which a check inside a component read', async () => {
    // Who may see the board, as a module of the application's keeps it: noted by nothing.
    const allowed = new Set(['alice', 'bob']);
    const board: ComponentProgram = {
      buildId: BUILD,
      component: 'components/members-board',
      evaluate: async (_props, $) => {
        const user = await requireUser();
        if (!allowed.has(user.id)) {
          forbidden();
        }
        return $.h('p', null, `the board of ${user.id}`);
      },
      protocolVersion: PROTOCOL_VERSION,
      updaters: {},
      writable: [],
    };
    const { engine, fresh, kept, stats } = await openedOf({ programs: [board] });
    const alice = asserted('alice');
    const bob = asserted('bob');
    await kept(alice, board);
    await fresh(bob, board);

    allowed.delete('alice');
    engine.expireKept({ user: 'alice' });
    const before = await stats();
    const revoked = await kept(alice, board);
    const between = await stats();
    const bobs = await fresh(bob, board);
    const after = await stats();

    expect({ status: revoked.status, tree: revoked.tree }).toStrictEqual({
      status: 'forbidden',
      tree: null,
    });
    expect(counted(before, between, ['evaluations', 'memoHits'])).toStrictEqual({
      evaluations: 1,
      memoHits: 0,
    });
    // Bob's rendering, of another user, is the memo's still.
    expect(shown(bobs)).toContain('the board of bob');
    expect(counted(between, after, ['evaluations', 'memoHits'])).toStrictEqual({
      evaluations: 0,
      memoHits: 1,
    });
  });

  it('lets go of what a render under way as it is asked gives the memo of the user', async () => {
    const allowed = new Set(['alice']);
    const began = Promise.withResolvers<undefined>();
    const gate = Promise.withResolvers<undefined>();
    let held = true;
    const board: ComponentProgram = {
      buildId: BUILD,
      component: 'components/slow-board',
      evaluate: async (_props, $) => {
        const user = await requireUser();
        // Read before the wait: what the render shows is of before the expiry.
        const seen = allowed.has(user.id);
        if (held) {
          held = false;
          began.resolve(undefined);
          await gate.promise;
        }
        if (!seen) {
          forbidden();
        }
        return $.h('p', null, `the board of ${user.id}`);
      },
      protocolVersion: PROTOCOL_VERSION,
      updaters: {},
      writable: [],
    };
    const { engine, fresh, kept } = await openedOf({ programs: [board] });
    const alice = asserted('alice');
    const underWay = fresh(alice, board);
    await began.promise;

    allowed.delete('alice');
    engine.expireKept({ user: 'alice' });
    gate.resolve(undefined);
    await underWay;
    const revoked = await kept(alice, board);

    expect(revoked.status).toBe('forbidden');
  });
});
