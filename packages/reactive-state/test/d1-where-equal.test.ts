import { setTimeout as sleep } from 'node:timers/promises';

import { eq } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { CommitEvent } from '../src/authority/index.ts';
import { Engine } from '../src/authority/node-engine.ts';
import { type ComponentProgram, PROTOCOL_VERSION, type ProgramUpdater } from '../src/program.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { localD1 } from '../src/sql/sqlite/local-d1.ts';
import { ownChanges } from '../src/sql/sqlite/own-changes.ts';
import { clientOf } from './support/frames.ts';

/**
 * A `set` of a state bound to a row of a table in D1, of a file in D1's shape, of the value the row
 * holds: the row is left as it is — no trigger of its table runs, the log's among them — and the
 * write commits the row once. A value SQLite finds equal and holds otherwise, of another type or
 * other bytes, is written. Each `set` is one batch, which D1 runs as one transaction: nothing of
 * it is sent after the batch, whatever the batch answers and whenever it answers.
 */

const notes = sqliteTable('notes', {
  id: text().primaryKey(),
  title: text().notNull(),
  slug: text().notNull().unique(),
  label: text().notNull(),
  done: integer({ mode: 'boolean' }).notNull(),
  estimate: integer().notNull(),
  // Declared of no type in the database: it keeps an integer and a real apart.
  loose: integer().notNull(),
  // Declared a real in the database: it holds a whole number as a real.
  ratio: integer().notNull(),
});
const schema = { notes };
const DDL = [
  `CREATE TABLE notes (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL CHECK (title <> 'refused'),
    slug TEXT NOT NULL UNIQUE,
    label TEXT COLLATE NOCASE NOT NULL,
    done INTEGER NOT NULL,
    estimate INTEGER NOT NULL,
    loose NOT NULL,
    ratio REAL NOT NULL
  )`,
  // The application's own: what it keeps of each update of a row, whatever the update changes.
  'CREATE TABLE audit (title TEXT NOT NULL)',
  // What a trigger of the application's that keeps a row from an update notes as it runs.
  'CREATE TABLE tried (title TEXT NOT NULL)',
  'CREATE TRIGGER notes_audited AFTER UPDATE ON notes BEGIN INSERT INTO audit VALUES (NEW.title); END',
  "INSERT INTO notes VALUES ('n1', 'Kept', 'first', 'A', 0, 3, 1, 1)",
  "INSERT INTO notes VALUES ('n2', 'Other', 'second', 'B', 1, 5, 2, 2)",
];
const KEYS = ['done', 'estimate', 'label', 'loose', 'ratio', 'slug', 'title'] as const;
const BUILD = 'b_d1_equal';
const COMPONENT = 'components/d1-equal';
const ROOT = { build: BUILD, component: COMPONENT, props: {} };
const ADD = 'u_add';
/** Long enough that only `poke()`, and a write's own read of the log, read it in a test. */
const IDLE_POLL_MS = 60_000;
/** The time of a call that a test's answer outlasts. */
const TIMEOUT_MS = 200;
/** A trigger of the application's that notes each update of a title it is asked, and keeps the row from it. */
const KEPT =
  'CREATE TRIGGER notes_kept BEFORE UPDATE OF title ON notes BEGIN INSERT INTO tried VALUES (NEW.title); SELECT RAISE(IGNORE); END';
const TAKEN = { code: 'UNIQUE_VIOLATION', status: 409 } as const;
const INVALID = { code: 'INVALID_VALUE', status: 422 } as const;

const updaters: Readonly<Record<string, ProgramUpdater>> = {
  ...Object.fromEntries(KEYS.map((key) => [`u_${key}`, { keys: [key], kind: 'set' }])),
  [ADD]: {
    apply: (current: number, { step }: { readonly step: number }): number => current + step,
    keys: ['estimate'],
    kind: 'apply',
  },
};

/** What a test holds an answer of the database's by, once the database has run what was sent. */
interface Held {
  answer?: ((call: string) => Promise<void>) | undefined;
}

/** The word a statement begins with. */
function wordOf(sql: string): string {
  return sql.trimStart().split(/\s/u, 1)[0]?.toLowerCase() ?? '';
}

/**
 * A database of memory alone, of the table, the application's trigger, `more` of its own and the
 * log, and an engine of a component that binds the row `n1`, through a binding that notes each
 * call a row's statements are sent by — one statement's (`raw`), or a batch's — by the words its
 * statements begin with, and holds its answer where the test says so.
 */
