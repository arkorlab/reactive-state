import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { EngineOptions } from '../src/authority/model.ts';
import { Engine } from '../src/authority/node-engine.ts';
import { PUMP, TAIL } from '../src/authority/personal-jobs.ts';
import { type ComponentProgram, PROTOCOL_VERSION, type RenderScope } from '../src/program.ts';
import { watchUntracked } from '../src/server/untracked.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { type LocalD1, localD1 } from '../src/sql/sqlite/local-d1.ts';
import { ownChanges } from '../src/sql/sqlite/own-changes.ts';
import { UNPLANNED_READ } from '../src/sql/sqlite/unplanned.ts';
import { asserted, ManualTimers, START } from './support/personal-views.ts';
import { notedOf } from './support/untracked-noted.ts';

/**
 * What a D1 binding reads as the framework's client runs a statement of it for a render — a
 * transport of D1's over a URL, as a host's may be on previews and local stacks, calls the
 * global `fetch` of each statement it sends, and may read the clock and chance besides — is the
 * client's own, of nothing a render answers: a session's render is not timed by it, and its view
 * is kept; a render every visitor shares is not the request's for it. Of each call: `prepare`,
 * `bind`, a run by each method, a batch, a thenable a run or a batch answers, which sends as its
 * `then` is called, and the probe of `EXPLAIN SELECT 1` after a plan's batch failed. Of each way
 * the follow is given the binding: as it is, through `ownChanges`, as `reactiveDb`'s is, and of a
 * function that answers it, as a Durable Object's is. What the application's code reads is noted
 * as ever: of the component, while a statement is in flight too; of a mapper Drizzle runs of what
 * the statement answered; and a statement that reads the database's own clock or chance. Of a file
 * in D1's shape (`localD1`) behind the transport.
 */

const projects = sqliteTable('projects', { id: text().primaryKey(), title: text().notNull() });
const tasks = sqliteTable('tasks', {
  code: text().unique(),
  id: text().primaryKey(),
  projectId: text('project_id').notNull(),
  title: text().notNull(),
});
const schema = { projects, tasks };
const DDL = [
  'CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL)',
  'CREATE TABLE tasks (id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL, title TEXT NOT NULL, code TEXT UNIQUE)',
  "INSERT INTO projects VALUES ('p1', 'Launch')",
  "INSERT INTO tasks VALUES ('t1', 'p1', 'First', 'a')",
];
const BUILD = 'b_d1_client_own';
/** Long enough that only `poke()` reads the log in a test. */
const IDLE_POLL_MS = 60_000;
/** The fence a kept render presents, one value throughout (`KeptFence`). */
const KEPT = { fence: 'kept-fence' } as const;
/** What a session's render of a statement of the database's own clock or chance is timed by. */
const CLOCK = "a statement that reads the database's own clock or chance";

/** What a transport reads as it sends each statement, as it prepares one, and as it binds one. */
interface Reads {
  /** What it reads as it sends a statement, alone or in a batch: awaited before it sends. */
  readonly sending: () => unknown;
  readonly preparing?: () => unknown;
  readonly binding?: () => unknown;
  /** Whether each answer is a thenable that sends as its `then` is called, not a promise. */
  readonly lazy?: boolean;
  /** Whether a batch of statements of `texts` fails, once it is sent. */
  readonly fails?: (texts: readonly string[]) => boolean;
}

/** The global `fetch`, of a URL of no network, as a transport calls it of the URL it sends to. */
const FETCHED: Reads = { sending: async () => fetch('data:,') };
/** The clock as a transport times what it sends, and chance as it names each statement. */
const CLOCKED: Reads = {
  // eslint-disable-next-line sonarjs/pseudo-random -- exercises tracking, not a security value
  preparing: () => Math.random(),
  sending: () => Date.now(),
};
/** The clock and chance as a transport reads them of each statement it binds, and nothing else. */
const BOUND: Reads = { binding: () => [Date.now(), crypto.randomUUID()], sending: () => null };

