import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { sql } from 'drizzle-orm';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';

import { hostOf } from '../src/authority/database-host.ts';
import { reactiveDb } from '../src/sql/db.ts';

/**
 * A migration of a database a start has followed already: the triggers that log its tables' changes
 * name the columns that identify a row (its key, and each unique column), so SQLite refuses to drop
 * one of those columns while they stand. A start makes them again after its migrations, so the
 * migrations are run with none of them, and a column that is gone is not named by the next start's.
 */

const users = sqliteTable('users', { email: text().unique(), id: text().primaryKey() });
const environment = { database: process.env['DATABASE_URL'], file: process.env['D1_FILE'] };
/** Drizzle's journal of `count` migrations, as `drizzle-kit` writes it of SQLite. */
const journalOf = (count: number) => {
  return {
    dialect: 'sqlite',
    entries: Array.from({ length: count }, (_, idx) => {
      return {
        breakpoints: true,
        idx,
        tag: `000${String(idx)}_step`,
        version: '6',
        when: 1_700_000_000_000 + idx,
      };
    }),
    version: '7',
  };
};
const FIRST =
  'CREATE TABLE users (email text, id text PRIMARY KEY);\n--> statement-breakpoint\nCREATE UNIQUE INDEX users_email_unique ON users (email);';
const SECOND =
  'DROP INDEX users_email_unique;\n--> statement-breakpoint\nALTER TABLE users DROP COLUMN email;';

describe('the migrations of a database that was followed', () => {
  beforeEach(() => {
    delete process.env['DATABASE_URL'];
  });

  afterEach(() => {
    if (environment.database === undefined) delete process.env['DATABASE_URL'];
    else process.env['DATABASE_URL'] = environment.database;
    if (environment.file === undefined) delete process.env['D1_FILE'];
    else process.env['D1_FILE'] = environment.file;
  });

  it('drop a column that its triggers named, and its index', async () => {
    const made = mkdtempSync(path.join(tmpdir(), 'reactive-d1-migrate-'));
    onTestFinished(() => {
      rmSync(made, { force: true, recursive: true });
    });
    const folder = path.join(made, 'drizzle');
    mkdirSync(path.join(folder, 'meta'), { recursive: true });
    writeFileSync(path.join(folder, '0000_step.sql'), FIRST);
    writeFileSync(path.join(folder, 'meta/_journal.json'), JSON.stringify(journalOf(1)));
    process.env['D1_FILE'] = path.join(made, 'd1.sqlite');
    const { db, orm } = await reactiveDb({ users });
    const host = hostOf(db);
    onTestFinished(async () => {
      await host?.close();
    });
    // A start: its migrations, then the log and the triggers that follow the tables.
    await host?.migrate(folder);
    await host?.open();
    const triggers = sql`SELECT name, rowid FROM sqlite_schema WHERE type = 'trigger' ORDER BY name`;
    const installed = await orm.all(triggers);

    expect(installed.length).toBeGreaterThan(0);

    await host?.migrate(folder);

    await expect(orm.all(triggers)).resolves.toStrictEqual(installed);

    // The next start, whose migration drops what the triggers of the first named.
    writeFileSync(path.join(folder, '0001_step.sql'), SECOND);
    writeFileSync(path.join(folder, 'meta/_journal.json'), JSON.stringify(journalOf(2)));

    await expect(host?.migrate(folder)).resolves.toBeUndefined();

    await expect(
      orm.all(sql`SELECT name FROM pragma_table_info('users') ORDER BY name`),
    ).resolves.toStrictEqual([{ name: 'id' }]);
  });

  it('leave the triggers the application made, of a name like the log’s too', async () => {
    const made = mkdtempSync(path.join(tmpdir(), 'reactive-d1-migrate-'));
    onTestFinished(() => {
      rmSync(made, { force: true, recursive: true });
    });
    const folder = path.join(made, 'drizzle');
    mkdirSync(path.join(folder, 'meta'), { recursive: true });
    const own = [
      'CREATE TABLE audits (at integer);',
      'CREATE TRIGGER users_audit AFTER INSERT ON users BEGIN INSERT INTO audits VALUES (1); END;',
      'CREATE TRIGGER _rsd_ab_insert AFTER INSERT ON users BEGIN INSERT INTO audits VALUES (2); END;',
    ].join('\n--> statement-breakpoint\n');
    writeFileSync(path.join(folder, '0000_step.sql'), `${FIRST}\n--> statement-breakpoint\n${own}`);
    writeFileSync(path.join(folder, 'meta/_journal.json'), JSON.stringify(journalOf(1)));
    process.env['D1_FILE'] = path.join(made, 'd1.sqlite');
    const { db, orm } = await reactiveDb({ users });
    const host = hostOf(db);
    onTestFinished(async () => {
      await host?.close();
    });
    await host?.migrate(folder);
    await host?.open();
    writeFileSync(path.join(folder, '0001_step.sql'), 'SELECT 1;');
    writeFileSync(path.join(folder, 'meta/_journal.json'), JSON.stringify(journalOf(2)));

    await host?.migrate(folder);

    await expect(
      orm.all(
        sql`SELECT name FROM sqlite_schema WHERE type = 'trigger' AND name NOT LIKE '_rsd_7%' ORDER BY name`,
      ),
    ).resolves.toStrictEqual([{ name: '_rsd_ab_insert' }, { name: 'users_audit' }]);
  });

  it('that fail leave the log’s triggers let go, which the next start makes again with an entry of each table', async () => {
    const made = mkdtempSync(path.join(tmpdir(), 'reactive-d1-migrate-'));
    onTestFinished(() => {
      rmSync(made, { force: true, recursive: true });
    });
    const folder = path.join(made, 'drizzle');
    mkdirSync(path.join(folder, 'meta'), { recursive: true });
    writeFileSync(path.join(folder, '0000_step.sql'), FIRST);
    writeFileSync(path.join(folder, 'meta/_journal.json'), JSON.stringify(journalOf(1)));
    process.env['D1_FILE'] = path.join(made, 'd1.sqlite');
    const { db, orm } = await reactiveDb({ users });
    const host = hostOf(db);
    onTestFinished(async () => {
      await host?.close();
    });
    await host?.migrate(folder);
    await host?.open();
    writeFileSync(path.join(folder, '0001_step.sql'), 'SELECT * FROM no_such_table;');
    writeFileSync(path.join(folder, 'meta/_journal.json'), JSON.stringify(journalOf(2)));
    const triggers = sql`SELECT count(*) AS n FROM sqlite_schema WHERE type = 'trigger'`;
    const entries = sql`SELECT count(*) AS n FROM _rs_changes WHERE tbl = 'users' AND id = ''`;
    const logged = async (count: typeof triggers) =>
      ((await orm.all(count)) as readonly { readonly n: number }[])[0]?.n;

    await expect(host?.migrate(folder)).rejects.toThrow('no_such_table');

    const letGo = await logged(triggers);
    // Written while none is there: no entry of it, and no authority runs to read the log.
    await orm.insert(users).values({ email: 'a@example.com', id: 'a' });
    const before = await logged(entries);
    await host?.open();

    expect({
      letGo,
      remade: (await logged(triggers)) !== 0,
      grown: (await logged(entries)) === (before ?? 0) + 1,
    }).toStrictEqual({
      grown: true,
      letGo: 0,
      remade: true,
    });
  });
});