async function opened(more: readonly string[] = [], timeoutMs?: number) {
  type Key = (typeof KEYS)[number];
  const follow = followDrizzle(schema);
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  const statements = [...DDL, ...more, ...follow.captureSql()];
  await binding.batch(statements.map((statement) => binding.prepare(statement)));
  const held: Held = {};
  const sent: string[] = [];
  /**
   * Notes a call of the method `by` that sends the statements `texts`, where they are the row's,
   * runs it, and answers once the test lets its answer go: the log's own reads are noted not.
   */
  const noted = async <T>(by: string, texts: readonly string[], run: () => Promise<T>) => {
    if (texts.every((sql) => !sql.includes('"notes"'))) return run();
    const call = `${by}(${texts.map((sql) => wordOf(sql)).join(', ')})`;
    sent.push(call);
    const answer = await run();
    await held.answer?.(call);
    return answer;
  };
  /** The binding, each call of a row's statements noted as it is sent. */
  const told = {
    batch: async (asked: unknown[]) => {
      const texts = asked.map((each) => (each as { readonly sql: string }).sql);
      return noted('batch', texts, async () => binding.batch(asked));
    },
    prepare: (sql: string) => {
      const statement = binding.prepare(sql);
      return {
        ...statement,
        bind: (...values: readonly unknown[]) => {
          const bound = statement.bind(...values);
          return {
            ...bound,
            raw: async (...options: Parameters<typeof bound.raw>) =>
              noted('raw', [sql], async () => bound.raw(...options)),
          };
        },
      };
    },
  };
  follow.client(told);
  const db = followedDb(follow);
  const component: ComponentProgram = {
    buildId: BUILD,
    component: COMPONENT,
    evaluate: (_props, $) => {
      const row = db.notes.where(eq(notes.id, 'n1'));
      const states = Object.fromEntries(KEYS.map((key) => [key, row[key]]));
      return $.client({ props: {}, slots: {}, states: states as never });
    },
    protocolVersion: PROTOCOL_VERSION,
    updaters,
    writable: [...KEYS],
  };
  const engine = new Engine({
    buildId: BUILD,
    database: db,
    externalPollMs: IDLE_POLL_MS,
    programs: [component],
    ...(timeoutMs !== undefined && { timeoutMs }),
  });
  onTestFinished(async () => {
    await engine.close();
  });
  await engine.poke();
  const { sessionId: session } = await engine.login('alice');
  const commits: CommitEvent[] = [];
  engine.onCommit((event) => {
    commits.push(event);
  });
  const rendered = async () => engine.render(session, ROOT);
  const stateOf = async (key: Key) => {
    const state = clientOf((await rendered()).tree, COMPONENT).part.states[key];
    if (state === undefined || !('field' in state) || state.binding === undefined) {
      throw new Error(`${key} is no state a setter writes.`);
    }
    return { binding: state.binding, field: state.field };
  };
  const first = async <T>(sql: string): Promise<T> => (await binding.prepare(sql).first('v')) as T;
  return {
    /** What a page's `setEstimate((current) => current + step)` sends. */
    add: async (step: number) => {
      const { binding: bound } = await stateOf('estimate');
      const operationId = crypto.randomUUID();
      return engine.update(session, {
        binding: bound,
        captures: { step },
        operationId,
        updaterId: ADD,
      });
    },
    /** How many updates of a row the application's own trigger kept. */
    audited: async () => first<number>('SELECT count(*) AS v FROM audit'),
    binding,
    commits,
    engine,
    /** What the row holds of `column`, and of what type, read by the test alone. */
    held: async (column: Key) => {
      const typed = `typeof("${column}") || ':' || "${column}"`;
      return first<string>(`SELECT ${typed} AS v FROM notes WHERE id = 'n1'`);
    },
    holding: held,
    /** How many entries the change log holds. */
    logged: async () => first<number>('SELECT count(*) AS v FROM _rs_changes'),
    rendered,
    /** The calls the application's connection sent a row's statements by, since the test emptied it. */
    sent,
    /** How many updates a trigger that keeps the row from them was asked. */
    tried: async () => first<number>('SELECT count(*) AS v FROM tried'),
    stateOf,
    /** What a page's setter of the state `key` sends, as the render it holds binds it. */
    write: async (key: Key, value: unknown, operationId: string = crypto.randomUUID()) => {
      const { binding: bound } = await stateOf(key);
      return engine.update(session, { binding: bound, operationId, updaterId: `u_${key}`, value });
    },
  };
}

type Opened = Awaited<ReturnType<typeof opened>>;

/** The calls of `sent` that are a write's own: from the first that holds an update on. */
function ownOf(sent: readonly string[]): readonly string[] {
  const from = sent.findIndex((call) => call.includes('update'));
  return from === -1 ? [] : sent.slice(from);
}

