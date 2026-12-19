import { raw, sql as fragment } from '@electric-sql/pglite/template';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';

import type { OperationCall } from '../src/program.ts';
import { evaluate } from '../src/server/context.ts';
import { templateText } from '../src/sql/client-writes.ts';
import { engineOf, openedFromTemplate } from './support/drizzle.ts';

/**
 * What a server operation is told of the statements a PGlite runs through its `sql` template
 * (`` tx.sql`…` ``), whose text is the strings of the template with a place for each value: a
 * `COMMIT` or a `ROLLBACK` sent so ends the transaction as one of `query` and `exec` does, and a read
 * sent so is a read.
 */

const tasks = pgTable('tasks', { id: text().primaryKey(), title: text().notNull() });
const schema = { tasks };
const DDL = `
  CREATE TABLE tasks (id text PRIMARY KEY, title text NOT NULL);
  INSERT INTO tasks VALUES ('t1', 'Write docs');
`;
const BUILD = 'b_drizzle';
const MODULE = 'actions/templates';
/** Each test makes a PGlite of its own, as long as a second and more under load. */
const TEST_TIMEOUT_MS = 20_000;
/** How long an operation may run where none is meant to be cut short, and what a poll waits for. */
const PATIENT_MS = 10_000;

/** What `promise` was rejected with; a test fails when it was not. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('It was not rejected.');
}

/** The call of `name` of the test's module. */
function callOf(name: string): OperationCall {
  return { args: [], build: BUILD, module: MODULE, name, operationId: crypto.randomUUID() };
}

/** The strings of a template of `statement`, which a tag is called with, of no value. */
function template(statement: string): TemplateStringsArray {
  return Object.assign([statement], { raw: [statement] });
}

/** The strings of a template of `parts`, which a tag is called with: the values stand between them. */
function template2(...parts: string[]): TemplateStringsArray {
  return Object.assign([...parts], { raw: [...parts] });
}

/** The ids of the tasks the database holds, in order. */
async function heldIds(pg: {
  readonly query: (sql: string) => Promise<{ readonly rows: readonly unknown[] }>;
}): Promise<readonly unknown[]> {
  const { rows } = await pg.query('SELECT id FROM tasks ORDER BY id');
  return rows.map((row) => (row as { readonly id: unknown }).id);
}

describe('the text of a call of `sql`', () => {
  it('is its strings with `$n` where each value stands', () => {
    const strings = Object.assign(['INSERT INTO t VALUES (', ', ', ')'], { raw: [] });

    expect(templateText([strings, 'a', 'b'])).toBe('INSERT INTO t VALUES ($1, $2)');
  });

  it.each([['a text'], [undefined], [['a', 1]], [{}]])('is none of `%j`', (first) => {
    expect(templateText([first])).toBeUndefined();
  });

  it('has a nested fragment expanded into it, its values numbered in the order they go', () => {
    const inner = fragment(template2('INSERT INTO t VALUES (', ', ', ') RETURNING id'), 'a', 'b');
    const strings = template2('WITH x AS (', ') SELECT id, ', ' FROM x');

    expect(templateText([strings, inner, 'c'])).toBe(
      'WITH x AS (INSERT INTO t VALUES ($1, $2) RETURNING id) SELECT id, $3 FROM x',
    );
  });

  it('has a `raw` part spliced as it is, and a fragment of an unknown shape make it none', () => {
    const strings = template2('', ' INTO t VALUES (', ')');

    expect(templateText([strings, raw`INSERT`, 'a'])).toBe('INSERT INTO t VALUES ($1)');
    expect(
      templateText([strings, { _templateType: 'container', strings: 'no', values: [] }, 'a']),
    ).toBeUndefined();
  });
});

