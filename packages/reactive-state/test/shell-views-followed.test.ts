import { eq } from 'drizzle-orm';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { LocalD1 } from '../src/sql/sqlite/local-d1.ts';
import { FOLLOWED_SHELLS } from './support/back-ends.ts';
import { databaseFile, openShells, quiet, shellOf } from './support/shell-fixture.ts';
import { fresh } from './support/todo-app/database.ts';
import { connect, orm } from './support/todo-app/db.ts';
import { counters, projects, todos } from './support/todo-app/schema.ts';
import { seedShells } from './support/todo-app/twins.ts';

/**
 * Shells over tables in D1 the authority follows, on Node: what the suites of tables the authority
 * kept (`shell-views.test.ts` and its kind, whose cases run over D1 too) never needed. A write
 * reaches the authority as it reads the log, not as it commits: a shell is dirty once the log told
 * of the write, and answered as it was until then — to a navigation the guards admit of the rows as
 * D1 holds them, which no log tells them of. A server operation's answer waits for that read, a
 * second at most. A statement names the rows it read by its table's keys alone.
 */

const { members, projects: PROJECTS, store } = FOLLOWED_SHELLS;

/** A pass of a shell route's gate, which decides a request that takes a shell alone. */
const PASS = { documents: true, kind: 'pass' } as const;
/** The table the triggers of the followed tables write their log in. */
const LOG = '_rs_changes';
/** How often an authority of a test that waits for the log's own interval reads the log. */
const POLL_MS = 20;
/** How long a view nobody asks for is kept, and keeps its tables' log read (`RETENTION_MS`). */
const RETENTION_MS = 86_400_000;
/** Less than the while between two looks for the views nobody asked for (`SWEEP_MS`). */
const WITHIN_A_SWEEP_MS = 30_000;

/** The shell of `path` as the gate answers it once it is made, for `session`. */
async function madeOf(
  { ask }: Pick<Awaited<ReturnType<typeof openShells>>, 'ask'>,
  path: string,
  session: string | null = null,
) {
  await ask(path, { session });
  await quiet();
  return shellOf(await ask(path, { session }));
}

/** How a test's database answers the authority's reads of the log, and nothing else. */
interface LogHeld {
  /** A read of the log waits for it, where it is a promise: a D1 slow to answer. */
  until?: Promise<undefined>;
  /** Called as a read of the log begins to wait. */
  asked?: () => void;
  /** Whether a read of the log fails: a D1 away for a moment. */
  failing?: boolean;
}

/** The test's database, its reads of the log as `held` says from then on. */
async function withLogHeld(): Promise<LogHeld> {
  const held: LogHeld = {};
  const local = await fresh();
  const slow: LocalD1 = {
    ...local,
    batch: async (statements) => {
      const [first] = statements as readonly { readonly sql?: string }[];
      const log = first?.sql?.includes(LOG) === true;
      if (log && held.failing === true) {
        throw new Error('D1 answered no log.');
      }
      if (log && held.until !== undefined) {
        held.asked?.();
        await held.until;
      }
      return local.batch(statements);
    },
  };
  connect(slow);
  await seedShells();
  return held;
}