/**
 * What a write changed of the log, the application's trigger and the authority's commits, and the
 * calls it sent the database of its own, past the reads of the render that came before it.
 */
async function effectsOf(setup: Opened, write: () => Promise<unknown>) {
  const [logged, audited, commits] = [
    await setup.logged(),
    await setup.audited(),
    setup.commits.length,
  ];
  setup.sent.length = 0;
  await write();
  const sent = ownOf(setup.sent);
  await setup.engine.poke();
  return {
    audited: (await setup.audited()) - audited,
    commits: setup.commits.length - commits,
    logged: (await setup.logged()) - logged,
    sent,
  };
}

describe('a `set` of a state bound to a row in D1, of the value the row holds', () => {
  it.each([
    ['text', 'title', 'Kept', 'text:Kept'],
    ['text of a collation', 'label', 'A', 'text:A'],
    ['a boolean', 'done', false, 'integer:0'],
    ['an integer', 'estimate', 3, 'integer:3'],
    ['a whole number a column of reals holds', 'ratio', 1, 'real:1.0'],
  ] as const)(
    'commits once of %s, logs nothing and runs no trigger',
    async (_, key, value, held) => {
      const setup = await opened();
      const { field } = await setup.stateOf(key);
      const before = (await setup.rendered()).frame.revision;

      const effects = await effectsOf(setup, async () => setup.write(key, value, 'op-same'));
      const { frame } = await setup.rendered();

      // One batch, whose update writes no row and whose read says why.
      expect(effects).toStrictEqual({
        audited: 0,
        commits: 1,
        logged: 0,
        sent: ['batch(update, select)'],
      });
      expect(frame.revision).toBe(before + 1);
      expect(frame.fields[field]).toBe(value);
      expect(frame.operations).toContain('op-same');
      await expect(setup.held(key)).resolves.toBe(held);
    },
  );

  it('answers a `set` sent again after it wrote with a receipt of its own, and writes nothing', async () => {
    const setup = await opened();
    // The first send's statement, whose answer and receipt were lost.
    await setup.binding.prepare("UPDATE notes SET title = 'Sent' WHERE id = 'n1'").run();
    await setup.engine.poke();

    const effects = await effectsOf(setup, async () => {
      await expect(setup.write('title', 'Sent', 'op-again')).resolves.toMatchObject({
        deduplicated: false,
        operationId: 'op-again',
      });
    });

    expect(effects).toMatchObject({ audited: 0, commits: 1, logged: 0 });
  });

  it('answers one sent again under its id with its first receipt, of no statement of a write', async () => {
    const setup = await opened();
    const first = await setup.write('title', 'Kept', 'op-twice');
    setup.sent.length = 0;

    const again = await setup.write('title', 'Kept', 'op-twice');

    expect(again).toStrictEqual({ ...first, deduplicated: true });
    // Of the render's reads alone.
    expect(setup.sent.filter((call) => call !== 'raw(select)')).toStrictEqual([]);
  });
});

describe('a `set` of a state bound to a row in D1, of another value', () => {
  it('writes by one batch, which the log and the trigger tell of', async () => {
    const setup = await opened();

    const effects = await effectsOf(setup, async () => setup.write('title', 'Rewritten'));

    // Its own commit, and the one of the log's entry.
    expect(effects).toStrictEqual({
      audited: 1,
      commits: 2,
      logged: 1,
      sent: ['batch(update, select)'],
    });
    await expect(setup.held('title')).resolves.toBe('text:Rewritten');
  });

  it.each([
    ['text the column’s collation finds equal', 'label', 'a', 'text:a'],
    ['a number a column of no type holds as an integer', 'loose', 1, 'real:1.0'],
  ] as const)('writes %s, of other bytes or another type', async (_, key, value, held) => {
    const setup = await opened();

    const effects = await effectsOf(setup, async () => setup.write(key, value));

    expect(effects).toMatchObject({ audited: 1, logged: 1, sent: ['batch(update, select)'] });
    await expect(setup.held(key)).resolves.toBe(held);
  });

  it('finds no row of a condition of none, by the one batch', async () => {
    const setup = await opened();
    await setup.stateOf('title');
    await setup.binding.prepare("DELETE FROM notes WHERE id = 'n1'").run();
    await setup.engine.poke();

    const effects = await effectsOf(setup, async () => {
      await expect(setup.write('title', 'Gone')).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
    });

    expect(effects).toStrictEqual({
      audited: 0,
      commits: 0,
      logged: 0,
      sent: ['batch(update, select)'],
    });
  });

  it.each([
    ['a value a unique key holds elsewhere', 'slug', 'second', TAKEN],
    ['a value the database’s check refuses', 'title', 'refused', INVALID],
    ['a value of another type', 'title', 3, INVALID],
    ['a fraction', 'estimate', 1.5, INVALID],
  ] as const)('refuses %s, as before', async (_, key, value, refusal) => {
    const setup = await opened();
    const before = await setup.held(key);

    await expect(setup.write(key, value)).rejects.toMatchObject(refusal);
    await expect(setup.held(key)).resolves.toBe(before);
  });

  it('computes an `apply` as before: one guarded statement of a change, none of no change', async () => {
    const setup = await opened();

    const changed = await effectsOf(setup, async () => setup.add(2));
    const same = await effectsOf(setup, async () => setup.add(0));

    // Its read and its guarded statement, one at a time as before: no batch.
    expect(changed).toMatchObject({ audited: 1, commits: 2, logged: 1, sent: ['raw(update)'] });
    expect(same).toMatchObject({ audited: 0, commits: 1, logged: 0, sent: [] });
    await expect(setup.held('estimate')).resolves.toBe('integer:5');
  });
});

