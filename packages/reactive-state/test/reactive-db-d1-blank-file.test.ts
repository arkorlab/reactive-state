import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { hostOf } from '../src/authority/database-host.ts';
import { reactiveDb } from '../src/sql/db.ts';
import * as local from '../src/sql/sqlite/local-d1.ts';

/**
 * Which file `reactiveDb` of SQLite's tables opens: `D1_FILE`'s, or `.data/d1.sqlite`. A blank
 * `D1_FILE`, as a template of `.env` leaves it to be filled in, is none: an empty path is the name
 * of a temporary database, which keeps nothing past the process.
 */

vi.mock(import('../src/sql/sqlite/local-d1.ts'), async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, localD1: vi.fn(real.localD1) };
});

const notes = sqliteTable('notes', { id: text().primaryKey() });
const environment = { database: process.env['DATABASE_URL'], file: process.env['D1_FILE'] };

describe('the file of a database of SQLite’s tables', () => {
  beforeEach(() => {
    delete process.env['DATABASE_URL'];
  });

  afterEach(() => {
    vi.mocked(local.localD1).mockReset();
    if (environment.database === undefined) delete process.env['DATABASE_URL'];
    else process.env['DATABASE_URL'] = environment.database;
    if (environment.file === undefined) delete process.env['D1_FILE'];
    else process.env['D1_FILE'] = environment.file;
  });

  it('is the default where `D1_FILE` is blank, not the temporary database that an empty path names', async () => {
    process.env['D1_FILE'] = '';
    // Asked for as it is, but opened over memory: the test keeps no file of the package's.
    const real = await vi.importActual<typeof local>('../src/sql/sqlite/local-d1.ts');
    vi.mocked(local.localD1).mockImplementation(() => real.localD1(':memory:'));

    const { db } = await reactiveDb({ notes });
    onTestFinished(async () => {
      await hostOf(db)?.close();
    });

    expect(local.localD1).toHaveBeenCalledWith('.data/d1.sqlite');
  });
});
