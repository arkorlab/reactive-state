import { setTimeout as sleep } from 'node:timers/promises';

import { and, eq } from 'drizzle-orm';
import {
  boolean,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { RowChange } from '../src/authority/dependencies.ts';
import type { ExternalStore } from '../src/authority/external.ts';
import type { Json, ProgramUpdater, RenderScope, Value } from '../src/program.ts';
import { forbidden } from '../src/server/index.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import {
  COMPONENT,
  engineOf,
  type Following,
  openedWith,
  type ProgramOptions,
  type Rendering,
} from './support/drizzle.ts';
import { ownStore } from './support/follow-store.ts';
import { clientOf } from './support/frames.ts';

/**
 * A setter of a state bound to a row writes the row, through the application's connection, once the
 * binding's path says the session may: the server part runs for each write, whatever the memo holds
 * and whatever the log has told, and the receipt commits at a revision whose frame shows the value.
 */

const members = pgTable(
  'members',
  { projectId: text('project_id').notNull(), userId: text('user_id').notNull() },
  (columns) => [primaryKey({ columns: [columns.projectId, columns.userId] })],
);
const tasks = pgTable('tasks', {
  id: text().primaryKey(),
  projectId: text('project_id').notNull(),
  title: text().notNull(),
  slug: text().notNull().unique(),
  done: boolean().notNull(),
  estimate: integer().notNull(),
  kind: text({ enum: ['bug', 'chore'] }).notNull(),
  owner: uuid().notNull(),
});
const schema = { members, tasks };
/** What makes `PAST_AN_INDEX`: CJK ideographs, one a stride apart. */
const STEPS = { first: 0x4e_00, span: 20_000, stride: 7919 } as const;
const OWNER = '11111111-1111-4111-8111-111111111111';
const NEXT_OWNER = '22222222-2222-4222-8222-222222222222';
const statuses = pgEnum('status', ['open', 'closed']);
/** A column of each type a compare-and-set compares otherwise. */
const issues = pgTable('issues', {
  id: text().primaryKey(),
  code: varchar({ length: 8 }).notNull(),
  label: text().notNull(),
  owner: uuid().notNull(),
  rank: smallint().notNull(),
  status: statuses().notNull(),
});
const MARK = 'u_mark';
/** A key of a type a condition's text may not hold. */
const keyedNotes = pgTable('notes', { id: uuid().primaryKey(), body: text().notNull() });
/** The table of `issues`, of a column the schema calls text and the database holds as an enum. */
const looseIssues = pgTable('issues', { id: text().primaryKey(), status: text().notNull() });
/**
 * A table of columns the schema calls otherwise than the database holds them: a number of a scale,
 * and text padded to a length.
 */
const amounts = pgTable('amounts', {
  id: text().primaryKey(),
  amount: integer().notNull(),
  code: text().notNull(),
});
const moods = pgEnum('mood', ['a', 'A']);
/**
 * A table of an enum whose cast to text is the application's own, which writes a label otherwise
 * than the type's output does; of a column the schema calls not null and the database lets hold
 * NULL; and of a boolean.
 */
const feelings = pgTable('feelings', {
  id: text().primaryKey(),
  mood: moods().notNull(),
  note: text().notNull(),
  flag: boolean().notNull(),
});
/**
 * A trigger of the application's that notes each update of a title it is asked, and keeps the row
 * from it.
 */
const KEPT_TITLE = `
  CREATE TABLE tried (title text NOT NULL);
  CREATE FUNCTION kept_title() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO tried VALUES (NEW.title);
      RETURN NULL;
    END
  $$;
  CREATE TRIGGER tasks_kept_title BEFORE UPDATE OF title ON tasks
    FOR EACH ROW EXECUTE FUNCTION kept_title();
`;
/** Text of three bytes a character, in no run a page of an index could compress. */
const PAST_AN_INDEX = Array.from({ length: 2000 }, (_, at) =>
  String.fromCodePoint(STEPS.first + ((at * STEPS.stride) % STEPS.span)),
).join('');
const SET = {
  done: 'u_done',
  estimate: 'u_estimate',
  kind: 'u_kind',
  owner: 'u_owner',
  slug: 'u_slug',
  title: 'u_title',
} as const;
const ADD_ESTIMATE = 'u_add';
const TOGGLE_DONE = 'u_toggle';
const TIMEOUT_MS = 200;
/** What `ROW_ATTEMPTS` lets an `apply` try, as `row-writes.ts` counts them. */
const ATTEMPTS = 3;
const TOO_MUCH = 2_147_483_648;
/** Each test makes a PGlite of its own, as long as a second and more under load. */
const TEST_TIMEOUT_MS = 20_000;

const updaters: Readonly<Record<string, ProgramUpdater>> = {
  ...Object.fromEntries(
    Object.entries(SET).map(([key, updaterId]) => [updaterId, { keys: [key], kind: 'set' }]),
  ),
  [ADD_ESTIMATE]: {
    apply: (current: number, { step }: { readonly step: number }): number => current + step,
    keys: ['estimate'],
    kind: 'apply',
  },
  [TOGGLE_DONE]: {
    apply: (current: boolean): boolean => !current,
    keys: ['done'],
    kind: 'apply',
  },
};

