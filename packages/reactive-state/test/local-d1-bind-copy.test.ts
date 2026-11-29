import { describe, expect, it, onTestFinished } from 'vitest';

import { localD1 } from '../src/sql/sqlite/local-d1.ts';

/**
 * A byte buffer is copied as it is bound, as D1 binds one: what the statement stores is what the
 * buffer held at `bind`, whatever the caller writes into it before the statement runs, or binds it
 * again for.
 */

/** A database of memory with a table of one blob, closed as the test ends. */
async function withBlobs() {
  const binding = localD1(':memory:');
  onTestFinished(() => {
    binding.close();
  });
  await binding.prepare('CREATE TABLE blobs (id integer PRIMARY KEY, b blob)').run();
  return binding;
}

describe('a byte buffer bound to a statement', () => {
  it('stores what it held as it was bound, not what it holds as the statement runs', async () => {
    const binding = await withBlobs();
    const bytes = new Uint8Array([1]);
    const statement = binding.prepare('INSERT INTO blobs (id, b) VALUES (1, ?)').bind(bytes.buffer);

    bytes[0] = 2;
    await statement.run();

    await expect(
      binding.prepare('SELECT b FROM blobs WHERE id = 1').first('b'),
    ).resolves.toStrictEqual([1]);
  });

  it('stores, of one buffer bound to several statements of a batch, what it held at each bind', async () => {
    const binding = await withBlobs();
    const bytes = new Uint8Array([1]);
    const insert = 'INSERT INTO blobs (id, b) VALUES (?, ?)';
    const first = binding.prepare(insert).bind(1, bytes.buffer);
    bytes[0] = 2;
    const second = binding.prepare(insert).bind(2, bytes.buffer);
    bytes[0] = 3;

    await binding.batch([first, second]);

    await expect(
      binding.prepare('SELECT id, b FROM blobs ORDER BY id').all(),
    ).resolves.toMatchObject({
      results: [
        { b: [1], id: 1 },
        { b: [2], id: 2 },
      ],
    });
  });
});