describe('an operation whose PGlite transaction ran a `COMMIT` or a `ROLLBACK` through the `sql` template', () => {
  it.each([['COMMIT'], ['END'], ['commit;'], ['/* said */ COMMIT']])(
    'answers a failure, not a refusal, where `%s` committed what it wrote and the callback threw',
    async (ending) => {
      const setup = await openedFromTemplate(schema, DDL);
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            ended: async (): Promise<void> => {
              await setup.orm.$client.transaction(async (tx) => {
                await tx.sql(template("INSERT INTO tasks VALUES ('t2', 'Kept')"));
                await tx.sql(template(ending));
                throw new Error('after the commit');
              });
            },
          },
        },
        {},
      );
      const call = callOf('ended');

      const first = await rejection(engine.operate(session, call));
      const again = await rejection(engine.operate(session, call));

      expect(first).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
      expect(again).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
      await expect(heldIds(setup.pg)).resolves.toStrictEqual(['t1', 't2']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'answers the refusal of what it wrote before a `ROLLBACK` of its own, where nothing follows',
    async () => {
      const setup = await openedFromTemplate(schema, DDL);
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            rolled: async (): Promise<void> => {
              await setup.orm.$client.transaction(async (tx) => {
                await tx.sql(template("INSERT INTO tasks VALUES ('t2', 'Undone')"));
                await tx.sql(template('ROLLBACK'));
                throw new Error('after the rollback');
              });
            },
          },
        },
        {},
      );

      const answer = await rejection(engine.operate(session, callOf('rolled')));

      expect(answer).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
      await expect(heldIds(setup.pg)).resolves.toStrictEqual(['t1']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'answers a failure of a write after a `ROLLBACK` of its own, which no transaction holds',
    async () => {
      const setup = await openedFromTemplate(schema, DDL);
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            rolled: async (): Promise<void> => {
              await setup.orm.$client.transaction(async (tx) => {
                await tx.sql(template("INSERT INTO tasks VALUES ('t2', 'Undone')"));
                await tx.sql(template('ROLLBACK'));
                await tx.sql(template("INSERT INTO tasks VALUES ('t3', 'Kept')"));
                throw new Error('after the write');
              });
            },
          },
        },
        {},
      );

      const answer = await rejection(engine.operate(session, callOf('rolled')));

      expect(answer).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
      await expect(heldIds(setup.pg)).resolves.toStrictEqual(['t1', 't3']);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('an operation whose `sql` template holds a nested fragment of PGlite’s own helpers', () => {
  it(
    'answers a failure of a write the fragment makes in a statement that reads, where the callback throws',
    async () => {
      const setup = await openedFromTemplate(schema, DDL);
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            nested: async (): Promise<void> => {
              const insert = fragment`INSERT INTO tasks VALUES (${'t2'}, ${'Kept'}) RETURNING id`;
              await setup.orm.$client.sql`WITH x AS (${insert}) SELECT id FROM x`;
              throw new Error('after the write');
            },
          },
        },
        {},
      );
      const call = callOf('nested');

      const first = await rejection(engine.operate(session, call));
      const again = await rejection(engine.operate(session, call));

      expect(first).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
      expect(again).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
      await expect(heldIds(setup.pg)).resolves.toStrictEqual(['t1', 't2']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'answers a failure where a `raw` part is the `COMMIT` that ended its transaction',
    async () => {
      const setup = await openedFromTemplate(schema, DDL);
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            ended: async (): Promise<void> => {
              await setup.orm.$client.transaction(async (tx) => {
                await tx.sql(template("INSERT INTO tasks VALUES ('t2', 'Kept')"));
                const commit = raw`COMMIT`;
                await tx.sql`${commit}`;
                throw new Error('after the commit');
              });
            },
          },
        },
        {},
      );

      const answer = await rejection(engine.operate(session, callOf('ended')));

      expect(answer).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
      await expect(heldIds(setup.pg)).resolves.toStrictEqual(['t1', 't2']);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('an operation that binds a value to a rollback', () => {
  it.each(['query', 'sql'] as const)(
    'tracks committed writes after PostgreSQL refuses a bound rollback sent with %s',
    async (method) => {
      const setup = await openedFromTemplate(schema, DDL);
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            refused: async (): Promise<void> => {
              await setup.orm.$client.transaction(async (tx) => {
                await tx.sql(template("INSERT INTO tasks VALUES ('t2', 'Kept')"));
                await tx.sql(template('SAVEPOINT sp'));
                const rollback =
                  method === 'query'
                    ? tx.query('ROLLBACK', ['said'])
                    : tx.sql(template2('ROLLBACK /* ', ' */'), 'said');

                await expect(rollback).rejects.toThrow(/parameter/iu);

                await tx.sql(template('ROLLBACK TO SAVEPOINT sp'));
              });
              throw new Error('after the commit');
            },
          },
        },
        {},
      );

      const answer = await rejection(engine.operate(session, callOf('refused')));

      expect(answer).toMatchObject({ code: 'OPERATION_FAILED', status: 500 });
      await expect(heldIds(setup.pg)).resolves.toStrictEqual(['t1', 't2']);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('an operation that reads through the `sql` template on a catalog that is warm', () => {
  it(
    'records a direct call of a volatile display function before PGlite runs the template',
    async () => {
      const setup = await openedFromTemplate(
        schema,
        `${DDL}
          CREATE TYPE task_status AS ENUM ('in_progress', 'done');
          CREATE FUNCTION status_text(task_status) RETURNS text LANGUAGE SQL IMMUTABLE STRICT AS $$
            SELECT CASE $1 WHEN 'in_progress' THEN 'In progress' ELSE 'Done' END
          $$;
          CREATE CAST (task_status AS text) WITH FUNCTION status_text(task_status);
          CREATE FUNCTION display_status(task_status) RETURNS text LANGUAGE SQL VOLATILE AS $$
            SELECT $1::text
          $$;
        `,
      );
      const client = setup.orm.$client;
      const externalWrite = vi.fn(() => vi.fn());
      const evaluation = { externalWrite, optionalUser: vi.fn(), user: vi.fn() };

      await evaluate(evaluation, async () => {
        await vi.waitFor(async () => {
          externalWrite.mockClear();
          await client.sql`SELECT count(*) FROM tasks`;

          expect(externalWrite).not.toHaveBeenCalled();
        });
        const sent = vi.spyOn(setup.pg, 'sql');
        const result =
          await client.sql`SELECT display_status(${'in_progress'}::task_status) AS label`;

        expect(externalWrite).toHaveBeenCalledExactlyOnceWith(
          'SELECT display_status($1::task_status) AS label',
        );
        expect(externalWrite).toHaveBeenCalledBefore(sent);
        expect(result.rows).toStrictEqual([{ label: 'In progress' }]);
      });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'is told of its reads as reads once the functions are known: a read moves no generation',
    async () => {
      const setup = await openedFromTemplate(schema, DDL);
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            probe: async (): Promise<void> => {
              await setup.orm.$client.sql(template('SELECT count(*) FROM tasks'));
              await setup.orm.$client.sql(template('SELECT count(*) FROM tasks'));
              throw new Error('after the reads');
            },
          },
        },
        { timeoutMs: PATIENT_MS },
      );

      // The set is asked beside the first statement, which is told as a write meanwhile; once it is
      // known the reads are reads, and an operation that throws after them is refused.
      await vi.waitFor(
        async () => {
          const answer = await rejection(engine.operate(session, callOf('probe')));

          expect(answer).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
        },
        { interval: 50, timeout: 4000 },
      );
    },
    TEST_TIMEOUT_MS,
  );
});

describe('an operation that reads through the `sql` template', () => {
  it(
    'answers the refusal where its code throws after a read, as it does for `query`',
    async () => {
      const setup = await openedFromTemplate(schema, DDL);
      const { engine, session } = await engineOf(
        setup,
        (_props, $) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            read: async (): Promise<void> => {
              await setup.orm.$client.sql(template('SELECT id FROM tasks'));
              throw new Error('after the read');
            },
          },
        },
        {},
      );

      const answer = await rejection(engine.operate(session, callOf('read')));

      expect(answer).toMatchObject({ code: 'OPERATION_REJECTED', status: 422 });
    },
    TEST_TIMEOUT_MS,
  );
});
