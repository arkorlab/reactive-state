import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { pgTable, text as pgText } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { hostOf } from '../../src/authority/database-host.ts';
import { migrate, reactiveDb } from '../../src/cloudflare/db.ts';
import type { AuthorityObject } from '../../src/cloudflare/object.ts';
import { GENERATION_HEADER, type SharedRenderRequest } from '../../src/routing.ts';
import { followDrizzle } from '../../src/sql/index.ts';
import { d1Hosted } from '../../src/sql/sqlite/d1-host.ts';
import { BUILD } from '../support/todo-app/build.ts';
import {
  type AuthorityStub,
  commitsHeard,
  inObject,
  opened as openedObject,
  valueOf,
} from './helpers.ts';
import {
  slowStart,
  ZC_MIGRATION,
  zcDatabase,
  zcOrm,
  zcProgram,
  zcTasks,
} from './zero-config-fixture.ts';

/**
 * An application of one call in its Durable Object, run in workerd: the object makes its D1's log
 * itself as it starts, and writes nothing of it where it stands as it starts again; it follows a
 * write of the application's at its alarm, and prunes the log there; and an object that knows no
 * site — of the test application of Drizzle in D1, made anew for each of its tests — lets go of
 * what it would tell none, and shares no view. What such an object keeps that a site would take, a
 * record of a public field, is `zero-config-kept.test.ts`'s.
 */

const db = env.REACTIVE_D1;
const ROOT = { build: zcProgram.buildId, component: zcProgram.component, props: {} };
/** How long a test's session lives. */
const LIFETIME_MS = 60_000;
/** How far the test's clock moves between two reads of the log: past the object's interval. */
const TICK_MS = 1000;
/** How long the log keeps an entry, by the host's own (`LOG`). */
const KEPT_MS = 3_600_000;
/** How often the object prunes its log. */
const PRUNE_EVERY_MS = 600_000;
/** How long the object's start waits for its log at most, past which calls go on. */
const OPEN_WAIT_MS = 10_000;
/** The route the test application shares, and the counter `main`'s view of it. */
const ROUTE = '/counters/[id]';
const MAIN: SharedRenderRequest = { build: BUILD, props: { id: 'main' }, route: ROUTE };

/** The object's stub, `poke` too, which the application's own code calls after its write. */
type ObjectStub = AuthorityStub & Pick<AuthorityObject, 'poke'>;

/** An object of `namespace`'s own, its alarm deleted as the test ends. */
function objectOf(namespace: DurableObjectNamespace): ObjectStub {
  const stub = namespace.getByName(crypto.randomUUID()) as unknown as ObjectStub;
  onTestFinished(async () => {
    await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.deleteAlarm();
    });
  });
  return stub;
}

/** When the object's alarm is armed for, or `null`. */
async function alarmOf(stub: AuthorityStub): Promise<number | null> {
  return runInDurableObject(stub, async (_instance, state) => state.storage.getAlarm());
}

/** Waits for the object to arm its alarm, as a retained read of its log does. */
async function armed(stub: AuthorityStub): Promise<void> {
  await vi.waitFor(async () => {
    await expect(alarmOf(stub)).resolves.not.toBeNull();
  });
}

/** The object's alarm, run as workerd runs it, whatever armed it: of a new life, where it was let go of. */
async function alarmedOf(stub: AuthorityStub): Promise<void> {
  await inObject(stub, async (instance) => {
    await instance.alarm();
  });
}

/** How many entries the D1's log holds. */
async function logged(): Promise<unknown> {
  return db.prepare('SELECT count(*) AS n FROM _rs_changes').first('n');
}

/** What the D1 holds of its log: its head, its epoch, its entries, and each trigger's row. */
async function logHeld(): Promise<unknown> {
  const [head, epoch, triggers] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT seq FROM sqlite_sequence WHERE name = '_rs_changes'"),
    db.prepare("SELECT value FROM _rs_meta WHERE key = 'epoch'"),
    db.prepare("SELECT rowid, name FROM sqlite_schema WHERE type = 'trigger' ORDER BY rowid"),
  ]);
  return {
    entries: await logged(),
    epoch: epoch?.results,
    head: head?.results,
    triggers: triggers?.results,
  };
}

/** The place the object's storage keeps of the log of its database's store, as it was written. */
async function keptPlace(stub: AuthorityStub): Promise<unknown> {
  return runInDurableObject(stub, (_instance, state) => {
    const [row] = state.storage.sql
      .exec<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'log_place:sql')
      .toArray();
    return row === undefined ? undefined : (JSON.parse(row.value) as unknown);
  });
}

