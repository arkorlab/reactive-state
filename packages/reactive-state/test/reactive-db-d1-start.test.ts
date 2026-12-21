import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { eq, sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { LOG } from '../src/authority/database-host.ts';
import type { RowChange } from '../src/authority/dependencies.ts';
import { startAuthority } from '../src/authority/index.ts';
import { Engine } from '../src/authority/node-engine.ts';
import { type ComponentProgram, PROTOCOL_VERSION, type RenderScope } from '../src/program.ts';
import { GENERATION_HEADER, type RouteRegistration } from '../src/routing.ts';
import { reactiveDb } from '../src/sql/db.ts';
import { ownInternals } from '../src/sql/follow-internals.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { d1Hosted } from '../src/sql/sqlite/d1-host.ts';
import { type LocalD1, localD1 } from '../src/sql/sqlite/local-d1.ts';

/**
 * A start of `reactiveDb` over D1, a file in D1's shape here: its host reads once what the database
 * holds of the change log, and writes nothing where that is what `captureSql()` makes — the log's
 * tables and its epoch, each followed table's triggers as the store itself holds the database to
 * them, and no trigger `captureSql()` would drop. Where anything of it differs, or the read fails,
 * it runs the batch of `captureSql()` as ever, and whatever read the tables renders again.
 */

const cards = sqliteTable('cards', { id: text().primaryKey(), title: text().notNull() });
const labels = sqliteTable('labels', { id: text().primaryKey(), name: text().notNull() });
const schema = { cards, labels };
/** The application's migration of its two tables, and its first rows. */
const DDL = [
  'CREATE TABLE cards (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL)',
  'CREATE TABLE labels (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL)',
];
const SEED = [
  "INSERT INTO cards VALUES ('c1', 'First')",
  "INSERT INTO labels VALUES ('l1', 'Urgent')",
];
const BUILD = 'b_reactive_db_d1_start';
/** Long enough that only `poke()` reads the log in a test. */
const IDLE_POLL_MS = 60_000;
/** Past the while a commit leaves a view before it is evaluated again. */
const SETTLED_MS = 150;
/** Past how long a store keeps what it read of the schema. */
const SCHEMA_KEPT_MS = 11_000;
/** The deployment of the stand-in site that renders the routes' pages. */
const DEPLOYMENT = 'dpl_start';
/** What a process has of where `reactiveDb`'s file is, before a test says. */
const environment = { file: process.env['D1_FILE'] };

/** A directory of the test's own, removed as it ends. */
function directory(): string {
  const made = mkdtempSync(path.join(tmpdir(), 'reactive-d1-start-'));
  onTestFinished(() => {
    rmSync(made, { force: true, recursive: true });
  });
  return made;
}

/** Runs `statements` on `file`, through a connection of their own. */
function run(file: string, statements: readonly string[]): void {
  using db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 5000');
  for (const statement of statements) db.exec(statement);
}

/** A file of the application's tables and rows, and of no log: as its migrations leave it. */
function migrated(statements: readonly string[] = [...DDL, ...SEED]): string {
  const file = path.join(directory(), 'd1.sqlite');
  run(file, statements);
  return file;
}

/** The name of the log's trigger of `event` of the table declared as `declared`. */
function triggerOf(declared: string, event: string): string {
  return `_rsd_${Buffer.from(declared).toString('hex')}_${event}`;
}

/**
 * What a connection of its own reads of `file`, which writes nothing: the log's head, its epoch and
 * each trigger's row, and SQLite's `data_version`, which is another number once any other
 * connection committed a change of the file — a statement of the schema's too — and the same
 * after one that read alone, or wrote nothing.
 */
function witnessOf(file: string) {
  const db = new DatabaseSync(file);
  onTestFinished(() => {
    db.close();
  });
  const one = (statement: string): unknown => Object.values(db.prepare(statement).get() ?? {})[0];
  const triggers = (): readonly string[] => {
    return db
      .prepare("SELECT rowid, name FROM sqlite_schema WHERE type = 'trigger' ORDER BY rowid")
      .all()
      .map((row) => `${String(row['rowid'])}:${String(row['name'])}`);
  };
  return {
    entries: (): readonly string[] => {
      return db
        .prepare('SELECT tbl, id FROM _rs_changes ORDER BY seq')
        .all()
        .map((row) => `${String(row['tbl'])}/${String(row['id'])}`);
    },
    log: () => {
      return {
        epoch: one("SELECT value FROM _rs_meta WHERE key = 'epoch'"),
        head: one("SELECT seq FROM sqlite_sequence WHERE name = '_rs_changes'"),
        triggers: triggers(),
      };
    },
    triggers,
    version: () => one('PRAGMA data_version'),
  };
}

/** What a host asked of its binding: each batch's statements, and each statement it ran alone. */
interface Asked {
  readonly batches: string[][];
  readonly alone: string[];
}

/** `binding`, noting what is asked of it; its first `refused` batches fail, as of a D1 that is away. */
function counted(
  binding: LocalD1,
  refused = 0,
): { readonly asked: Asked; readonly binding: LocalD1 } {
  type Statement = ReturnType<LocalD1['prepare']>;
  const asked: Asked = { alone: [], batches: [] };
  const noting = (statement: Statement): Statement => {
    const alone = <T>(ran: () => Promise<T>): Promise<T> => {
      asked.alone.push(statement.sql);
      return ran();
    };
    return {
      ...statement,
      all: () => alone(() => statement.all()),
      bind: (...values) => noting(statement.bind(...values)),
      first: (column) => alone(() => statement.first(column)),
      raw: (options) => alone(() => statement.raw(options)),
      run: () => alone(() => statement.run()),
    };
  };
  return {
    asked,
    binding: {
      batch: async (statements) => {
        asked.batches.push((statements as Statement[]).map((statement) => statement.sql));
        if (asked.batches.length <= refused) {
          throw new Error(`D1 is away (${String(asked.batches.length)})`);
        }
        return binding.batch(statements);
      },
      close: () => {
        binding.close();
      },
      prepare: (statement) => noting(binding.prepare(statement)),
    },
  };
}

type Follow = Parameters<typeof d1Hosted>[1];

/** A follow of the cards and the labels, as a process that starts makes its own. */
function followed(): Follow {
  return followDrizzle(schema);
}

/**
 * The host of a start over `file`, of `follow`: what `reactiveDb` gives its authority of a D1
 * binding (`d1Hosted`), of a binding that notes what is asked of it.
 */
function hosting(file: string, follow: Follow = followed(), refused = 0) {
  const opened = localD1(file);
  onTestFinished(() => {
    opened.close();
  });
  const { asked, binding } = counted(opened, refused);
  return { asked, capture: follow.captureSql(), host: d1Hosted(binding, follow, LOG.keptMs) };
}

/**
 * What a store of the cards and the labels, made anew, finds of the triggers in `file` at its first
 * read of the log: those `captureSql()` makes (`settled`), others (`untriggered`, which it renders
 * everything again of, each second), or a log it cannot read (`unread`).
 */
async function storeFinds(
  file: string,
  follow: Follow = followed(),
): Promise<'settled' | 'unread' | 'untriggered'> {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {
    // What the store says of triggers that are not `captureSql()`'s.
  });
  const binding = localD1(file);
  try {
    const page = await ownInternals(follow).storeOf(binding).changes(Number.MAX_SAFE_INTEGER, 1);
    return /:u\d+$/u.test(page.epoch) ? 'untriggered' : 'settled';
  } catch {
    return 'unread';
  } finally {
    binding.close();
    warned.mockRestore();
  }
}

