import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { localD1 } from '../src/sql/sqlite/local-d1.ts';

/**
 * A file that is no database of SQLite's (`D1_FILE` named a log, an image) is refused as it is first
 * read, which is after it was opened: what was opened is closed again, since the caller that is
 * refused holds nothing to close it by.
 */

const opened = vi.hoisted(() => [] as DatabaseSync[]);

vi.mock(import('node:sqlite'), async (importOriginal) => {
  const real = await importOriginal();
  /** A `DatabaseSync` that says each database it opened. */
  class Recording extends real.DatabaseSync {
    constructor(...made: ConstructorParameters<typeof real.DatabaseSync>) {
      super(...made);
      opened.push(this);
    }
  }
  return { ...real, DatabaseSync: Recording };
});

describe('a file that is no database', () => {
  it('is refused, and the connection it was opened by is closed', () => {
    const made = mkdtempSync(path.join(tmpdir(), 'reactive-d1-refused-'));
    onTestFinished(() => {
      rmSync(made, { force: true, recursive: true });
    });
    const file = path.join(made, 'log.txt');
    writeFileSync(file, 'This is the log of a server, and no database. '.repeat(40));

    expect(() => localD1(file)).toThrow(/not a database/u);

    expect(opened.map((database) => database.isOpen)).toStrictEqual([false]);
  });
});