/**
 * The application's object, its table made by its own migration, of a clock the test moves: ahead
 * of workerd's own, by which it runs alarms, so that none the object arms comes due by itself.
 */
async function opened() {
  await db.exec(ZC_MIGRATION);
  let now = Date.now() + KEPT_MS;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  onTestFinished(() => {
    clock.mockRestore();
  });
  const stub = objectOf(env.ZERO_CONFIG);
  const session = { expires: now + LIFETIME_MS, id: 'zero-config', user: 'alice' };
  return {
    advance: (milliseconds = TICK_MS) => {
      now += milliseconds;
    },
    render: async () => valueOf(await stub.render(session, ROOT)),
    session,
    stub,
  };
}

/** Render the shared tasks page through its generation request and keep its signed stream token. */
async function sharedTasks(stub: ObjectStub): Promise<string> {
  const route = { build: zcProgram.buildId, props: {}, route: '/tasks' };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const page = env.ZERO_CONFIG.get(stub.id) as unknown as AuthorityStub;
    const shown = valueOf(
      await page.renderShared(null, {
        ...route,
        generation: request.headers.get(GENERATION_HEADER) ?? '',
      }),
    );
    return Response.json(shown.result.tree, {
      headers: {
        'content-type': request.headers.get('rsc') === '1' ? 'text/x-component' : 'text/html',
      },
    });
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  await stub.gate({ headers: {}, method: 'GET', route: '/tasks', url: '/tasks' });
  const shown = valueOf(await stub.renderShared(null, route));
  if (shown.kind !== 'shared') throw new Error('The tasks page was not shared.');
  return shown.view.token;
}

