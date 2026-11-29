import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';

/**
 * What D1 keeps of a statement it refused, whatever conflict resolution the schema or the text names:
 * nothing. SQLite's `FAIL` leaves the rows a statement wrote before the one that failed, but D1 runs a
 * statement in a transaction of its own and rolls it back whole, so a refusal of a statement is no
 * write (`refusedByD1`, `sentToD1`: the outcome `none`). This is what that rests on: were D1 to keep
 * rows of a refused statement, a retried operation would write them twice.
 */

const db = env.REACTIVE_D1;

/** The rows of the table, by their ids. */
async function stored(): Promise<unknown[]> {
  const { results } = await db.prepare('SELECT id FROM refusals ORDER BY id').all();
  return results.map((row) => (row as { id: unknown }).id);
}

/** What `body` rejects with, as a message, or an empty one. */
async function refusedWith(body: () => Promise<unknown>): Promise<string> {
  try {
    await body();
    return '';
  } catch (error) {
    return String(error);
  }
}

describe('a statement D1 refused', () => {
  beforeEach(async () => {
    await db.exec('DROP TABLE IF EXISTS refusals');
  });

  it('leaves what a column constraint `ON CONFLICT FAIL` would keep of a multi-row insert', async () => {
    await db.exec('CREATE TABLE refusals (id integer PRIMARY KEY ON CONFLICT FAIL)');
    await db.prepare('INSERT INTO refusals VALUES (1)').run();

    const said = await refusedWith(async () =>
      db.prepare('INSERT INTO refusals VALUES (2), (1)').run(),
    );

    expect({ kept: await stored(), said: said.includes('SQLITE_CONSTRAINT') }).toStrictEqual({
      kept: [1],
      said: true,
    });
  });

  it.each(['FAIL', 'ABORT'])(
    'leaves the row inserted before a trigger that raises %s',
    async (resolution) => {
      await db.exec('CREATE TABLE refusals (id integer PRIMARY KEY)');
      await db.exec(
        `CREATE TRIGGER refusals_refused AFTER INSERT ON refusals BEGIN SELECT RAISE(${resolution}, 'refused'); END`,
      );

      const said = await refusedWith(async () =>
        db.prepare('INSERT INTO refusals VALUES (7)').run(),
      );

      expect({ kept: await stored(), said: said.includes('SQLITE_CONSTRAINT') }).toStrictEqual({
        kept: [],
        said: true,
      });
    },
  );

  it('leaves what `INSERT OR FAIL` would keep of the rows before the one that failed', async () => {
    await db.exec('CREATE TABLE refusals (id integer PRIMARY KEY)');

    const said = await refusedWith(async () =>
      db.prepare('INSERT OR FAIL INTO refusals VALUES (9), (9)').run(),
    );

    expect({ kept: await stored(), said: said.includes('SQLITE_CONSTRAINT') }).toStrictEqual({
      kept: [],
      said: true,
    });
  });
});