/** A PGlite of the application's tables, with alice a member of the project of the row. */
async function opened() {
  return openedWith(
    schema,
    `
    CREATE TABLE members (project_id text NOT NULL, user_id text NOT NULL, PRIMARY KEY (project_id, user_id));
    CREATE TABLE tasks (
      id text PRIMARY KEY,
      project_id text NOT NULL,
      title text NOT NULL CHECK (title <> 'refused'),
      slug text NOT NULL UNIQUE,
      done boolean NOT NULL,
      estimate integer NOT NULL,
      kind text NOT NULL,
      owner uuid NOT NULL
    );
    CREATE FUNCTION refused_title() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.title = 'raised' THEN RAISE EXCEPTION 'No such title'; END IF;
        RETURN NEW;
      END
    $$;
    CREATE TRIGGER tasks_refused_title BEFORE UPDATE ON tasks
      FOR EACH ROW EXECUTE FUNCTION refused_title();
    INSERT INTO members VALUES ('p1', 'alice');
    INSERT INTO tasks VALUES ('t1', 'p1', 'Write docs', 'first', false, 3, 'bug', '${OWNER}');
  `,
  );
}

type Opened = Awaited<ReturnType<typeof opened>>;

/** The row of `id` as a component binds it, of the project `p1`, for alice alone. */
async function editing(
  setup: Pick<Following, 'store'> & Pick<Opened, 'follow' | 'orm' | 'pg'>,
  options: ProgramOptions & { readonly row?: () => string } = {},
) {
  const { orm } = setup;
  const db = followedDb(setup.follow);
  const evaluate = vi.fn(async (_props: Readonly<Record<string, Json>>, $: RenderScope) => {
    const access = await orm
      .select({ userId: members.userId })
      .from(members)
      .where(and(eq(members.projectId, 'p1'), eq(members.userId, 'alice')));
    if (access.length === 0) forbidden();
    const id = options.row?.() ?? 't1';
    const row = db.tasks.where(and(eq(tasks.id, id), eq(tasks.projectId, 'p1')));
    return $.client({
      props: {},
      slots: {},
      states: {
        done: row.done,
        estimate: row.estimate,
        kind: row.kind,
        owner: row.owner,
        slug: row.slug,
        title: row.title,
      },
    });
  });
  const rendering = await engineOf(
    setup,
    evaluate,
    {},
    { updaters, writable: Object.keys(SET), ...options },
  );
  const { engine, rendered, session } = rendering;
  const part = async () => clientOf((await rendered()).tree, COMPONENT).part;
  /** The binding and the key of the frame's field of the state `key`, as a render issues them. */
  const stateOf = async (key: keyof typeof SET) => {
    const state = (await part()).states[key];
    if (state === undefined || !('field' in state) || state.binding === undefined) {
      throw new Error(`${key} is no state a setter writes.`);
    }
    return { binding: state.binding, field: state.field };
  };
  return {
    ...rendering,
    evaluate,
    part,
    stateOf,
    /** What a page's setter of the state `key` sends, as the render it holds binds it. */
    write: async (
      key: keyof typeof SET,
      value: unknown,
      operationId: string = crypto.randomUUID(),
    ) => {
      const { binding } = await stateOf(key);
      return engine.update(session, { binding, operationId, updaterId: SET[key], value });
    },
    /** What a page's `setDone((done) => !done)` sends. */
    toggle: async () => {
      const { binding } = await stateOf('done');
      const operationId = crypto.randomUUID();
      return engine.update(session, { binding, operationId, updaterId: TOGGLE_DONE });
    },
    /** What a page's `setEstimate((current) => current + step)` sends. */
    add: async (step: number, operationId: string = crypto.randomUUID()) => {
      const { binding } = await stateOf('estimate');
      return engine.update(session, {
        binding,
        captures: { step },
        operationId,
        updaterId: ADD_ESTIMATE,
      });
    },
  };
}

/** What the row `id` holds, read by the test alone. */
async function rowOf({ pg }: Pick<Opened, 'pg'>, id = 't1') {
  const { rows } = await pg.query<Record<string, unknown>>('SELECT * FROM tasks WHERE id = $1', [
    id,
  ]);
  return rows[0];
}

/** Runs `before` first, once a `times` of the row's own writes, as another writer gets in first. */
function racing({ pg }: Pick<Opened, 'pg'>, times: number, before: () => Promise<unknown>) {
  const query = pg.query.bind(pg);
  let left = times;
  return vi.spyOn(pg, 'query').mockImplementation(async (statement, ...rest) => {
    if (statement.startsWith('UPDATE "public".') && left > 0) {
      left -= 1;
      await before();
    }
    return query(statement, ...rest);
  });
}

/** The store of `setup`'s log, of the follow's own, which answers no read once `hold` is called. */
function heldLog(setup: Opened) {
  const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
  let held = false;
  onTestFinished(() => {
    release(undefined);
  });
  const store = (): ExternalStore => {
    const own = ownStore(setup.follow);
    return {
      ...own,
      changes: async (...args) => {
        if (held) await released;
        return own.changes(...args);
      },
    };
  };
  return {
    hold: () => {
      held = true;
    },
    store,
  };
}

/** A PGlite of one issue, its `label` of the collation `collation`, where one is given. */
async function issueOpened(collation = '') {
  return openedWith(
    { issues },
    `
    CREATE COLLATION folded (provider = icu, locale = '@colStrength=secondary', deterministic = false);
    CREATE TYPE status AS ENUM ('open', 'closed');
    CREATE TABLE issues (
      id text PRIMARY KEY,
      code varchar(8) NOT NULL,
      label text ${collation} NOT NULL,
      owner uuid NOT NULL,
      rank smallint NOT NULL,
      status status NOT NULL
    );
    INSERT INTO issues VALUES ('i1', 'a', 'A', '${OWNER}', 1, 'open');
  `,
  );
}