describe('an application of one call, in its Durable Object', () => {
  beforeEach(async () => {
    for (const table of ['zc_tasks', '_rs_changes', '_rs_meta']) {
      await db.exec(`DROP TABLE IF EXISTS ${table}`);
    }
  });

  it('makes the log of its D1 as it starts, before a call, which logs a write of the application', async () => {
    const { stub } = await opened();

    // A first call that is no render, as an operation's write may be.
    valueOf(await stub.poke());
    await zcOrm.insert(zcTasks).values({ id: 'a', title: 'Written by the application' });

    await expect(
      db
        .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?")
        .bind('zc_tasks')
        .first('n'),
    ).resolves.toBeGreaterThan(0);
    await expect(
      db.prepare("SELECT after FROM _rs_changes WHERE id = 'row'").first('after'),
    ).resolves.toBe('{"k_id":"a"}');
  });

  it('writes nothing of its D1 as it is evicted and starts again, and commits nothing', async () => {
    const { render, stub } = await opened();
    valueOf(await stub.poke());
    await render();
    const before = {
      log: await logHeld(),
      place: await keptPlace(stub),
      revision: (await stub.stats()).revision,
    };
    await evictDurableObject(stub);

    // The object made again over its storage: its start reads the log, which stands, and its
    // first read of it goes on from the place the one before kept.
    valueOf(await stub.poke());

    expect(before.place).toMatchObject({ epoch: expect.stringContaining(':'), seq: 1 });
    expect({
      log: await logHeld(),
      place: await keptPlace(stub),
      revision: (await stub.stats()).revision,
    }).toStrictEqual(before);
  });

  it('tells of the row written while it was evicted, and of no table whole', async () => {
    const { render, stub } = await opened();
    valueOf(await stub.poke());
    await render();
    const before = (await stub.stats()).revision;
    await evictDurableObject(stub);
    await zcOrm.insert(zcTasks).values({ id: 'a', title: 'Written while it was away' });
    const heard = commitsHeard();

    valueOf(await stub.poke());

    expect((await stub.stats()).revision).toBe(before + 1);
    // The commit names the row's record, which one of a table whole names none of.
    expect(heard()).toStrictEqual([['zcTasks:row']]);
    expect(JSON.stringify((await render()).tree)).toContain('Written while it was away');
    // The entry of the table its first start logged, and the row's: its second start logged none.
    await expect(logged()).resolves.toBe(2);
  });

  it('makes the log anew at the first render of a start once a migration made the table again, and renders what read it', async () => {
    const { render, stub } = await opened();
    valueOf(await stub.poke());
    await zcOrm.insert(zcTasks).values({ id: 'a', title: 'Before the migration' });
    valueOf(await stub.poke());
    await render();
    const before = (await stub.stats()).revision;
    await evictDurableObject(stub);
    // The table made again, as a migration of SQLite's makes one of other columns: its triggers go
    // with it, and its rows with no entry of them.
    await db.batch([
      db.prepare('DROP TABLE zc_tasks'),
      db.prepare(ZC_MIGRATION),
      db.prepare("INSERT INTO zc_tasks VALUES ('b', 'After the migration')"),
    ]);

    valueOf(await stub.poke());

    expect((await stub.stats()).revision).toBe(before + 1);
    expect(JSON.stringify((await render()).tree)).toContain('After the migration');

    // Made beside the first render of the start, once the render has its answer: no call waits for
    // it, so the test does.
    await vi.waitFor(async () => {
      await expect(
        db
          .prepare(
            "SELECT count(*) AS n FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?",
          )
          .bind('zc_tasks')
          .first('n'),
      ).resolves.toBe(5);
    });
  });

  it('repairs the D1 log when an existing page reconnects after eviction', async () => {
    const { advance, render, session, stub } = await opened();
    const { frame } = await render();
    await evictDurableObject(stub);
    await db.batch([db.prepare('DROP TABLE zc_tasks'), db.prepare(ZC_MIGRATION)]);
    const stream = valueOf(await stub.events(session, frame.subscription));
    const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
    try {
      await reader.read();
      await vi.waitFor(async () => {
        await expect(
          db
            .prepare(
              "SELECT count(*) FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'zc_tasks'",
            )
            .first('count(*)'),
        ).resolves.toBe(5);
      });
      await zcOrm.insert(zcTasks).values({ id: 'b', title: 'After reconnecting' });
      advance();
      await alarmedOf(stub);

      await expect(reader.read()).resolves.toMatchObject({
        value: expect.stringContaining('event: frame'),
      });
    } finally {
      await reader.cancel();
    }
  });

  it('repairs D1 when a shared page reconnects after eviction and keeps HEAD a probe', async () => {
    const { stub } = await opened();
    const token = await sharedTasks(stub);
    await evictDurableObject(stub);
    await db.batch([
      db.prepare('DROP TABLE zc_tasks'),
      db.prepare('DROP TABLE _rs_changes'),
      db.prepare('DROP TABLE _rs_meta'),
      db.prepare(ZC_MIGRATION),
    ]);
    const triggers = async () => {
      return db
        .prepare(
          "SELECT count(*) AS n FROM sqlite_schema WHERE type = 'trigger' AND tbl_name = 'zc_tasks'",
        )
        .first('n');
    };
    const head = valueOf(await stub.sharedEvents(token, true));
    await head.cancel();

    await expect(triggers()).resolves.toBe(0);

    const stream = valueOf(await stub.sharedEvents(token));
    try {
      await vi.waitFor(async () => {
        await expect(triggers()).resolves.toBe(5);
      });
    } finally {
      await stream.cancel();
    }
  });

  it('answers its first call once the log is made, as it starts', async () => {
    await db.exec(ZC_MIGRATION);
    slowStart.made = false;

    await objectOf(env.SLOW_START).stats();

    expect(slowStart.made).toBe(true);
  });

  it(
    'answers its calls of a log whose making ends not, rather than wait past what Cloudflare lets it',
    { timeout: 40_000 },
    async () => {
      await db.exec(ZC_MIGRATION);
      const stub = objectOf(env.HUNG_START);
      const session = { expires: Date.now() + LIFETIME_MS, id: 'zero-config', user: 'alice' };
      const started = Date.now();

      await stub.stats();
      const waited = Date.now() - started;
      // A render, and an alarm, which ask for the log again: of no more wait, past its start's.
      const rendered = valueOf(await stub.render(session, ROOT));
      await inObject(stub, async (instance) => {
        await instance.alarm();
      });
      const all = Date.now() - started;

      expect(waited).toBeLessThan(OPEN_WAIT_MS + TICK_MS * 5);
      expect(all).toBeLessThan(OPEN_WAIT_MS + TICK_MS * 5);
      expect(rendered.frame.revision).toBe(0);
    },
  );

  it('arms its alarm to prune the log of none else to arm it, and again after each', async () => {
    await db.exec(ZC_MIGRATION);
    const stub = objectOf(env.ZERO_CONFIG);

    await stub.stats();
    const first = await alarmOf(stub);

    // Run as workerd runs it, which lets go of the alarm it runs: what is armed after is new.
    await expect(runDurableObjectAlarm(stub)).resolves.toBe(true);

    const again = await alarmOf(stub);

    expect(first).not.toBeNull();
    expect(again).not.toBeNull();
    expect((again ?? 0) - Date.now()).toBeLessThanOrEqual(PRUNE_EVERY_MS);
  });

  it("says why it makes no log before the application's migration, and makes it at a render after it", async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {
      // What the object says of the log it could not make, asserted below.
    });
    onTestFinished(() => {
      errors.mockRestore();
    });
    const stub = objectOf(env.ZERO_CONFIG);
    const session = { expires: Date.now() + LIFETIME_MS, id: 'zero-config', user: 'alice' };

    // Asked inside the object, where what it throws is caught: thrown across its RPC, it would be
    // reported as the object's own uncaught exception besides.
    await inObject(stub, async (instance) => {
      await expect(instance.render(session, ROOT)).rejects.toThrow('Failed query');
    });
    await db.exec(ZC_MIGRATION);
    const started = valueOf(await stub.render(session, ROOT));
    await zcOrm.insert(zcTasks).values({ id: 'a', title: 'Logged' });

    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining("Run the application's migrations"),
    );
    expect(started.frame.revision).toBe(0);
    await expect(
      db.prepare("SELECT after FROM _rs_changes WHERE id = 'row'").first('after'),
    ).resolves.toBe('{"k_id":"a"}');
  });

  it("makes the log at its alarm after the application's migration, as of a view it follows", async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {
      // What the object says of the log it could not make.
    });
    onTestFinished(() => {
      errors.mockRestore();
    });
    const stub = objectOf(env.ZERO_CONFIG);
    // The object started, and its log made not: no table is there yet.
    await stub.stats();

    await db.exec(ZC_MIGRATION);
    await inObject(stub, async (instance) => {
      await instance.alarm();
    });
    await zcOrm.insert(zcTasks).values({ id: 'a', title: 'Logged' });

    await expect(
      db.prepare("SELECT after FROM _rs_changes WHERE id = 'row'").first('after'),
    ).resolves.toBe('{"k_id":"a"}');
  });

  it("makes the log at a route's render after the application's migration, as a routed page's", async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {
      // What the object says of the log it could not make.
    });
    onTestFinished(() => {
      errors.mockRestore();
    });
    const stub = objectOf(env.ZERO_CONFIG);
    const session = { expires: Date.now() + LIFETIME_MS, id: 'zero-config', user: 'alice' };
    await stub.stats();

    await db.exec(ZC_MIGRATION);
    // A route's root, as a Next.js route renders it (`shared-root.ts`): of none here, a refusal.
    await inObject(stub, async (instance) => {
      await instance.renderShared(session, { build: zcProgram.buildId, props: {}, route: '/none' });
    });
    await zcOrm.insert(zcTasks).values({ id: 'a', title: 'Logged' });

    await expect(
      db.prepare("SELECT after FROM _rs_changes WHERE id = 'row'").first('after'),
    ).resolves.toBe('{"k_id":"a"}');
  });

  it('renders again what read a write of the application, of its log at its alarm', async () => {
    const { advance, render, stub } = await opened();
    valueOf(await stub.poke());
    await render();
    await armed(stub);
    const before = (await stub.stats()).revision;
    await zcOrm.insert(zcTasks).values({ id: 'a', title: 'Written by the application' });
    advance();

    await expect(runDurableObjectAlarm(stub)).resolves.toBe(true);

    expect((await stub.stats()).revision).toBeGreaterThan(before);
    expect(JSON.stringify((await render()).tree)).toContain('Written by the application');
  });

  it('prunes its log from its alarm, of what the log keeps no longer, at most every ten minutes', async () => {
    const { advance, render, stub } = await opened();
    const alarmed = async () => alarmedOf(stub);
    await render();
    await zcOrm.insert(zcTasks).values({ id: 'a', title: 'Kept a while' });
    advance(KEPT_MS);

    await alarmed();
    const pruned = await logged();
    await zcOrm.insert(zcTasks).values({ id: 'b', title: 'Kept until the next prune' });
    advance();
    await alarmed();
    const kept = await logged();
    advance(PRUNE_EVERY_MS);
    await alarmed();

    expect({ kept, pruned }).toStrictEqual({ kept: 1, pruned: 0 });
    await expect(logged()).resolves.toBe(0);
  });

  it('prunes nothing again at the alarm of a life begun within ten minutes of its last prune', async () => {
    const { advance, render, stub } = await opened();
    const alarmed = async () => alarmedOf(stub);
    await render();
    await zcOrm.insert(zcTasks).values({ id: 'a', title: 'Kept a while' });
    advance(KEPT_MS);
    const prunedAt = Date.now();
    await alarmed();
    const pruned = await logged();
    await zcOrm.insert(zcTasks).values({ id: 'b', title: 'Kept until the next prune' });
    advance();

    // Let go of a second after its prune, as an object nobody reads is between two of its alarms:
    // the life the next alarm starts knows when the one before it pruned, and arms its alarm for
    // ten minutes from that prune, not from its own start. Run as workerd runs it, which lets go
    // of the alarm it runs: what is armed after is that life's own.
    await evictDurableObject(stub);

    await expect(runDurableObjectAlarm(stub)).resolves.toBe(true);

    const kept = await logged();
    const next = await alarmOf(stub);
    advance(PRUNE_EVERY_MS);
    await evictDurableObject(stub);
    await alarmed();

    expect({ kept, pruned }).toStrictEqual({ kept: 1, pruned: 0 });
    expect(next).toBe(prunedAt + PRUNE_EVERY_MS);
    await expect(logged()).resolves.toBe(0);
  });
});

