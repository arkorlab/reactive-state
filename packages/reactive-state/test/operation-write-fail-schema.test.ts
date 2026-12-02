import { integer, sqliteTable } from 'drizzle-orm/sqlite-core';
import { describe, expect, it, onTestFinished } from 'vitest';

import { type Evaluation, evaluate, type ExternalWriteEnd } from '../src/server/context.ts';
import { followDrizzle } from '../src/sql/index.ts';
import { localD1 } from '../src/sql/sqlite/local-d1.ts';

/**
 * How a server operation's statement to D1 ended where the schema, not the statement's text, names
 * `FAIL`: a column constraint `ON CONFLICT FAIL`, a trigger that raises `FAIL`. In SQLite `FAIL`
 * leaves the rows a statement wrote before the one that failed; a file in D1's shape runs a
 * statement in a transaction of its own, as D1 does, and rolls it back whole (the Workers suite
 * `d1-refused-statements` pins it of D1), so a refusal is `none`, and what is stored is what was
 * before.
 */

const tasks = sqliteTable('tasks', { id: integer().primaryKey() });
const UNIQUE_FAIL = 'CREATE TABLE tasks (id integer PRIMARY KEY ON CONFLICT FAIL)';
const PLAIN = 'CREATE TABLE tasks (id integer PRIMARY KEY)';
const triggerOf = (resolution: string) =>
  `CREATE TRIGGER tasks_refused AFTER INSERT ON tasks BEGIN SELECT RAISE(${resolution}, 'refused'); END`;

/** An evaluation that keeps how each statement its code told the operation ended. */
function operation() {
  const ended: ExternalWriteEnd[] = [];
  const evaluation = {
    externalWrite: () => ended.push.bind(ended),
  } as unknown as Evaluation;
  return {
    ended,
    within: async (body: () => unknown): Promise<void> => {
      await evaluate(evaluation, async () => {
        await body();
      });
    },
  };
}

/** A database of memory made by `statements`, and its binding as an application's Drizzle gets it. */
async function made(...statements: string[]) {
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  for (const statement of statements) await binding.prepare(statement).run();
  const given = followDrizzle({ tasks }).client(binding);
  const stored = async (): Promise<unknown[]> => {
    const { results } = await binding.prepare('SELECT id FROM tasks ORDER BY id').all();
    return results.map((row) => (row as { id: unknown }).id);
  };
  return { binding, given, stored };
}

/** Runs `body` and lets what it rejects with go: what the test asks is how the statement ended. */
async function refused(body: () => Promise<unknown>): Promise<void> {
  try {
    await body();
  } catch {
    // Asked of the operation's own record of the statement, not of the error.
  }
}

describe('a refused statement of a schema that names FAIL', () => {
  it('is none where a column constraint is `ON CONFLICT FAIL`, whose rows written first are taken back', async () => {
    const { given, stored } = await made(UNIQUE_FAIL, 'INSERT INTO tasks VALUES (1)');
    const { ended, within } = operation();

    await within(() =>
      refused(async () => given.prepare('INSERT INTO tasks VALUES (2), (1)').run()),
    );

    expect({ ended, stored: await stored() }).toStrictEqual({ ended: ['none'], stored: [1] });
  });

  it('is none where a trigger raises `FAIL`, which takes the row back with the statement', async () => {
    const { given, stored } = await made(PLAIN, triggerOf('FAIL'));
    const { ended, within } = operation();

    await within(() => refused(async () => given.prepare('INSERT INTO tasks VALUES (7)').run()));

    expect({ ended, stored: await stored() }).toStrictEqual({ ended: ['none'], stored: [] });
  });

  it('is none where a trigger raises `ABORT`, which takes the row back', async () => {
    const { given, stored } = await made(PLAIN, triggerOf('ABORT'));
    const { ended, within } = operation();

    await within(() => refused(async () => given.prepare('INSERT INTO tasks VALUES (7)').run()));

    expect({ ended, stored: await stored() }).toStrictEqual({ ended: ['none'], stored: [] });
  });

  it('is none where a constraint is the default, which takes the statement back whole', async () => {
    const { given, stored } = await made(PLAIN, 'INSERT INTO tasks VALUES (1)');
    const { ended, within } = operation();

    await within(() =>
      refused(async () => given.prepare('INSERT INTO tasks VALUES (2), (1)').run()),
    );

    expect({ ended, stored: await stored() }).toStrictEqual({ ended: ['none'], stored: [1] });
  });
});
