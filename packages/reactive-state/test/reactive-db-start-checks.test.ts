import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { sql } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { hostOf } from '../src/authority/database-host.ts';
import { reactiveDb } from '../src/sql/db.ts';

/**
 * What `reactiveDb` decides of the database before anything of the application's is written to it:
 * which database it is (a blank `DATABASE_URL`, as a template of `.env` leaves, is none), and whether
 * a server is one the package can follow, which `reactive dev`'s migrations and seed come after.
 */

const schema = { tasks: pgTable('tasks', { id: text().primaryKey() }) };
/** Each test makes a PGlite of its own, as long as a second and more under load. */
const TEST_TIMEOUT_MS = 20_000;
const environment = { database: process.env['DATABASE_URL'], pglite: process.env['PGLITE_DIR'] };

describe('the database `reactiveDb` selects', () => {
  beforeEach(() => {
    delete process.env['DATABASE_URL'];
    delete process.env['PGLITE_DIR'];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (environment.database === undefined) delete process.env['DATABASE_URL'];
    else process.env['DATABASE_URL'] = environment.database;
    if (environment.pglite === undefined) delete process.env['PGLITE_DIR'];
    else process.env['PGLITE_DIR'] = environment.pglite;
  });

  it(
    'is PGlite where `DATABASE_URL` is blank, as a template of `.env` leaves it, not a server of defaults',
    async () => {
      const made = mkdtempSync(path.join(tmpdir(), 'reactive-blank-url-'));
      const directory = path.join(made, 'pglite');
      onTestFinished(() => {
        rmSync(made, { force: true, recursive: true });
      });
      process.env['DATABASE_URL'] = '';
      process.env['PGLITE_DIR'] = directory;

      const { db, orm } = await reactiveDb(schema);
      await orm.execute(sql`SELECT 1`);

      expect(existsSync(directory)).toBe(true);
      await expect(hostOf(db)?.close()).resolves.toBeUndefined();
    },
    TEST_TIMEOUT_MS,
  );
});