/**
 * A D1 binding over `inner`, as a transport of D1's over a URL is one: each statement it runs —
 * alone, by `all`, `raw`, `first` or `run`, or in a batch — awaits `reads.sending` first, each it
 * prepares calls `reads.preparing`, and each it binds `reads.binding`. Of `reads.lazy`, what each
 * answers is a thenable that sends as its `then` is called. The text of each statement of each
 * batch it runs is kept in `batched`.
 */
function transportOf(inner: LocalD1, reads: Reads) {
  /** A statement of D1's, of a file in D1's shape. */
  type Statement = ReturnType<LocalD1['prepare']>;
  const own = new WeakMap<WeakKey, Statement>();
  const batched: string[] = [];
  const sent = async <T>(answer: () => Promise<T>): Promise<T> => {
    await reads.sending();
    return answer();
  };
  /** What a call answers: sent now, or, of `reads.lazy`, as its `then` is called. */
  const answered = <T>(answer: () => Promise<T>): PromiseLike<T> => {
    if (reads.lazy !== true) return sent(answer);
    return {
      // A lazy answer, as a transport may make one: its own `then`, chained as a promise's.
      // eslint-disable-next-line unicorn/no-thenable, unicorn/prefer-await, unicorn/prefer-then-catch -- of the line above
      then: (fulfilled, rejected) => sent(answer).then(fulfilled, rejected),
    };
  };
  const statementOf = (statement: Statement) => {
    const made = {
      all: () => answered(async () => statement.all()),
      bind: (...values: unknown[]) => {
        reads.binding?.();
        return statementOf(statement.bind(...values));
      },
      first: (...args: Parameters<Statement['first']>) =>
        answered(async () => statement.first(...args)),
      raw: (...args: Parameters<Statement['raw']>) => answered(async () => statement.raw(...args)),
      run: () => answered(async () => statement.run()),
    };
    own.set(made, statement);
    return made;
  };
  const binding = {
    // A lazy answer is no promise, though D1's type says one: an async function would make it one.
    batch: (statements: unknown[]): Promise<Awaited<ReturnType<LocalD1['batch']>>> => {
      const inners = statements.map(
        (each) => (typeof each === 'object' && each !== null ? own.get(each) : undefined) ?? each,
      );
      const texts = inners.map((each) => (each as Statement).sql);
      batched.push(...texts);
      return answered(async () => {
        if (reads.fails?.(texts) === true) throw new Error('D1_ERROR: the batch failed');
        return inner.batch(inners);
      }) as Promise<Awaited<ReturnType<LocalD1['batch']>>>;
    },
    prepare: (statement: string) => {
      reads.preparing?.();
      return statementOf(inner.prepare(statement));
    },
  };
  return { batched, binding };
}

/** How the follow is given the binding: as it is, through `ownChanges`, of a function. */
type Given = 'as it is' | 'through ownChanges' | 'of a function';

type Transport = ReturnType<typeof transportOf>['binding'];

/** The follow's client of `binding`, given it as `given` says. */
function clientOf(
  follow: ReturnType<typeof followDrizzle<typeof schema>>,
  binding: Transport,
  given: Given,
): Pick<Transport, 'batch' | 'prepare'> {
  switch (given) {
    case 'as it is': {
      return follow.client(binding);
    }
    case 'through ownChanges': {
      return follow.client(ownChanges(binding));
    }
    case 'of a function': {
      return follow.client(() => binding);
    }
  }
}

/**
 * The application's D1 behind a transport that reads `reads`, given to its follow as `given`
 * says, of memory alone, closed as the test ends: its Drizzle, the follow's client, and the text of
 * each statement of each batch the transport ran, and the transport itself.
 */