/** A statement of `capture` that makes the trigger `name`. */
function making(capture: readonly string[], name: string): string {
  const made = capture.find((statement) => statement.startsWith(`CREATE TRIGGER "${name}" `));
  if (made === undefined) throw new Error(`No statement makes ${name}.`);
  return made;
}

/**
 * What differs of a log made whole, by the statements that alter it; what a store finds of it
 * then; and whether a start that made the log again leaves it standing — a log's own table of
 * other columns is no table `captureSql()` makes again.
 */
const DIFFERENCES = [
  {
    alter: [`DROP TRIGGER "${triggerOf('cards', 'update')}"`],
    name: 'a trigger was dropped by hand',
    stands: true,
    store: 'untriggered',
  },
  {
    alter: [
      `DROP TRIGGER "${triggerOf('cards', 'insert')}"`,
      `CREATE TRIGGER "${triggerOf('cards', 'insert')}" AFTER INSERT ON "cards" BEGIN INSERT INTO _rs_changes (tbl, id, before, after, at) VALUES ('cards', '', NULL, NULL, 0); END`,
    ],
    name: 'a trigger is of other text',
    stands: true,
    store: 'untriggered',
  },
  {
    alter: [
      'CREATE TABLE audit (id TEXT)',
      'CREATE TRIGGER audited AFTER INSERT ON cards BEGIN INSERT INTO audit VALUES (NEW.id); END',
    ],
    name: "a trigger of the application's came after",
    stands: true,
    store: 'untriggered',
  },
  {
    alter: ["DELETE FROM _rs_meta WHERE key = 'epoch'"],
    name: 'the epoch is gone',
    stands: true,
    store: 'unread',
  },
  {
    alter: ['DROP TABLE _rs_changes'],
    name: 'the log is gone',
    stands: true,
    store: 'unread',
  },
  {
    alter: ['DROP INDEX _rs_changes_at'],
    name: "the log's index is gone",
    stands: true,
    store: 'settled',
  },
  {
    alter: ['ALTER TABLE _rs_changes ADD COLUMN note TEXT'],
    name: "the log's table is of other columns",
    stands: false,
    store: 'settled',
  },
] as const;

