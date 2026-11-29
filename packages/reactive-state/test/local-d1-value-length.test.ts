import { describe, expect, it, onTestFinished } from 'vitest';

import { localD1 } from '../src/sql/sqlite/local-d1.ts';

/**
 * A value is held to what D1 holds one to: a string, a blob or a row of at most 2,000,000 bytes,
 * where SQLite's own limit is far more. What a statement makes (`zeroblob`) and what a caller binds
 * are refused alike past it, and a value of exactly that many bytes is taken.
 */

/** The most bytes D1 takes of a string, a blob or a row (its limits page). */
const MOST = 2_000_000;
/** What a row of one blob holds past the blob's own bytes, the record's header, with room to spare. */
const HEADER = 100;

/** A database of memory with a table of one blob, closed as the test ends. */
async function withBlobs() {
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  await binding.prepare('CREATE TABLE blobs (b blob)').run();
  return binding;
}

describe('the size of a value', () => {
  it('is at most what D1 takes, of a value a statement makes', async () => {
    const binding = await withBlobs();

    await expect(
      binding.prepare(`SELECT length(zeroblob(${String(MOST)})) AS n`).first('n'),
    ).resolves.toBe(MOST);
    await expect(
      binding.prepare(`SELECT length(zeroblob(${String(MOST + 1)})) AS n`).first('n'),
    ).rejects.toThrow('too big');
  });

  it('is at most what D1 takes, of a value that is bound, the row it is in included', async () => {
    const binding = await withBlobs();
    const insert = 'INSERT INTO blobs (b) VALUES (?)';

    await expect(
      binding
        .prepare(insert)
        .bind(new ArrayBuffer(MOST - HEADER))
        .run(),
    ).resolves.toMatchObject({
      success: true,
    });
    await expect(
      binding
        .prepare(insert)
        .bind(new ArrayBuffer(MOST + 1))
        .run(),
    ).rejects.toThrow('too big');
  });
});