async function d1Of(reads: Reads, given: Given = 'as it is') {
  const follow = followDrizzle(schema);
  const inner = localD1(':memory:');
  onTestFinished(() => {
    inner.close();
  });
  const statements = [...DDL, ...follow.captureSql()];
  await inner.batch(statements.map((statement) => inner.prepare(statement)));
  const { batched, binding } = transportOf(inner, reads);
  const client = clientOf(follow, binding, given);
  return { batched, binding, client, follow, orm: drizzle(client as never, { schema }) };
}

type D1 = Awaited<ReturnType<typeof d1Of>>;

/** A root of the tasks' titles, as the application's Drizzle reads them; `also` beside it. */
function tasksRoot(d1: D1, component: string, also: () => unknown): ComponentProgram {
  return {
    buildId: BUILD,
    component,
    evaluate: async (_props: Readonly<Record<string, unknown>>, $: RenderScope) => {
      const rows = await d1.orm.select().from(tasks);
      await also();
      return $.h('p', null, rows.map((row) => row.title).join(','));
    },
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
}

/**
 * An engine of a root that reads the tasks, and of one that calls the global `fetch` besides, each
 * of a route every visitor shares, of its own sessions on a clock the test holds: a kept render of
 * each, a render every visitor shares, and the stats.
 */
async function engineOf(d1: D1) {
  const clock = { now: START };
  const plain = tasksRoot(d1, 'components/tasks', () => null);
  const fetching = tasksRoot(d1, 'components/fetching', async () => fetch('data:,'));
  const engine = new Engine({
    buildId: BUILD,
    clock: () => clock.now,
    database: followedDb(d1.follow),
    externalPollMs: IDLE_POLL_MS,
    programs: [plain, fetching],
    routes: [plain, fetching].map((root) => {
      return {
        blocking: true,
        middleware: [],
        page: `${root.component}/page.tsx`,
        params: [],
        props: {},
        root: root.component,
        route: `/${root.component}`,
        shared: true,
      };
    }),
    sessions: 'asserted',
    [PUMP]: new ManualTimers(clock),
    [TAIL]: new ManualTimers(clock),
  } as EngineOptions);
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  const alice = asserted();
  return {
    fetching,
    kept: async (root: ComponentProgram) => {
      return engine.render(alice, {
        build: BUILD,
        component: root.component,
        kept: KEPT,
        props: {},
      });
    },
    plain,
    shared: async (root: ComponentProgram) =>
      engine.renderShared(null, { build: BUILD, props: {}, route: `/${root.component}` }),
    stats: async () => engine.stats(),
  };
}

/** The tasks of the code `a`, each with its project's title: a join a candidate names rows of. */
async function ofCodeA(d1: D1) {
  return d1.orm
    .select({ project: projects.title, title: tasks.title })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(eq(tasks.code, 'a'));
}

/** A title as the render's own mapper answers it, of the clock. */
function stamped(value: unknown): string {
  return `${String(value)} at ${String(Date.now())}`;
}

const EVERY_WAY: readonly Given[] = ['as it is', 'through ownChanges', 'of a function'];

describe('what a D1 binding reads as the client runs a render’s statement', () => {
  beforeAll(() => {
    watchUntracked();
  });

  it.each(EVERY_WAY)('notes no `fetch` of a binding given %s, of Drizzle', async (given) => {
    const d1 = await d1Of(FETCHED, given);

    await expect(notedOf(async () => d1.orm.select().from(tasks))).resolves.toStrictEqual([]);
  });

  it.each(['all', 'first', 'raw', 'run'] as const)(
    'notes no `fetch` of a binding’s `prepare().%s()`',
    async (method) => {
      const { client } = await d1Of(FETCHED);

      const noted = await notedOf(async () => client.prepare('SELECT title FROM tasks')[method]());

      expect(noted).toStrictEqual([]);
    },
  );

  it('notes no clock or chance a binding reads as it binds a statement', async () => {
    const { client } = await d1Of(BOUND);

    const noted = await notedOf(async () =>
      client.prepare('SELECT title FROM tasks WHERE id = ?').bind('t1').all(),
    );

    expect(noted).toStrictEqual([]);
  });

  it('notes no `fetch` a binding sends as the `then` of what `all()` answered is called', async () => {
    const { client } = await d1Of({ ...FETCHED, lazy: true });

    const noted = await notedOf(async () => client.prepare('SELECT title FROM tasks').all());

    expect(noted).toStrictEqual([]);
  });

  it('notes no `fetch` a binding sends as the `then` of what `batch()` answered is called', async () => {
    const { client } = await d1Of({ ...FETCHED, lazy: true });

    const noted = await notedOf(async () => {
      return client.batch([
        client.prepare('SELECT title FROM tasks'),
        client.prepare('SELECT title FROM projects'),
      ]);
    });

    expect(noted).toStrictEqual([]);
  });

  it.each([
    { table: 'main.tasks', notes: [] },
    { table: 'tasks', notes: [UNPLANNED_READ] },
  ])(
    'notes no `fetch` of the EXPLAIN probe after the plan of $table failed',
    async ({ table, notes }) => {
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {
        /* The row asserts the warning by its call. */
      });
      onTestFinished(() => {
        warned.mockRestore();
      });
      // The plan's batch fails once; the probe, which D1 answers, says D1 answers `EXPLAIN`.
      let failed = 0;
      const fails = (texts: readonly string[]): boolean => {
        if (failed > 0 || texts[0]?.startsWith('EXPLAIN ') !== true) return false;
        failed += 1;
        return true;
      };
      const d1 = await d1Of({ ...FETCHED, fails });

      const noted = await notedOf(async () => {
        return table === 'main.tasks'
          ? d1.orm.all(sql`SELECT title FROM main.tasks`)
          : d1.orm.select().from(tasks);
      });

      expect(warned).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('D1 failed the plan'));
      expect(noted).toStrictEqual(notes);
    },
  );

  it('notes no `fetch` of a binding’s `batch()`', async () => {
    const { client } = await d1Of(FETCHED);

    const noted = await notedOf(async () => {
      return client.batch([
        client.prepare('SELECT title FROM tasks'),
        client.prepare('SELECT title FROM projects'),
      ]);
    });

    expect(noted).toStrictEqual([]);
  });

  it('notes no `fetch` of a batch of Drizzle’s', async () => {
    const d1 = await d1Of(FETCHED);

    const noted = await notedOf(async () =>
      d1.orm.batch([d1.orm.select().from(tasks), d1.orm.select().from(projects)]),
    );

    expect(noted).toStrictEqual([]);
  });

  it('notes no `fetch` of the batch of an event stream’s candidates', async () => {
    const d1 = await d1Of(FETCHED);

    // The first asks the plan; the second, of the plan kept, its candidates.
    const noted = await notedOf(
      async () => {
        await ofCodeA(d1);
        return ofCodeA(d1);
      },
      'session',
      true,
    );

    expect(d1.batched.some((statement) => statement.startsWith('SELECT DISTINCT'))).toBe(true);
    expect(noted).toStrictEqual([]);
  });

  it('notes no clock or chance a binding reads as it prepares and runs a statement', async () => {
    const d1 = await d1Of(CLOCKED);

    await expect(
      notedOf(async () => {
        await d1.orm.select().from(tasks);
        return d1.client.prepare('SELECT title FROM projects').all();
      }),
    ).resolves.toStrictEqual([]);
  });

  it('binds no render every visitor shares to the request, of a binding’s `fetch`', async () => {
    const d1 = await d1Of(FETCHED);

    await expect(notedOf(async () => d1.orm.select().from(tasks), 'shared')).resolves.toStrictEqual(
      [],
    );
  });

  it('notes the component’s own `fetch` while its statement is in flight, once', async () => {
    // The transport holds each send open until the component let it go, then fetches.
    const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
    const { promise: sending, resolve: began } = Promise.withResolvers<undefined>();
    onTestFinished(() => {
      release(undefined);
    });
    const d1 = await d1Of({
      sending: async () => {
        began(undefined);
        await released;
        return fetch('data:,');
      },
    });

    const noted = await notedOf(async () => {
      const reading = d1.orm.select().from(tasks).execute();
      await sending;
      // A turn later, the statement's send still held open: the component fetches of its own.
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
      await fetch('data:,');
      release(undefined);
      return reading;
    });

    // Node's `fetch` reads `performance.now()` as it runs, as the component's own call.
    expect(noted.filter((each) => each === 'fetch()')).toStrictEqual(['fetch()']);
  });

  it('notes the `fetch` of a statement the code sends past the follow’s client', async () => {
    const { binding } = await d1Of(FETCHED);

    await expect(
      notedOf(async () => binding.prepare('SELECT title FROM tasks').all()),
    ).resolves.toContain('fetch()');
  });

  it('notes the clock a mapper of Drizzle’s reads of what a statement answered, once', async () => {
    const d1 = await d1Of(FETCHED);

    const noted = await notedOf(async () =>
      d1.orm.select({ title: sql<string>`${tasks.title}`.mapWith(stamped) }).from(tasks),
    );

    expect(noted).toStrictEqual(['Date.now()']);
  });

  it('notes a statement of SQLite’s own clock, of the kind of read alone', async () => {
    const d1 = await d1Of(FETCHED);

    await expect(
      notedOf(async () => d1.orm.select({ at: sql<string>`datetime('now')` }).from(tasks)),
    ).resolves.toStrictEqual([CLOCK]);
  });

  it('binds a render every visitor shares of SQLite’s own clock to the request', async () => {
    const d1 = await d1Of(FETCHED);

    await expect(
      notedOf(
        async () => d1.orm.select({ at: sql<string>`datetime('now')` }).from(tasks),
        'shared',
      ),
    ).resolves.toStrictEqual([`${CLOCK} (\`select datetime('now') from "tasks"\`)`]);
  });
});