describe('a `set` of a state bound to a row in D1, of a row a trigger keeps from an update', () => {
  it('finds no row, as before, and runs the trigger once', async () => {
    const setup = await opened([KEPT]);

    const effects = await effectsOf(setup, async () => {
      await expect(setup.write('title', 'Mine')).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
    });

    // What the trigger does beside keeping the row is done once: nothing is sent again.
    await expect(setup.tried()).resolves.toBe(1);
    expect(effects).toStrictEqual({
      audited: 0,
      commits: 0,
      logged: 0,
      sent: ['batch(update, select)'],
    });
    await expect(setup.held('title')).resolves.toBe('text:Kept');
  });

  it('leaves such a row as it is, of the value it holds, which no update of it is asked for', async () => {
    const setup = await opened([KEPT]);

    await expect(setup.write('title', 'Kept')).resolves.toMatchObject({ deduplicated: false });
    await expect(setup.tried()).resolves.toBe(0);
  });

  it('sends nothing more of a batch that answers after the call’s time', async () => {
    const setup = await opened([KEPT], TIMEOUT_MS);
    await setup.stateOf('title');
    const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
    let kept = 0;
    // The answer of the write's first call, held past the call's time.
    setup.holding.answer = async (call) => {
      if (!call.includes('update')) return;
      kept += 1;
      if (kept === 1) await released;
    };
    setup.sent.length = 0;

    await expect(setup.write('title', 'Late')).rejects.toThrow('did not settle within');

    release(undefined);
    await sleep(TIMEOUT_MS);

    // Whatever it would have answered: no statement that writes follows the first call.
    expect(ownOf(setup.sent)).toStrictEqual(['batch(update, select)']);
    await expect(setup.tried()).resolves.toBe(1);
  });
});

describe('a `set` of a row in D1, through a binding that counts a statement’s own changes', () => {
  it.each([
    ['of a log, whose head the binding reads beside each write', true],
    ['of no log, which the binding sends the batch to as it is', false],
  ])('answers its one batch as the binding itself does, %s', async (_, logged) => {
    const follow = followDrizzle(schema);
    const binding = localD1(':memory:');
    onTestFinished(() => {
      binding.close();
    });
    const statements = [...DDL, KEPT, ...(logged ? follow.captureSql() : [])];
    await binding.batch(statements.map((statement) => binding.prepare(statement)));
    follow.client(ownChanges(binding));
    const db = followedDb(follow);
    const { row } = db.notes.where(eq(notes.id, 'n1')).title;
    const { row: none } = db.notes.where(eq(notes.id, 'none')).title;
    const count = async (table: string) =>
      binding.prepare(`SELECT count(*) AS v FROM ${table}`).first('v');

    // The value it holds; another; one a unique key holds; a row a trigger keeps; no row.
    await expect(row?.write('estimate', 3)).resolves.toBe('written');
    await expect(row?.write('estimate', 4)).resolves.toBe('written');
    // Of the one that wrote alone.
    await expect(count('audit')).resolves.toBe(1);
    await expect(row?.write('slug', 'second')).resolves.toBe('taken');
    await expect(row?.write('title', 'Mine')).resolves.toBe('absent');
    await expect(count('tried')).resolves.toBe(1);
    await expect(none?.write('estimate', 4)).resolves.toBe('absent');
    await expect(
      binding.prepare("SELECT title || ':' || estimate AS v FROM notes WHERE id = 'n1'").first('v'),
    ).resolves.toBe('Kept:4');
  });
});