/** Applies `apply` to the column `key` of the issue, as a page's updater of it sends. */
async function applied(
  setup: Awaited<ReturnType<typeof issueOpened>>,
  key: 'code' | 'label' | 'owner' | 'rank' | 'status',
  apply: (current: never) => Value,
) {
  const db = followedDb(setup.follow);
  const { engine, rendered, session } = await engineOf(
    setup,
    (_props, $) => {
      const row = db.issues.where(eq(issues.id, 'i1'));
      return $.client({ props: {}, slots: {}, states: { [key]: row[key] } });
    },
    {},
    { updaters: { [MARK]: { apply, keys: [key], kind: 'apply' } }, writable: [key] },
  );
  const state = clientOf((await rendered()).tree, COMPONENT).part.states[key];
  const binding = state !== undefined && 'binding' in state ? state.binding : undefined;
  return async () => {
    const operationId = crypto.randomUUID();
    return engine.update(session, { binding, operationId, updaterId: MARK });
  };
}

/** Sets the column `key` of the row `i1` or `a1` of `setup`, as a page's setter of it sends. */
async function setting<K extends string>(
  setup: Following & Pick<Opened, 'pg'>,
  key: K,
  referenced: () => Readonly<Record<K, unknown>>,
) {
  const { engine, rendered, session } = await engineOf(
    setup,
    (_props, $) =>
      $.client({ props: {}, slots: {}, states: { [key]: referenced()[key] } as never }),
    {},
    { updaters: { [MARK]: { keys: [key], kind: 'set' } }, writable: [key] },
  );
  const state = clientOf((await rendered()).tree, COMPONENT).part.states[key];
  const binding = state !== undefined && 'binding' in state ? state.binding : undefined;
  return {
    engine,
    send: async (value: Value) => {
      const operationId = crypto.randomUUID();
      return engine.update(session, { binding, operationId, updaterId: MARK, value });
    },
  };
}

/** How many entries the change log holds. */
async function loggedIn({ pg }: Pick<Opened, 'pg'>): Promise<number> {
  const { rows } = await pg.query<{ n: number }>(
    'SELECT count(*)::int AS n FROM reactive_state.changes',
  );
  return rows[0]?.n ?? 0;
}

/** Applies `apply` to the column `key` of the row `referenced` names, as a page's updater sends. */
async function applying<K extends string>(
  setup: Following & Pick<Opened, 'pg'>,
  key: K,
  referenced: () => Readonly<Record<K, unknown>>,
  apply: (current: never) => Value,
) {
  const { engine, rendered, session } = await engineOf(
    setup,
    (_props, $) =>
      $.client({ props: {}, slots: {}, states: { [key]: referenced()[key] } as never }),
    {},
    { updaters: { [MARK]: { apply, keys: [key], kind: 'apply' } }, writable: [key] },
  );
  const state = clientOf((await rendered()).tree, COMPONENT).part.states[key];
  const binding = state !== undefined && 'binding' in state ? state.binding : undefined;
  return async () => {
    const operationId = crypto.randomUUID();
    return engine.update(session, { binding, operationId, updaterId: MARK });
  };
}

/** The statements of `sent` that are a write's own, of the row's table: from its first update on. */
function ownOf(sent: readonly string[]): readonly string[] {
  const from = sent.findIndex((statement) => statement.includes('UPDATE "public".'));
  return from === -1 ? [] : sent.slice(from).filter((each) => /"public"\."\w+"/u.test(each));
}

/** The word each statement of `sent` begins with. */
function wordsOf(sent: readonly string[]): readonly string[] {
  return sent.map((statement) => statement.trimStart().split(/\s/u, 1)[0] ?? '');
}

/**
 * What a write changed of the log and of the authority's commits, once the log is read, and the
 * statements of the row's it sent the database, by the words they begin with.
 */
async function effectsOf(
  setup: Pick<Opened, 'pg'>,
  engine: Rendering['engine'],
  write: () => Promise<unknown>,
) {
  let commits = 0;
  const logged = await loggedIn(setup);
  const stop = engine.onCommit(() => {
    commits += 1;
  });
  const query = vi.spyOn(setup.pg, 'query');
  await write();
  const sent = wordsOf(ownOf(query.mock.calls.map(([statement]) => statement)));
  query.mockRestore();
  await engine.poke();
  stop();
  return { commits, logged: (await loggedIn(setup)) - logged, sent };
}

/** A PGlite of one feeling, of the mood `A`, a note of NULL and a flag of false. */
async function feelingOpened() {
  return openedWith(
    { feelings },
    `
    CREATE TYPE mood AS ENUM ('a', 'A');
    CREATE FUNCTION mood_text(m mood) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT lower(format('%s', m)) $$;
    CREATE CAST (mood AS text) WITH FUNCTION mood_text(mood);
    CREATE TABLE feelings (id text PRIMARY KEY, mood mood NOT NULL, note text, flag boolean NOT NULL);
    INSERT INTO feelings VALUES ('f1', 'A', NULL, false);
  `,
  );
}

/** A PGlite of one amount: a number of a scale, and text padded to four characters. */
async function amountOpened() {
  return openedWith(
    { amounts },
    `
    CREATE TABLE amounts (id text PRIMARY KEY, amount numeric NOT NULL, code char(4) NOT NULL);
    INSERT INTO amounts VALUES ('a1', 1.0, 'ab');
  `,
  );
}