describe('what the host of a D1 binding asks of it as it opens', () => {
  it('reads the log in one batch of two statements, and writes nothing where it stands', async () => {
    const file = migrated();
    const witness = witnessOf(file);
    await hosting(file).host.open();
    const before = { log: witness.log(), version: witness.version() };
    const again = hosting(file);

    await again.host.open();

    // One round trip, of two reads, and nothing after it.
    expect(again.asked.alone).toStrictEqual([]);
    expect(again.asked.batches).toStrictEqual([
      [expect.stringMatching(/^SELECT /u), expect.stringMatching(/^SELECT /u)],
    ]);
    expect({ log: witness.log(), version: witness.version() }).toStrictEqual(before);
    await expect(storeFinds(file)).resolves.toBe('settled');
  });

  it('writes nothing at a third start either, nor at one of the same host again', async () => {
    const file = migrated();
    const witness = witnessOf(file);
    const first = hosting(file);
    await first.host.open();
    const version = witness.version();

    await first.host.open();
    await hosting(file).host.open();
    await hosting(file).host.open();

    expect(witness.version()).toBe(version);
    expect(witness.entries()).toStrictEqual(['cards/', 'labels/']);
  });

  it('makes the log over a database that holds none, its read of it having failed', async () => {
    const said = [vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')];
    onTestFinished(() => {
      for (const spy of said) spy.mockRestore();
    });
    const file = migrated();
    const witness = witnessOf(file);
    const { asked, capture, host } = hosting(file);

    await host.open();

    // The read, which no table of the log answers, then the batch of `captureSql()` as ever.
    expect(asked.batches).toStrictEqual([[expect.any(String), expect.any(String)], capture]);
    expect(asked.alone).toStrictEqual([]);
    expect(witness.entries()).toStrictEqual(['cards/', 'labels/']);
    expect(witness.triggers()).toHaveLength(10);
    expect(said.map((spy) => spy.mock.calls)).toStrictEqual([[], []]);
  });

  it('makes the log as ever where D1 refused the read of it, though it stands', async () => {
    const file = migrated();
    const witness = witnessOf(file);
    await hosting(file).host.open();
    const version = witness.version();
    const { asked, capture, host } = hosting(file, followed(), 1);

    await host.open();

    // In doubt, it writes: an entry of each table more.
    expect(asked.batches).toHaveLength(2);
    expect(asked.batches[1]).toStrictEqual(capture);
    expect(witness.version()).not.toBe(version);
    expect(witness.entries()).toStrictEqual(['cards/', 'labels/', 'cards/', 'labels/']);
  });

  it('tells the fault of the batch of `captureSql()` where D1 answers neither', async () => {
    const file = migrated();
    const { asked, capture, host } = hosting(file, followed(), Infinity);

    await expect(host.open()).rejects.toThrow('D1 is away');

    expect(asked.batches.at(-1)).toStrictEqual(capture);
  });

  it('tells the fault of tables the migrations have not made yet, as ever', async () => {
    const file = migrated(['CREATE TABLE unrelated (id TEXT)']);
    const { host } = hosting(file);

    await expect(host.open()).rejects.toThrow('no such table');
  });

  it.each(DIFFERENCES)('makes the log as ever where $name', async ({ alter, stands, store }) => {
    const file = migrated();
    const witness = witnessOf(file);
    await hosting(file).host.open();
    run(file, alter);
    const found = await storeFinds(file);
    const version = witness.version();
    const second = hosting(file);

    await second.host.open();

    const written = witness.version();
    const after = await storeFinds(file);
    await hosting(file).host.open();

    // The store's own finding of the triggers, before the start and after it.
    expect(found).toBe(store);
    expect(after).toBe('settled');
    // It wrote: the batch of `captureSql()`, after the read.
    expect(second.asked.batches.at(-1)).toStrictEqual(second.capture);
    expect(written).not.toBe(version);
    // The start after it writes nothing, where what it made is what `captureSql()` makes.
    expect(witness.version() === written).toBe(stands);
  });

  it('makes the log at every start where a trigger stands on the log itself, as ever', async () => {
    const file = migrated();
    const witness = witnessOf(file);
    await hosting(file).host.open();
    // A trigger of the log's own table, which may drop its entries: no table's triggers are
    // `captureSql()`'s to the store then, and no batch of `captureSql()` drops it.
    run(file, [
      'CREATE TABLE audit (id TEXT)',
      'CREATE TRIGGER on_log AFTER INSERT ON _rs_changes BEGIN INSERT INTO audit VALUES (NEW.id); END',
    ]);
    const version = witness.version();

    await hosting(file).host.open();

    const written = witness.version();
    await hosting(file).host.open();

    await expect(storeFinds(file)).resolves.toBe('untriggered');
    expect(written).not.toBe(version);
    expect(witness.version()).not.toBe(written);
  });

  it('makes the log as ever of a table the schema gained', async () => {
    const more = sqliteTable('more', { id: text().primaryKey() });
    const file = migrated([...DDL, 'CREATE TABLE more (id TEXT PRIMARY KEY NOT NULL)']);
    const witness = witnessOf(file);
    await hosting(file).host.open();
    const version = witness.version();
    const gained = (): Follow => followDrizzle({ ...schema, more });

    await hosting(file, gained()).host.open();

    const written = witness.version();
    await hosting(file, gained()).host.open();

    expect(written).not.toBe(version);
    expect(witness.entries()).toStrictEqual(['cards/', 'labels/', 'cards/', 'labels/', 'more/']);
    expect(witness.version()).toBe(written);
  });

  it('makes the log as ever of a table whose keys the schema changed', async () => {
    const keyed = sqliteTable(
      'cards',
      { id: text().primaryKey(), title: text().notNull() },
      (table) => [index('cards_title').on(table.title)],
    );
    const file = migrated();
    const witness = witnessOf(file);
    await hosting(file).host.open();
    const version = witness.version();
    const changed = (): Follow => followDrizzle({ cards: keyed, labels });

    await hosting(file, changed()).host.open();

    const written = witness.version();
    await hosting(file, changed()).host.open();

    expect(written).not.toBe(version);
    await expect(storeFinds(file, changed())).resolves.toBe('settled');
    expect(witness.version()).toBe(written);
  });

  it('drops the triggers of a table that has keys no more, made after its others', async () => {
    const keyless = sqliteTable('cards', { id: text(), title: text() });
    const loose = (): Follow => followDrizzle({ cards: keyless, labels });
    const stale = triggerOf('cards', 'replaced_insert');
    const file = migrated();
    const witness = witnessOf(file);
    await hosting(file, loose()).host.open();
    // The trigger of the table's keys of before, which `captureSql()` drops and makes no more: as
    // the log's own it reads, of the application's it is none, and the store finds nothing of it.
    run(file, [making(followed().captureSql(), stale)]);
    const found = await storeFinds(file, loose());
    const version = witness.version();

    await hosting(file, loose()).host.open();

    const written = witness.version();
    await hosting(file, loose()).host.open();

    expect(found).toBe('settled');
    expect(written).not.toBe(version);
    expect(witness.triggers().join(' ')).not.toContain(stale);
    expect(witness.version()).toBe(written);
  });

  it('writes nothing of a table the schema holds no more, whose triggers stay', async () => {
    const file = migrated();
    const witness = witnessOf(file);
    await hosting(file).host.open();
    const before = { log: witness.log(), version: witness.version() };

    await hosting(file, followDrizzle({ cards })).host.open();

    expect({ log: witness.log(), version: witness.version() }).toStrictEqual(before);
    expect(witness.triggers().join(' ')).toContain(triggerOf('labels', 'insert'));
  });
});

describe('two hosts of one D1', () => {
  it('each make the log where both found none, and leave it standing', async () => {
    const file = migrated();
    const witness = witnessOf(file);
    const [one, other] = [hosting(file), hosting(file)];
    const unmade = witness.version();

    await Promise.all([one.host.open(), other.host.open()]);

    const written = witness.version();
    run(file, ["UPDATE cards SET title = 'Second' WHERE id = 'c1'"]);
    const version = witness.version();
    await hosting(file).host.open();

    // Each read before either wrote, so each wrote, one after the other, as two starts ever did.
    expect(one.asked.batches.at(-1)).toStrictEqual(one.capture);
    expect(other.asked.batches.at(-1)).toStrictEqual(other.capture);
    expect(written).not.toBe(unmade);
    expect(witness.entries()).toStrictEqual([
      'cards/',
      'labels/',
      'cards/',
      'labels/',
      'cards/row',
    ]);
    expect(witness.version()).toBe(version);
  });

  it('write nothing where both found the log standing', async () => {
    const file = migrated();
    const witness = witnessOf(file);
    await hosting(file).host.open();
    const before = { log: witness.log(), version: witness.version() };

    await Promise.all([hosting(file).host.open(), hosting(file).host.open()]);

    expect({ log: witness.log(), version: witness.version() }).toStrictEqual(before);
  });

  it('logs each row written beside a start, and no table whole between them', async () => {
    const file = migrated();
    const witness = witnessOf(file);
    await hosting(file).host.open();
    const late = hosting(file);

    run(file, ["UPDATE cards SET title = 'Second' WHERE id = 'c1'"]);
    const opening = late.host.open();
    run(file, ["UPDATE labels SET name = 'Later' WHERE id = 'l1'"]);
    await opening;
    run(file, ["UPDATE cards SET title = 'Third' WHERE id = 'c1'"]);

    expect(witness.entries()).toStrictEqual([
      'cards/',
      'labels/',
      'cards/row',
      'labels/row',
      'cards/row',
    ]);
  });
});

/** What a commit's rows name, each as its table, its record and what is not known of it. */
function namedBy(rows: readonly RowChange[]): readonly (readonly string[])[] {
  return rows.map((row) => [row.table, row.id, row.unknown ?? 'known']);
}

/** The store of the authority that follows the file beside the application's own. */
const BESIDE = 'beside';

/** The place the authority's file `filename` keeps of the log of the store `beside`. */
function placeIn(filename: string): unknown {
  using file = new DatabaseSync(filename, { readOnly: true });
  const row = file.prepare('SELECT value FROM meta WHERE key = ?').get(`log_place:${BESIDE}`);
  return row === undefined ? undefined : JSON.parse(String(row['value']));
}

/** A route every visitor shares of the root `components/<name>`, at `/<name>`. */
function routeOf(name: string): RouteRegistration {
  return {
    blocking: true,
    middleware: [],
    page: `${name}/page.tsx`,
    params: [],
    props: {},
    root: `components/${name}`,
    route: `/${name}`,
    shared: true,
  };
}

/** Resolves once a view a commit changed would have been evaluated again behind it. */
async function settled(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, SETTLED_MS);
  });
}