describe('`./db` in a Worker', () => {
  it("refuses a schema of PostgreSQL's tables, and runs no migration", async () => {
    const items = pgTable('items', { id: pgText().primaryKey() });

    await expect(reactiveDb({ items })).rejects.toThrow(
      "A Worker holds no database of a schema of PostgreSQL's tables",
    );
    await expect(migrate(zcDatabase, 'drizzle')).rejects.toThrow('A Worker runs no migration');
  });

  it('reads the D1 it is named, and refuses one the Worker is not bound', async () => {
    // As its first statement runs, never as `reactiveDb` is called: an application calls it as
    // `@/db` loads, and Cloudflare evaluates a Worker's modules as it is uploaded, of an
    // environment that holds no D1 yet — a refusal there refuses the upload (10021).
    const unbound = await reactiveDb({ zcTasks }, { binding: 'NO_SUCH_D1' });

    await expect(unbound.orm.select().from(zcTasks)).rejects.toThrow(
      'NO_SUCH_D1 is no D1 database bound to this Worker',
    );

    const { orm } = await reactiveDb({ zcTasks }, { binding: 'REACTIVE_D1' });
    await db.exec('DROP TABLE IF EXISTS zc_tasks');
    await db.exec(ZC_MIGRATION);
    await orm.insert(zcTasks).values({ id: 'n', title: 'Named' });

    await expect(db.prepare('SELECT title FROM zc_tasks').first('title')).resolves.toBe('Named');
  });

  it('reads the log in one batch of two statements as it opens again, and writes no row', async () => {
    for (const table of ['zc_tasks', '_rs_changes', '_rs_meta']) {
      await db.exec(`DROP TABLE IF EXISTS ${table}`);
    }
    await db.exec(ZC_MIGRATION);
    // What each batch a host asked of the D1 came to, as D1 counts it: of the schema's rows too.
    const batches: { changed: boolean; statements: number; written: number }[] = [];
    const counting = {
      batch: async (statements: unknown[]) => {
        const results = await db.batch(statements as D1PreparedStatement[]);
        batches.push({
          changed: results.some((result) => result.meta.changed_db),
          statements: statements.length,
          written: results.reduce((sum, result) => sum + result.meta.rows_written, 0),
        });
        return results;
      },
      prepare: (statement: string) => db.prepare(statement),
    };
    const host = () => d1Hosted(counting, followDrizzle({ zcTasks }), KEPT_MS);
    await host().open();
    const made = batches.splice(0);

    await host().open();

    // The batch of `captureSql()`, its read of no log having failed; then one read, of two statements.
    expect(made).toStrictEqual([{ changed: true, statements: 16, written: expect.any(Number) }]);
    expect(batches).toStrictEqual([{ changed: false, statements: 2, written: 0 }]);
  });

  it("answers a write's own changes, not the rows the log's triggers wrote beside them", async () => {
    const { db: database, orm } = await reactiveDb({ zcTasks });
    for (const table of ['zc_tasks', '_rs_changes', '_rs_meta']) {
      await db.exec(`DROP TABLE IF EXISTS ${table}`);
    }
    await db.exec(ZC_MIGRATION);
    await hostOf(database)?.open();

    const inserted = await orm.insert(zcTasks).values({ id: 'a', title: 'one' }).run();
    const own = await db.prepare("UPDATE zc_tasks SET title = 'two' WHERE id = 'a'").run();

    expect(inserted.meta.changes).toBe(1);
    // D1's own count of a write of the table holds the log's row.
    expect(own.meta.changes).toBe(2);
  });
});

describe('an object that knows no site', () => {
  it('shares no view, its gate letting each request through to its page', async () => {
    const stub = await openedObject(env.SITELESS);

    await expect(stub.renderShared(null, MAIN)).resolves.toMatchObject({
      ok: true,
      value: { kind: 'session' },
    });
    await expect(
      stub.gate({ headers: {}, method: 'GET', route: ROUTE, url: '/counters/main' }),
    ).resolves.toStrictEqual({ ok: true, value: { kind: 'pass' } });
  });
});