describe('a render of a D1 binding that reads `fetch`, on the engine', () => {
  beforeAll(() => {
    watchUntracked();
  });

  it.each(EVERY_WAY)('keeps a session’s view of a binding given %s', async (given) => {
    const { kept, plain, stats } = await engineOf(await d1Of(FETCHED, given));

    await kept(plain);
    const { follow, personalViews } = await stats();

    expect({ personalViews, timed: follow.timed }).toStrictEqual({ personalViews: 1, timed: {} });
  });

  it('keeps a session’s view of a binding that reads the clock and chance', async () => {
    const { kept, plain, stats } = await engineOf(await d1Of(CLOCKED));

    await kept(plain);
    const { follow, personalViews } = await stats();

    expect({ personalViews, timed: follow.timed }).toStrictEqual({ personalViews: 1, timed: {} });
  });

  it('times a session’s render whose code calls `fetch`, and keeps no view of it', async () => {
    const { fetching, kept, stats } = await engineOf(await d1Of(FETCHED));

    await kept(fetching);
    const { follow, personalViews } = await stats();

    expect(personalViews).toBe(0);
    expect(Object.keys(follow.timed)).toStrictEqual([fetching.component]);
    expect(follow.timed[fetching.component]).toHaveProperty(['fetch()']);
  });

  it('keeps a route every visitor’s', async () => {
    const { plain, shared } = await engineOf(await d1Of(FETCHED));

    await expect(shared(plain)).resolves.toMatchObject({ kind: 'shared' });
  });

  it('binds a route whose code calls `fetch` to the request', async () => {
    const { fetching, shared } = await engineOf(await d1Of(FETCHED));

    await expect(shared(fetching)).resolves.toMatchObject({ kind: 'session' });
  });
});