describe('a shell over tables in D1 the authority follows', () => {
  it('is one rendering for every session and a visitor of none, its board read once', async () => {
    const opened = await openShells(FOLLOWED_SHELLS);
    const { ask, engine, sessions } = opened;
    const forNone = await madeOf(opened, '/hubs/p1');

    const forAlice = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const forBob = shellOf(await ask('/hubs/p1', { session: sessions.bob }));

    expect([forAlice.id, forBob.id]).toStrictEqual([forNone.id, forNone.id]);
    expect([forAlice.html, forBob.html]).toStrictEqual([forNone.html, forNone.html]);
    await expect(engine.stats()).resolves.toMatchObject({
      childEvaluations: 1,
      childPrivate: 0,
      evaluationsByComponent: { 'components/board': 1 },
      shellEvaluations: 1,
    });
  });

  it('is answered as it was until the log tells of a write, and made again once it does, nobody asking', async () => {
    const opened = await openShells(FOLLOWED_SHELLS);
    const { ask, asked, engine } = opened;
    const first = await madeOf(opened, '/hubs/p1');

    // Written behind the authority's back, by a statement of the application's own.
    await store.entitle('p1', '改名');

    // Known difference of a followed database: a commit of tables the authority keeps marks the
    // shell in its own transaction, and no navigation after it is answered the shell. A followed
    // write is the authority's to tell of once it has read the log: the shell is answered until then.
    const unread = shellOf(await ask('/hubs/p1'));

    expect({ html: unread.html, seq: unread.seq }).toStrictEqual({
      html: first.html,
      seq: first.seq,
    });

    await engine.poke();

    // The log told of it: no navigation is answered the shell the write changed, made again or not.
    await expect(ask('/hubs/p1')).resolves.toStrictEqual(PASS);

    await quiet();
    const second = shellOf(await ask('/hubs/p1'));

    expect(asked).toStrictEqual(['/hubs/p1', '/hubs/p1']);
    expect(second.seq).toBe(first.seq + 1);
    expect(second.html).toContain('改名');
  });

  it('is made again within the log’s interval of a write nobody tells the authority of', async () => {
    const opened = await openShells(FOLLOWED_SHELLS, { externalPollMs: POLL_MS });
    const { ask, asked } = opened;
    await madeOf(opened, '/hubs/p1');

    // The shell's view keeps the log read, with no stream and nobody asking for it.
    await store.entitle('p1', '改名');
    await vi.waitFor(() => {
      expect(asked).toStrictEqual(['/hubs/p1', '/hubs/p1']);
    });
    await quiet();

    expect(shellOf(await ask('/hubs/p1')).html).toContain('改名');
  });

  it('is evaluated for no write of rows it did not read, each read by its key', async () => {
    const opened = await openShells(FOLLOWED_SHELLS);
    const { ask, engine } = opened;
    const first = await madeOf(opened, '/hubs/p1');
    const before = await engine.stats();

    // Another project's title and note, a visitor's note, another project's member.
    await store.entitle('p2', 'elsewhere');
    await store.annotate(PROJECTS.bare, 'elsewhere');
    await orm.update(counters).set({ title: 'elsewhere' }).where(eq(counters.id, 'alice'));
    await store.join('p2', 'carol');
    await engine.poke();
    await quiet();
    const after = await engine.stats();

    expect(after.shellEvaluations).toBe(before.shellEvaluations);
    expect(after.follow.reads).toMatchObject({
      counters: { whole: 0 },
      projects: { whole: 0 },
    });
    expect(shellOf(await ask('/hubs/p1')).seq).toBe(first.seq);
  });

  it('is evaluated again, and kept, for a to-do of another project', async () => {
    const opened = await openShells(FOLLOWED_SHELLS);
    const { ask, asked, engine } = opened;
    const first = await madeOf(opened, '/hubs/p1');
    const before = await engine.stats();

    await orm.update(todos).set({ title: 'elsewhere' }).where(eq(todos.id, 't3'));
    await engine.poke();
    await quiet();
    const after = await engine.stats();

    // Known precision gap: the board lists its to-dos by `project_id`, of which the test
    // application's `todos` hold no index, so the statement reads the table whole and a to-do of
    // another project evaluates the shell again. It renders alike: the same generation, no capture.
    expect(after.follow.reads).toMatchObject({ todos: { keyed: 0 } });
    expect(after.shellEvaluations - before.shellEvaluations).toBe(1);
    expect(after.shellEvaluationsKept - before.shellEvaluationsKept).toBe(1);
    expect(asked).toStrictEqual(['/hubs/p1']);
    expect(shellOf(await ask('/hubs/p1')).seq).toBe(first.seq);
  });

  it('admits each visitor of the rows as D1 holds them, with no word of the log', async () => {
    const opened = await openShells(FOLLOWED_SHELLS);
    const { ask, resume, sessions } = opened;
    const team = '/teams/p1/hub';
    const bobs = await madeOf(opened, team, sessions.bob);
    await madeOf(opened, '/hubs/p1');

    // Bob's membership ended and the project taken back, behind the authority's back: the log not
    // read, the shells are as they were — and nobody the guards refuse now is answered one.
    await store.leave(members.bob);
    await store.publish('p1', false);

    await expect(resume(bobs, team, sessions.bob)).resolves.toStrictEqual({ kind: 'denied' });
    await expect(ask(team, { session: sessions.bob })).resolves.toStrictEqual(PASS);
    await expect(ask('/hubs/p1')).resolves.toStrictEqual(PASS);
    await expect(ask(team, { session: sessions.alice })).resolves.toMatchObject({ kind: 'shell' });
  });

  it('is completed, until the log tells of a write, with parts read of the rows as they are', async () => {
    const opened = await openShells(FOLLOWED_SHELLS);
    const { engine, resume, sessions } = opened;
    const shell = await madeOf(opened, '/hubs/p1', sessions.alice);

    // One transaction of D1's, behind the authority's back: the project's title, which the shell
    // shows, and Alice's note, which her part shows.
    await orm.batch([
      orm.update(projects).set({ title: '改名' }).where(eq(projects.id, 'p1')),
      orm.update(counters).set({ title: 'NEW_NOTE' }).where(eq(counters.id, 'alice')),
    ]);
    const completed = await resume(shell, '/hubs/p1', sessions.alice);

    // Known difference of a followed database: of tables the authority keeps, the shell and its
    // parts are of one revision — a resume evaluates a view a commit made dirty first, and renders
    // no part of a shell it moved past. Here the parts are read of D1 as it is, the shell of what the
    // log told last: the title before the write beside the note after it, until the log is read.
    expect(completed).toMatchObject({ kind: 'parts' });
    expect(JSON.stringify(completed)).toContain('alice: NEW_NOTE');
    expect(shell.html).toContain('開発');

    await engine.poke();

    await expect(resume(shell, '/hubs/p1', sessions.alice)).resolves.toStrictEqual({
      kind: 'moved',
    });
  });

  it('answers nothing of a view a restarted authority kept before it is evaluated again, and keeps its generation where it renders alike', async () => {
    const filename = await databaseFile();
    const first = await openShells(FOLLOWED_SHELLS, { filename });
    const made = await madeOf(first, '/hubs/p1');
    await first.close();
    const restarted = await openShells(FOLLOWED_SHELLS, { filename });

    await expect(restarted.ask('/hubs/p1')).resolves.toStrictEqual(PASS);

    await quiet();
    const kept = shellOf(await restarted.ask('/hubs/p1'));

    // Evaluated again, of a log it reads from its start: the same rendering, the shell it kept.
    expect({ id: kept.id, seq: kept.seq }).toStrictEqual({ id: made.id, seq: made.seq });
    expect(restarted.asked).toStrictEqual([]);
  });

  it('is of the next generation after a restart, of a write made while no authority ran', async () => {
    const filename = await databaseFile();
    const first = await openShells(FOLLOWED_SHELLS, { filename });
    const made = await madeOf(first, '/hubs/p1');
    await first.close();
    await store.entitle('p1', '改名');
    const restarted = await openShells(FOLLOWED_SHELLS, { filename });

    await expect(restarted.ask('/hubs/p1')).resolves.toStrictEqual(PASS);

    await quiet();
    const next = shellOf(await restarted.ask('/hubs/p1'));

    expect(next.seq).toBe(made.seq + 1);
    expect(next.html).toContain('改名');
    expect(restarted.asked).toStrictEqual(['/hubs/p1']);
  });
});