describe('a write to a state bound to a row', () => {
  it(
    'writes the row, and the next render shows it and the operation',
    async () => {
      const setup = await opened();
      const { rendered, stateOf, write } = await editing(setup);
      const { field } = await stateOf('title');

      const receipt = await write('title', 'Rewritten', 'op-title');
      const { frame } = await rendered();

      expect(receipt).toMatchObject({ deduplicated: false, operationId: 'op-title' });
      await expect(rowOf(setup)).resolves.toMatchObject({ title: 'Rewritten' });
      expect(frame.fields[field]).toBe('Rewritten');
      expect(frame.operations).toContain('op-title');
      expect(frame.revision).toBeGreaterThanOrEqual(receipt.committedRevision);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'writes a value of each type a state may hold',
    async () => {
      const setup = await opened();
      const { write } = await editing(setup);

      await write('done', true);
      await write('estimate', 8);
      await write('kind', 'chore');
      await write('owner', '22222222-2222-4222-8222-222222222222');

      await expect(rowOf(setup)).resolves.toMatchObject({
        done: true,
        estimate: 8,
        kind: 'chore',
        owner: '22222222-2222-4222-8222-222222222222',
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'runs the server part again for the write, and refuses what it refuses now, though no log told of it',
    async () => {
      const setup = await opened();
      const { evaluate, stateOf, engine, session } = await editing(setup);
      const { binding } = await stateOf('title');
      const before = evaluate.mock.calls.length;

      await setup.pg.query("DELETE FROM members WHERE user_id = 'alice'");

      await expect(
        engine.update(session, {
          binding,
          operationId: 'op-revoked',
          updaterId: SET.title,
          value: 'Not mine',
        }),
      ).rejects.toMatchObject({ status: 403 });
      expect(evaluate.mock.calls.length).toBeGreaterThan(before);
      await expect(rowOf(setup)).resolves.toMatchObject({ title: 'Write docs' });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'shows the value at the receipt’s revision, though the log never answers',
    async () => {
      const setup = await opened();
      const log = heldLog(setup);
      const { rendered, stateOf, write } = await editing({ ...setup, store: log.store });
      const { field } = await stateOf('title');
      log.hold();

      const receipt = await write('title', 'Rewritten');
      const { frame } = await rendered();

      expect(frame.revision).toBeGreaterThanOrEqual(receipt.committedRevision);
      expect(frame.fields[field]).toBe('Rewritten');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'reads the log before it answers, for what read the row by other keys',
    async () => {
      const setup = await opened();
      const { engine, write } = await editing(setup);
      const rows: RowChange[] = [];
      engine.onCommit((event) => {
        rows.push(...event.rows);
      });

      await write('title', 'Rewritten');

      // The receipt's row holds what the condition names; the log's, each key of the table.
      expect(rows.some((row) => row.after !== null && 'k_slug' in row.after)).toBe(true);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'computes an `apply` from what the row holds, in the database, not in the rendering',
    async () => {
      const setup = await opened();
      const { add, stateOf } = await editing(setup);
      await stateOf('estimate');
      await setup.pg.query("UPDATE tasks SET estimate = 10 WHERE id = 't1'");

      await add(2);

      await expect(rowOf(setup)).resolves.toMatchObject({ estimate: 12 });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'computes an `apply` of a boolean, held to what it read as an integer’s is',
    async () => {
      const setup = await opened();
      const { toggle } = await editing(setup);

      await toggle();

      await expect(rowOf(setup)).resolves.toMatchObject({ done: true });

      await toggle();

      await expect(rowOf(setup)).resolves.toMatchObject({ done: false });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'computes an `apply` again from what another writer left between its read and its write',
    async () => {
      const setup = await opened();
      const { add } = await editing(setup);
      const query = setup.pg.query.bind(setup.pg);
      racing(setup, 1, async () => query("UPDATE tasks SET estimate = 10 WHERE id = 't1'"));

      await add(2);

      await expect(rowOf(setup)).resolves.toMatchObject({ estimate: 12 });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'tells text apart in an `apply` that the column’s collation finds equal',
    async () => {
      const setup = await issueOpened('COLLATE folded');
      const send = await applied(setup, 'label', (current: string) => `${current}!`);
      const query = setup.pg.query.bind(setup.pg);
      racing(setup, 1, async () => query("UPDATE issues SET label = 'a' WHERE id = 'i1'"));

      await send();

      const { rows } = await query<{ label: string }>('SELECT label FROM issues');

      expect(rows).toStrictEqual([{ label: 'a!' }]);
    },
    TEST_TIMEOUT_MS,
  );

  it.each([
    ['varchar', 'code', (current: string) => `${current}b`, 'ab'],
    ['text', 'label', (current: string) => `${current}!`, 'A!'],
    ['a UUID', 'owner', () => NEXT_OWNER, NEXT_OWNER],
    ['smallint', 'rank', (current: number) => current + 1, 2],
    ['an enum', 'status', () => 'closed', 'closed'],
  ] as const)(
    'holds an `apply` of %s to what it read',
    async (_, key, apply, written) => {
      const setup = await issueOpened();
      const send = await applied(setup, key, apply);

      await send();

      const { rows } = await setup.pg.query<Record<string, unknown>>('SELECT * FROM issues');

      expect(rows[0]?.[key]).toBe(written);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'refuses an `apply` of a row that goes on changing under it, of this operation alone',
    async () => {
      const setup = await opened();
      const { add } = await editing(setup);
      const query = setup.pg.query.bind(setup.pg);
      const raced = racing(setup, ATTEMPTS, async () =>
        query("UPDATE tasks SET estimate = estimate + 100 WHERE id = 't1'"),
      );

      await expect(add(2)).rejects.toMatchObject({ code: 'ROW_CHANGED', status: 409 });

      raced.mockRestore();

      await expect(rowOf(setup)).resolves.toMatchObject({ estimate: 303 });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'answers a resend with its first receipt, writing once',
    async () => {
      const setup = await opened();
      const { add, write } = await editing(setup);

      const first = await add(5, 'op-add');
      const again = await add(5, 'op-add');

      expect(again).toStrictEqual({ ...first, deduplicated: true });
      await expect(rowOf(setup)).resolves.toMatchObject({ estimate: 8 });
      await expect(add(1, 'op-add')).rejects.toMatchObject({
        code: 'OPERATION_REUSED',
        status: 409,
      });
      await expect(write('title', 'Other', 'op-add')).rejects.toMatchObject({
        code: 'OPERATION_REUSED',
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'commits an `apply` that changes nothing without writing the row',
    async () => {
      const setup = await opened();
      const { add, rendered } = await editing(setup);
      const query = vi.spyOn(setup.pg, 'query');

      const receipt = await add(0, 'op-same');
      const { frame } = await rendered();

      expect(query.mock.calls.filter(([sent]) => sent.startsWith('UPDATE'))).toHaveLength(0);
      expect(receipt).toMatchObject({ deduplicated: false });
      expect(frame.operations).toContain('op-same');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'renders again what read the row of an `apply` that changes nothing, though the log never answers',
    async () => {
      const setup = await opened();
      const log = heldLog(setup);
      const { add, rendered, stateOf } = await editing({ ...setup, store: log.store });
      const { field } = await stateOf('estimate');
      log.hold();
      await setup.pg.query("UPDATE tasks SET estimate = 7 WHERE id = 't1'");

      const receipt = await add(0);
      const { frame } = await rendered();

      expect(frame.revision).toBeGreaterThanOrEqual(receipt.committedRevision);
      expect(frame.fields[field]).toBe(7);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'refuses a write to a row no longer of the condition, as to a row deleted, and writes neither',
    async () => {
      const setup = await opened();
      const { add, write } = await editing(setup);
      await setup.pg.query("UPDATE tasks SET project_id = 'p2' WHERE id = 't1'");

      await expect(write('title', 'Moved')).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
      await expect(add(1)).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
      await expect(rowOf(setup)).resolves.toMatchObject({ estimate: 3, title: 'Write docs' });

      await setup.pg.query("DELETE FROM tasks WHERE id = 't1'");

      await expect(write('title', 'Gone')).rejects.toMatchObject({ status: 404 });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'refuses a write under a binding of a row the component binds no more',
    async () => {
      const setup = await opened();
      await setup.pg.query(
        `INSERT INTO tasks VALUES ('t2', 'p1', 'Other', 'second', false, 1, 'bug', '${OWNER}')`,
      );
      let row = 't1';
      const { engine, session, stateOf } = await editing(setup, { row: () => row });
      const { binding } = await stateOf('title');
      row = 't2';

      await expect(
        engine.update(session, {
          binding,
          operationId: 'op-moved',
          updaterId: SET.title,
          value: 'Moved',
        }),
      ).rejects.toMatchObject({ code: 'TARGET_CHANGED', status: 409 });
      await expect(rowOf(setup)).resolves.toMatchObject({ title: 'Write docs' });
      await expect(rowOf(setup, 't2')).resolves.toMatchObject({ title: 'Other' });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'refuses a value a unique key holds elsewhere, of this operation alone',
    async () => {
      const setup = await opened();
      await setup.pg.query(
        `INSERT INTO tasks VALUES ('t2', 'p1', 'Other', 'second', false, 1, 'bug', '${OWNER}')`,
      );
      const { write } = await editing(setup);

      await expect(write('slug', 'second')).rejects.toMatchObject({
        code: 'UNIQUE_VIOLATION',
        status: 409,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it.each([
    ['a value the database’s check refuses', 'title', 'refused'],
    ['a value a trigger of the database raises of', 'title', 'raised'],
    ['a value past what a unique index holds', 'slug', PAST_AN_INDEX],
    ['a label the schema does not list', 'kind', 'feature'],
    ['a value of another type', 'title', 3],
    ['a number for a boolean', 'done', 1],
    ['a number past the column', 'estimate', TOO_MUCH],
    ['a fraction', 'estimate', 1.5],
    ['text no UUID is', 'owner', 'not-a-uuid'],
    ['text PostgreSQL cannot hold', 'title', 'a\0b'],
  ] as const)(
    'refuses %s',
    async (_, key, value) => {
      const setup = await opened();
      const { write } = await editing(setup);
      const before = await rowOf(setup);

      await expect(write(key, value)).rejects.toMatchObject({
        code: 'INVALID_VALUE',
        status: 422,
      });
      await expect(rowOf(setup)).resolves.toStrictEqual(before);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'writes nothing of an `apply` whose read answers after the call’s time',
    async () => {
      const setup = await opened();
      const { add } = await editing(setup, { timeoutMs: TIMEOUT_MS });
      const query = setup.pg.query.bind(setup.pg);
      const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
      const spied = vi.spyOn(setup.pg, 'query').mockImplementation(async (statement, ...rest) => {
        if (statement.startsWith('SELECT "estimate"')) await released;
        return query(statement, ...rest);
      });

      await expect(add(1)).rejects.toThrow('did not settle within');

      release(undefined);
      await query('SELECT 1');
      await sleep(TIMEOUT_MS);

      expect(spied.mock.calls.filter(([sent]) => sent.startsWith('UPDATE'))).toHaveLength(0);
      await expect(rowOf(setup)).resolves.toMatchObject({ estimate: 3 });
    },
    TEST_TIMEOUT_MS,
  );

  it.each([
    ['the database’s policy refuses', 'title', 'barred'],
    ['the role has no right to', 'done', true],
  ] as const)(
    'refuses a write %s, as the session’s, of this binding',
    async (_, key, value) => {
      const setup = await opened();
      const { write, stateOf } = await editing(setup);
      await stateOf(key);
      await setup.pg.exec(`
        CREATE ROLE app;
        GRANT USAGE ON SCHEMA public, reactive_state TO app;
        GRANT SELECT ON ALL TABLES IN SCHEMA public, reactive_state TO app;
        GRANT UPDATE (title) ON tasks TO app;
        ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
        CREATE POLICY seen ON tasks FOR SELECT USING (true);
        CREATE POLICY kept ON tasks FOR UPDATE USING (true) WITH CHECK (title <> 'barred');
        SET ROLE app;
      `);

      await expect(write(key, value)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

      await setup.pg.exec('RESET ROLE');

      await expect(rowOf(setup)).resolves.toMatchObject({ done: false, title: 'Write docs' });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'finds no row of a condition no row could hold, of a `set` as of an `apply`',
    async () => {
      const setup = await openedWith(
        { notes: keyedNotes },
        'CREATE TABLE notes (id uuid PRIMARY KEY, body text NOT NULL);',
      );
      const db = followedDb(setup.follow);
      const { engine, rendered, session } = await engineOf(
        setup,
        (_props, $) => {
          const { body } = db.notes.where(eq(keyedNotes.id, 'not-a-uuid'));
          return $.client({ props: {}, slots: {}, states: { body } });
        },
        {},
        {
          updaters: {
            [MARK]: { apply: (current: string) => `${current}!`, keys: ['body'], kind: 'apply' },
            [SET.title]: { keys: ['body'], kind: 'set' },
          },
          writable: ['body'],
        },
      );
      const { body } = clientOf((await rendered()).tree, COMPONENT).part.states;
      const binding = body !== undefined && 'binding' in body ? body.binding : undefined;
      const sent = { binding, operationId: 'op-none' };

      await expect(
        engine.update(session, { ...sent, updaterId: SET.title, value: 'Written' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
      await expect(engine.update(session, { ...sent, updaterId: MARK })).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'holds an `apply` to what it read of a column the schema calls text and the database does not',
    async () => {
      const setup = await issueOpened();
      const follow = followDrizzle({ issues: looseIssues });
      follow.client(setup.pg);
      const db = followedDb(follow);
      const { engine, rendered, session } = await engineOf(
        { follow },
        (_props, $) => {
          const { status } = db.issues.where(eq(looseIssues.id, 'i1'));
          return $.client({ props: {}, slots: {}, states: { status } });
        },
        {},
        {
          updaters: { [MARK]: { apply: () => 'closed', keys: ['status'], kind: 'apply' } },
          writable: ['status'],
        },
      );
      const { status } = clientOf((await rendered()).tree, COMPONENT).part.states;

      await engine.update(session, {
        binding: status !== undefined && 'binding' in status ? status.binding : undefined,
        operationId: 'op-loose',
        updaterId: MARK,
      });

      const { rows } = await setup.pg.query<{ status: string }>('SELECT status FROM issues');

      expect(rows).toStrictEqual([{ status: 'closed' }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'ends a write that does not answer within the call’s time, and the queue goes on',
    async () => {
      const setup = await opened();
      const { rendered, write } = await editing(setup, { timeoutMs: TIMEOUT_MS });
      const query = setup.pg.query.bind(setup.pg);
      const hung = vi.spyOn(setup.pg, 'query').mockImplementation(async (statement, ...rest) => {
        return statement.includes('UPDATE "public"."tasks"')
          ? new Promise(() => {
              // A statement that waits on a lock no one lets go of.
            })
          : query(statement, ...rest);
      });

      await expect(write('title', 'Never')).rejects.toThrow('did not settle within');

      hung.mockRestore();

      await expect(rendered()).resolves.toMatchObject({ status: 'rendered' });
    },
    TEST_TIMEOUT_MS,
  );
});

describe('a `set` of a state bound to a row, of the value the row holds', () => {
  it.each([
    ['text', 'title', 'Write docs'],
    ['a boolean', 'done', false],
    ['an integer', 'estimate', 3],
    ['a label the schema lists', 'kind', 'bug'],
    ['a UUID', 'owner', OWNER],
  ] as const)(
    'commits once of %s, and logs nothing',
    async (_, key, value) => {
      const setup = await opened();
      const { engine, rendered, stateOf, write } = await editing(setup);
      const { field } = await stateOf(key);
      const before = await rowOf(setup);

      const effects = await effectsOf(setup, engine, async () => write(key, value, 'op-same'));
      const { frame } = await rendered();

      // One statement, which writes no row and says that the row holds the value.
      expect(effects).toStrictEqual({ commits: 1, logged: 0, sent: ['WITH'] });
      expect(frame.fields[field]).toBe(value);
      expect(frame.operations).toContain('op-same');
      await expect(rowOf(setup)).resolves.toStrictEqual(before);
    },
    TEST_TIMEOUT_MS,
  );

  it.each([
    ['varchar', 'code', 'a'],
    ['text of a collation', 'label', 'A'],
    ['smallint', 'rank', 1],
    ['an enum', 'status', 'open'],
  ] as const)(
    'commits once of %s, and logs nothing',
    async (_, key, value) => {
      const setup = await issueOpened('COLLATE folded');
      const db = followedDb(setup.follow);
      const { engine, send } = await setting(setup, key, () =>
        db.issues.where(eq(issues.id, 'i1')),
      );

      const effects = await effectsOf(setup, engine, async () => send(value));

      expect(effects).toStrictEqual({ commits: 1, logged: 0, sent: ['WITH'] });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'renders again what read the row, of what it holds now, though the log never answers',
    async () => {
      const setup = await opened();
      const log = heldLog(setup);
      const { rendered, stateOf, write } = await editing({ ...setup, store: log.store });
      const { field } = await stateOf('title');
      log.hold();
      // Another writer's, which the authority reads no log of.
      await setup.pg.query("UPDATE tasks SET title = 'Theirs' WHERE id = 't1'");

      const receipt = await write('title', 'Theirs');
      const { frame } = await rendered();

      expect(frame.revision).toBeGreaterThanOrEqual(receipt.committedRevision);
      expect(frame.fields[field]).toBe('Theirs');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'runs a trigger of the application’s of a write of another value, and none of an equal one',
    async () => {
      const setup = await opened();
      await setup.pg.exec(`
        CREATE TABLE audit (title text NOT NULL);
        CREATE FUNCTION audited() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            INSERT INTO audit VALUES (NEW.title);
            RETURN NEW;
          END
        $$;
        CREATE TRIGGER tasks_audited AFTER UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION audited();
      `);
      const { write } = await editing(setup);
      const audited = async () => (await setup.pg.query('SELECT title FROM audit')).rows;

      await write('title', 'Write docs');

      await expect(audited()).resolves.toStrictEqual([]);

      await write('title', 'Rewritten');
      await write('title', 'Rewritten');

      await expect(audited()).resolves.toStrictEqual([{ title: 'Rewritten' }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'is forbidden a role of no right to write the column, as a `set` of another value is',
    async () => {
      const setup = await opened();
      const { write, stateOf } = await editing(setup);
      await stateOf('done');
      await setup.pg.exec(`
        CREATE ROLE app;
        GRANT USAGE ON SCHEMA public, reactive_state TO app;
        GRANT SELECT ON ALL TABLES IN SCHEMA public, reactive_state TO app;
        GRANT UPDATE (title) ON tasks TO app;
        SET ROLE app;
      `);

      await expect(write('done', false)).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });

      await setup.pg.exec('RESET ROLE');
    },
    TEST_TIMEOUT_MS,
  );
});

describe('a `set` of a state bound to a row, of a value the database finds equal and holds otherwise', () => {
  it(
    'writes text a collation of the column finds equal',
    async () => {
      const setup = await issueOpened('COLLATE folded');
      const db = followedDb(setup.follow);
      const { engine, send } = await setting(setup, 'label', () =>
        db.issues.where(eq(issues.id, 'i1')),
      );

      const effects = await effectsOf(setup, engine, async () => send('a'));
      const { rows } = await setup.pg.query<{ label: string }>('SELECT label FROM issues');

      expect(effects.sent).toStrictEqual(['WITH']);
      expect(effects.logged).toBeGreaterThan(0);
      expect(rows).toStrictEqual([{ label: 'a' }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'writes a UUID spelled otherwise than the database writes it',
    async () => {
      const setup = await issueOpened();
      const db = followedDb(setup.follow);
      const { engine, send } = await setting(setup, 'owner', () =>
        db.issues.where(eq(issues.id, 'i1')),
      );

      // Of no hyphen, as PostgreSQL reads a UUID too.
      const effects = await effectsOf(setup, engine, async () => send(OWNER.replaceAll('-', '')));
      const { rows } = await setup.pg.query<{ owner: string }>('SELECT owner FROM issues');

      expect(effects.sent).toStrictEqual(['WITH']);
      expect(effects.logged).toBeGreaterThan(0);
      expect(rows).toStrictEqual([{ owner: OWNER }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'writes a number over one of another scale, and leaves it as it is from then on',
    async () => {
      const setup = await amountOpened();
      const db = followedDb(setup.follow);
      const { engine, send } = await setting(setup, 'amount', () =>
        db.amounts.where(eq(amounts.id, 'a1')),
      );
      const held = async () => {
        const { rows } = await setup.pg.query<{ amount: string }>(
          'SELECT amount::text FROM amounts',
        );
        return rows[0]?.amount;
      };

      await expect(held()).resolves.toBe('1.0');

      const first = await effectsOf(setup, engine, async () => send(1));

      expect(first.sent).toStrictEqual(['WITH']);
      expect(first.logged).toBeGreaterThan(0);
      await expect(held()).resolves.toBe('1');

      const again = await effectsOf(setup, engine, async () => send(1));

      expect(again).toStrictEqual({ commits: 1, logged: 0, sent: ['WITH'] });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'leaves text padded to a length as it is, of the text as the database writes it',
    async () => {
      const setup = await amountOpened();
      const db = followedDb(setup.follow);
      const { engine, send } = await setting(setup, 'code', () =>
        db.amounts.where(eq(amounts.id, 'a1')),
      );
      const held = async () => (await setup.pg.query('SELECT code FROM amounts')).rows;

      // The text the row would be padded to is not what the database writes of it: written.
      const unpadded = await effectsOf(setup, engine, async () => send('ab'));

      expect(unpadded.logged).toBeGreaterThan(0);
      await expect(held()).resolves.toStrictEqual([{ code: 'ab  ' }]);

      const padded = await effectsOf(setup, engine, async () => send('ab  '));

      expect(padded).toStrictEqual({ commits: 1, logged: 0, sent: ['WITH'] });
      await expect(held()).resolves.toStrictEqual([{ code: 'ab  ' }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'writes a label an application’s cast of the enum writes as the one the row holds',
    async () => {
      const setup = await feelingOpened();
      const db = followedDb(setup.follow);
      const { engine, send } = await setting(setup, 'mood', () =>
        db.feelings.where(eq(feelings.id, 'f1')),
      );
      const held = async () => (await setup.pg.query('SELECT mood FROM feelings')).rows;

      // The cast writes `A` as `a`: the type's output tells them apart.
      const first = await effectsOf(setup, engine, async () => send('a'));

      expect(first.logged).toBeGreaterThan(0);
      await expect(held()).resolves.toStrictEqual([{ mood: 'a' }]);

      const again = await effectsOf(setup, engine, async () => send('a'));

      expect(again).toStrictEqual({ commits: 1, logged: 0, sent: ['WITH'] });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'leaves a label as it is that an application’s cast of the enum writes otherwise',
    async () => {
      const setup = await feelingOpened();
      const db = followedDb(setup.follow);
      const { engine, send } = await setting(setup, 'mood', () =>
        db.feelings.where(eq(feelings.id, 'f1')),
      );

      const effects = await effectsOf(setup, engine, async () => send('A'));
      const { rows } = await setup.pg.query('SELECT mood FROM feelings');

      expect(effects).toStrictEqual({ commits: 1, logged: 0, sent: ['WITH'] });
      expect(rows).toStrictEqual([{ mood: 'A' }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'holds an `apply` to the label it read, which an application’s cast of the enum writes otherwise',
    async () => {
      const setup = await feelingOpened();
      const db = followedDb(setup.follow);
      const send = await applying(
        setup,
        'mood',
        () => db.feelings.where(eq(feelings.id, 'f1')),
        (current: string) => (current === 'A' ? 'a' : 'A'),
      );

      await send();

      const { rows } = await setup.pg.query('SELECT mood FROM feelings');

      expect(rows).toStrictEqual([{ mood: 'a' }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'writes empty text over NULL, in a column the schema calls not null',
    async () => {
      const setup = await feelingOpened();
      const db = followedDb(setup.follow);
      const { engine, send } = await setting(setup, 'note', () =>
        db.feelings.where(eq(feelings.id, 'f1')),
      );

      const effects = await effectsOf(setup, engine, async () => send(''));
      const { rows } = await setup.pg.query('SELECT note FROM feelings');

      expect(effects.logged).toBeGreaterThan(0);
      expect(rows).toStrictEqual([{ note: '' }]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'leaves a boolean as it is of the value it holds, and writes the other',
    async () => {
      const setup = await feelingOpened();
      const db = followedDb(setup.follow);
      const { engine, send } = await setting(setup, 'flag', () =>
        db.feelings.where(eq(feelings.id, 'f1')),
      );

      const same = await effectsOf(setup, engine, async () => send(false));
      const other = await effectsOf(setup, engine, async () => send(true));
      const { rows } = await setup.pg.query('SELECT flag FROM feelings');

      expect(same).toStrictEqual({ commits: 1, logged: 0, sent: ['WITH'] });
      expect(other.logged).toBeGreaterThan(0);
      expect(rows).toStrictEqual([{ flag: true }]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('a `set` of a state bound to a row, of a row the database keeps from an update', () => {
  it(
    'finds no row of one a trigger keeps from the update, as before, and runs the trigger once',
    async () => {
      const setup = await opened();
      await setup.pg.exec(KEPT_TITLE);
      const { engine, write } = await editing(setup);

      const effects = await effectsOf(setup, engine, async () => {
        await expect(write('title', 'Mine')).rejects.toMatchObject({
          code: 'NOT_FOUND',
          status: 404,
        });
      });
      const { rows } = await setup.pg.query('SELECT title FROM tried');

      // What the trigger does beside keeping the row is done once: nothing is written again.
      expect(rows).toStrictEqual([{ title: 'Mine' }]);
      // One statement, and one read that settles what kept the row from it.
      expect(effects).toStrictEqual({ commits: 0, logged: 0, sent: ['WITH', 'SELECT'] });
      await expect(rowOf(setup)).resolves.toMatchObject({ title: 'Write docs' });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'sends nothing that writes after a read that answers past the call’s time',
    async () => {
      const setup = await opened();
      await setup.pg.exec(KEPT_TITLE);
      const { stateOf, write } = await editing(setup, { timeoutMs: TIMEOUT_MS });
      await stateOf('title');
      const query = setup.pg.query.bind(setup.pg);
      const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
      let updated = false;
      let held = false;
      // The answer of the first read after the write's statement, held past the call's time.
      const spied = vi.spyOn(setup.pg, 'query').mockImplementation(async (statement, ...rest) => {
        const holds = updated && !held && statement.startsWith('SELECT ');
        if (holds) held = true;
        if (statement.includes('UPDATE "public".')) updated = true;
        const answer = await query(statement, ...rest);
        if (holds) await released;
        return answer;
      });

      await expect(write('title', 'Late')).rejects.toThrow('did not settle within');

      release(undefined);
      await query('SELECT 1');
      await sleep(TIMEOUT_MS);
      const sent = spied.mock.calls.map(([statement]) => statement);

      expect(held).toBe(true);
      // Whatever the read answered: no statement that writes follows the first.
      expect(sent.filter((statement) => statement.includes('UPDATE "public".'))).toHaveLength(1);
      await expect(query('SELECT title FROM tried')).resolves.toMatchObject({
        rows: [{ title: 'Late' }],
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'finds no row of one a policy keeps from an update and shows a read, but of the value it holds',
    async () => {
      const setup = await opened();
      const { write, stateOf } = await editing(setup);
      await stateOf('title');
      await setup.pg.exec(`
        CREATE ROLE app;
        GRANT USAGE ON SCHEMA public, reactive_state TO app;
        GRANT SELECT ON ALL TABLES IN SCHEMA public, reactive_state TO app;
        GRANT UPDATE ON tasks TO app;
        ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
        CREATE POLICY seen ON tasks FOR SELECT USING (true);
        CREATE POLICY kept ON tasks FOR UPDATE USING (id <> 't1');
        SET ROLE app;
      `);

      await expect(write('title', 'Mine')).rejects.toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
      });
      // Of the value it holds, no update of the row is asked for: it is left as it is.
      await expect(write('title', 'Write docs')).resolves.toMatchObject({ deduplicated: false });

      await setup.pg.exec('RESET ROLE');

      await expect(rowOf(setup)).resolves.toMatchObject({ title: 'Write docs' });
    },
    TEST_TIMEOUT_MS,
  );
});