/** How often each root of the application of two routes was evaluated. */
const evaluated = { card: 0, label: 0 };

/**
 * A start of the application over the file `D1_FILE` names: `reactiveDb` of the cards and the
 * labels, and its authority over `stateDir`, of two routes every visitor shares — `/card`, which
 * reads the card `c1`, and `/label`, which reads the label `l1` — its site rendering each page as
 * its root does. Each commit it announces is noted, as what its rows name.
 */
async function starting(stateDir: string) {
  const { db, orm } = await reactiveDb(schema);
  const programOf = (name: 'card' | 'label'): ComponentProgram => {
    return {
      buildId: BUILD,
      component: `components/${name}`,
      evaluate: async (_props: unknown, $: RenderScope) => {
        evaluated[name] += 1;
        if (name === 'card') {
          const [card] = await orm.select().from(cards).where(eq(cards.id, 'c1'));
          return $.h('p', null, card?.title ?? 'none');
        }
        const [label] = await orm.select().from(labels).where(eq(labels.id, 'l1'));
        return $.h('p', null, label?.name ?? 'none');
      },
      protocolVersion: PROTOCOL_VERSION,
      updaters: {},
      writable: [],
    };
  };
  const authority = await startAuthority({
    buildId: BUILD,
    database: db,
    externalPollMs: IDLE_POLL_MS,
    programs: [programOf('card'), programOf('label')],
    routes: [routeOf('card'), routeOf('label')],
    stateDir,
  });
  const { engine } = authority;
  engine.site(async (page, headers) => {
    const answer = await engine.renderShared(null, {
      build: BUILD,
      generation: headers[GENERATION_HEADER],
      props: {},
      route: page,
    });
    const view = answer.kind === 'shared' ? `g${String(answer.view.generation)}` : 'session';
    return new Response(`${JSON.stringify(answer.result.tree)}|${view}`, {
      headers: {
        'content-type': headers['rsc'] === '1' ? 'text/x-component' : 'text/html; charset=utf-8',
        'x-nextjs-deployment-id': DEPLOYMENT,
      },
    });
  });
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= authority.close();
    return closing;
  };
  onTestFinished(close);
  const commits: (readonly (readonly string[])[])[] = [];
  engine.onCommit((event) => {
    commits.push(namedBy(event.rows));
  });
  const ask = (url: string) =>
    engine.gate({ deployment: DEPLOYMENT, headers: {}, method: 'GET', route: url, url });
  return { ask, close, commits, engine, orm };
}