describe('a server operation’s writes of tables in D1, of a shell', () => {
  it('are the shell’s once the operation answers, and no navigation’s decided as it runs', async () => {
    const held = await withLogHeld();
    const opened = await openShells(FOLLOWED_SHELLS);
    const { ask, operate } = opened;
    const first = await madeOf(opened, '/hubs/p1');
    const asking = Promise.withResolvers<undefined>();
    const reading = Promise.withResolvers<undefined>();
    held.asked = () => {
      asking.resolve(undefined);
    };
    held.until = reading.promise;

    const committed = operate('setTitle', 'p1', '改名');
    // The operation wrote, apart from the queue, and the authority asks D1 for the log.
    await asking.promise;
    const during = shellOf(await ask('/hubs/p1'));
    reading.resolve(undefined);
    await committed;

    // Known difference of a followed database: an operation of tables the authority keeps holds
    // the queue, and a navigation asked as it runs is decided behind its commit. Here it is decided
    // ahead of the commit, which the log's read is: answered the shell as it was.
    expect({ html: during.html, seq: during.seq }).toStrictEqual({
      html: first.html,
      seq: first.seq,
    });
    // After the operation's answer, as of tables the authority keeps: never the shell it changed.
    await expect(ask('/hubs/p1')).resolves.toStrictEqual(PASS);
  });

  it('are not the shell’s as the operation answers where D1 took more than a second to answer the log', async () => {
    const held = await withLogHeld();
    const opened = await openShells(FOLLOWED_SHELLS);
    const { ask, engine, operate } = opened;
    const first = await madeOf(opened, '/hubs/p1');
    const reading = Promise.withResolvers<undefined>();
    held.until = reading.promise;

    // The operation's answer waits for the log a second, and goes.
    await operate('setTitle', 'p1', '改名');
    const after = shellOf(await ask('/hubs/p1'));

    // Known difference of a followed database: "no request after the acknowledgement is answered
    // from what the commit changed" holds of an operation whose log D1 answered within the second
    // its answer waits (`AFTER_OPERATION`); past it — or of a read of the log that failed — the
    // shell is answered as it was until a read of the log lands.
    expect({ html: after.html, seq: after.seq }).toStrictEqual({
      html: first.html,
      seq: first.seq,
    });

    reading.resolve(undefined);
    await engine.poke();

    await expect(ask('/hubs/p1')).resolves.toStrictEqual(PASS);
  });

  it('are not the shell’s as the operation answers where its read of the log failed', async () => {
    const held = await withLogHeld();
    const opened = await openShells(FOLLOWED_SHELLS);
    const { ask, engine, operate } = opened;
    const first = await madeOf(opened, '/hubs/p1');
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {
      // The read's fault, which the test expects.
    });
    onTestFinished(() => {
      reported.mockRestore();
    });
    held.failing = true;

    // The operation's answer waits for a read of the log that fails, and goes at once.
    await operate('setTitle', 'p1', '改名');
    const after = shellOf(await ask('/hubs/p1'));

    // Known difference of a followed database: as of a log D1 took more than a second to answer —
    // the write acknowledged, the shell answered as it was until a read of the log lands.
    expect({ html: after.html, seq: after.seq }).toStrictEqual({
      html: first.html,
      seq: first.seq,
    });
    expect(reported).toHaveBeenCalledWith(expect.stringContaining('D1 answered no log.'));

    held.failing = false;
    await engine.poke();

    await expect(ask('/hubs/p1')).resolves.toStrictEqual(PASS);
  });
});

describe('a shell nobody asked for in a day, over tables in D1 the authority follows', () => {
  it('is let go of as it is asked for again, though the views were looked through a moment before', async () => {
    let now = 1_000_000;
    const opened = await openShells(FOLLOWED_SHELLS, {
      clock: () => now,
      externalPollMs: POLL_MS,
    });
    const { ask } = opened;
    await madeOf(opened, '/hubs/p1');
    // A moment short of the day, a view that reads no table is asked for: the views nobody asked
    // for in a day are looked for, and the hub's is none yet.
    now += RETENTION_MS - WITHIN_A_SWEEP_MS;
    await ask('/lobbies/hall');
    // The day gone by: the hub's view keeps the log read no more, and nothing else does.
    now += WITHIN_A_SWEEP_MS + 1;
    await quiet();
    await store.entitle('p1', '改名');
    now += POLL_MS;
    await quiet();

    // Asked for again before the views are looked through again: not the shell of a log nobody read.
    await expect(ask('/hubs/p1')).resolves.toStrictEqual(PASS);

    await quiet();

    expect(shellOf(await ask('/hubs/p1')).html).toContain('改名');
  });
});