/** The file `D1_FILE` names from here on, of the application's tables and rows, and a state directory. */
function application(): { readonly file: string; readonly stateDir: string } {
  const file = migrated();
  process.env['D1_FILE'] = file;
  return { file, stateDir: path.join(path.dirname(file), 'state') };
}

describe('an authority of `reactiveDb` over D1 that starts again', () => {
  afterEach(() => {
    if (environment.file === undefined) delete process.env['D1_FILE'];
    else process.env['D1_FILE'] = environment.file;
    Object.assign(evaluated, { card: 0, label: 0 });
  });

  it('evaluates none of the views it kept, and the one a write changed meanwhile alone', async () => {
    const { file, stateDir } = application();
    const witness = witnessOf(file);
    const first = await starting(stateDir);
    await first.engine.poke();
    await first.ask('/card');
    await first.ask('/label');
    const revision = first.engine.revision();
    await first.close();
    Object.assign(evaluated, { card: 0, label: 0 });
    const version = witness.version();
    const second = await starting(stateDir);

    await second.engine.poke();
    await settled();

    // The host wrote nothing and the log did not move: no commit, and no view evaluated again.
    expect(witness.version()).toBe(version);
    expect(second.commits).toStrictEqual([]);
    expect(second.engine.revision()).toBe(revision);
    expect(evaluated).toStrictEqual({ card: 0, label: 0 });

    await second.close();
    run(file, ["UPDATE labels SET name = 'Later' WHERE id = 'l1'"]);
    const third = await starting(stateDir);
    await third.engine.poke();

    await vi.waitFor(() => {
      expect(evaluated.label).toBe(1);
    });
    await settled();

    // The label's row, written while no authority ran: its view alone is evaluated again.
    expect(third.commits).toStrictEqual([[['labels', 'row', 'known']]]);
    expect(third.engine.revision()).toBe(revision + 1);
    expect(evaluated).toStrictEqual({ card: 0, label: 1 });
  });

  it('commits every table once of a schema a migration altered, its host writing nothing', async () => {
    const { file, stateDir } = application();
    const first = await starting(stateDir);
    await first.engine.poke();
    const revision = first.engine.revision();
    await first.close();
    // A column that is no key: the triggers are those `captureSql()` makes still, and the schema's
    // digest, which the store's epoch holds, is another.
    run(file, ['ALTER TABLE cards ADD COLUMN note TEXT']);
    const witness = witnessOf(file);
    const version = witness.version();
    const second = await starting(stateDir);

    await second.engine.poke();

    expect(witness.version()).toBe(version);
    expect(witness.entries()).toStrictEqual(['cards/', 'labels/']);
    expect(second.commits).toHaveLength(1);
    expect(second.commits[0]).toStrictEqual(
      expect.arrayContaining([
        ['cards', '', 'table'],
        ['labels', '', 'table'],
      ]),
    );
    expect(second.engine.revision()).toBe(revision + 1);
  });

  it.each(DIFFERENCES)('commits every table once where $name', async ({ alter }) => {
    const { file, stateDir } = application();
    const first = await starting(stateDir);
    await first.engine.poke();
    const revision = first.engine.revision();
    await first.close();
    run(file, alter);
    const second = await starting(stateDir);

    await second.engine.poke();

    expect(second.commits).toHaveLength(1);
    expect(second.commits[0]).toStrictEqual(
      expect.arrayContaining([
        ['cards', '', 'table'],
        ['labels', '', 'table'],
      ]),
    );
    expect(second.engine.revision()).toBe(revision + 1);
  });

  it("leaves another authority of the same D1 its store's epoch, and tells it of nothing", async () => {
    const { file, stateDir } = application();
    // Another authority of the file, of a follow and a store of its own, whose log the first one's
    // host makes. Its clock is the test's: a store reads the schema again ten seconds after.
    const base = Date.now();
    const since = performance.now();
    let ahead = 0;
    const clock = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => Math.round(base + performance.now() - since + ahead));
    const follow = followDrizzle(schema, { store: BESIDE });
    const binding = localD1(file);
    follow.client(binding);
    const besideFile = path.join(directory(), 'beside.sqlite');
    const beside = new Engine({
      buildId: BUILD,
      database: followedDb(follow),
      externalPollMs: IDLE_POLL_MS,
      filename: besideFile,
      programs: [],
    });
    const commits: (readonly (readonly string[])[])[] = [];
    beside.onCommit((event) => {
      commits.push(namedBy(event.rows));
    });
    onTestFinished(async () => {
      clock.mockRestore();
      await beside.close();
      binding.close();
    });
    const first = await starting(stateDir);
    await beside.poke();
    const place = placeIn(besideFile);
    await first.close();
    ahead += SCHEMA_KEPT_MS;
    const second = await starting(stateDir);

    await beside.poke();
    await second.close();

    // The one commit of its first read, of a store it kept no place of, and none of the start.
    expect(commits).toHaveLength(1);
    expect(place).toMatchObject({ epoch: expect.stringContaining(':'), seq: 2 });
    expect(placeIn(besideFile)).toStrictEqual(place);
  });
});

/** A schema of each shape of table the log's triggers are made of. */
const shapes = {
  flagged: sqliteTable('flagged', { done: integer({ mode: 'boolean' }), note: text() }),
  members: sqliteTable(
    'members',
    {
      email: text().notNull(),
      id: integer().primaryKey(),
      org: text().notNull(),
      seat: integer(),
    },
    (table) => {
      return [
        uniqueIndex('members_email').on(table.org, table.email),
        uniqueIndex('members_seat')
          .on(table.seat)
          .where(sql`${table.seat} > 0`),
      ];
    },
  ),
  plain: sqliteTable('plain', { note: text() }),
  'we"ird': sqliteTable(`od"d ta'ble`, { id: text().primaryKey() }),
};

describe('what `captureSql()` makes', () => {
  it('is what it was, statement for statement: a start that writes runs the same batch', () => {
    const capture = followDrizzle(shapes).captureSql();
    const digest = createHash('sha256').update(capture.join('\n')).digest('hex');

    expect({ digest, statements: capture.length }).toStrictEqual({
      digest: 'be6e80c2f05f7a8eae06373c228bff2ccc4004e5fb0d923ce893648a097a386a',
      statements: 47,
    });
  });
});
