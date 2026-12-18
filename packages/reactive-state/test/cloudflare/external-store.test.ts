import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AuthorityObject } from '../../src/cloudflare/object.ts';
import { textOf } from '../support/frames.ts';
import { externalFollow, externalProgram } from './external-store-fixture.ts';
import { type AuthorityStub, commitsHeard, valueOf } from './helpers.ts';

/** A tick of the authority's clock, a session's lifetime, and what D1's own clock tells apart. */
const CLOCK = { tick: 1000, lifetime: 60_000, moves: 20 } as const;
const ROOT = { build: externalProgram.buildId, component: externalProgram.component, props: {} };

/** The test's D1 records, under a name separate from the adapter's own suites. */
async function prepare(): Promise<void> {
  await env.REACTIVE_D1.exec('DROP TABLE IF EXISTS external_items');
  await env.REACTIVE_D1.exec('DROP TABLE IF EXISTS _rs_changes');
  await env.REACTIVE_D1.exec('DROP TABLE IF EXISTS _rs_meta');
  await env.REACTIVE_D1.exec('CREATE TABLE external_items (id TEXT PRIMARY KEY, title TEXT)');
  const ddl = externalFollow.captureSql();
  await env.REACTIVE_D1.batch(ddl.map((sql) => env.REACTIVE_D1.prepare(sql)));
  await env.REACTIVE_D1.prepare('INSERT INTO external_items VALUES (?, ?)')
    .bind('one', 'first')
    .run();
}

/** One authority, its clock advanced before manually running its shared alarm. */
async function opened() {
  await prepare();
  // Ahead of workerd's own clock, by which it runs alarms: none the test arms comes due by itself.
  let now = Date.now() + 3_600_000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  const stub = env.EXTERNAL_AUTHORITY.getByName(crypto.randomUUID()) as unknown as AuthorityStub &
    Pick<AuthorityObject, 'poke'>;
  onTestFinished(async () => {
    clock.mockRestore();
    await runInDurableObject(stub, async (_object, state) => {
      await state.storage.deleteAlarm();
    });
    await evictDurableObject(stub);
  });
  const session = { expires: now + CLOCK.lifetime, id: 'external-test', user: 'alice' };
  const alarm = async () =>
    runInDurableObject(stub, async (_object, state) => state.storage.getAlarm());
  return {
    advance: () => {
      now += CLOCK.tick;
    },
    alarm,
    now: () => now,
    render: async () => valueOf(await stub.render(session, ROOT)),
    stub,
  };
}

/** Writes the item's title: one entry of the log. */
async function retitled(title: string): Promise<void> {
  await env.REACTIVE_D1.prepare('UPDATE external_items SET title = ? WHERE id = ?')
    .bind(title, 'one')
    .run();
}

/** The place the object's storage keeps of the log of the store `remote`, as it was written. */
async function keptPlace(stub: AuthorityStub): Promise<unknown> {
  return runInDurableObject(stub, (_object, state) => {
    const rows = state.storage.sql
      .exec<{ value: string }>('SELECT value FROM meta WHERE key = ?', 'log_place:remote')
      .toArray();
    const [row] = rows;
    return row === undefined ? undefined : (JSON.parse(row.value) as unknown);
  });
}

describe('external stores in a Durable Object', () => {
  it('reads its store from env and follows retained renderings on the shared alarm', async () => {
    const { advance, alarm, render, stub } = await opened();
    valueOf(await stub.poke());

    expect(textOf((await render()).tree)).toBe('first');

    await vi.waitFor(async () => {
      await expect(alarm()).resolves.not.toBeNull();
    });
    const before = (await stub.stats()).revision;
    await env.REACTIVE_D1.prepare('UPDATE external_items SET title = ? WHERE id = ?')
      .bind('second', 'one')
      .run();
    advance();

    await expect(runDurableObjectAlarm(stub)).resolves.toBe(true);

    expect((await stub.stats()).revision).toBeGreaterThan(before);
    expect(textOf((await render()).tree)).toBe('second');

    await vi.waitFor(async () => {
      await expect(alarm()).resolves.not.toBeNull();
    });
  });

  it('rearms an unavailable store from the shared alarm', async () => {
    const { advance, alarm, now, render, stub } = await opened();
    valueOf(await stub.poke());
    await render();
    await vi.waitFor(async () => {
      await expect(alarm()).resolves.not.toBeNull();
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {
      /* The test asserts this failure below. */
    });
    onTestFinished(() => {
      errors.mockRestore();
    });
    await env.REACTIVE_D1.exec('DROP TABLE _rs_changes');
    advance();

    await expect(runDurableObjectAlarm(stub)).resolves.toBe(true);

    expect(errors).toHaveBeenCalledWith(expect.stringContaining('could not be ingested'));

    await vi.waitFor(async () => {
      await expect(alarm()).resolves.toBeGreaterThan(now());
    });
  });

  it('reads on from the place it kept once it is evicted and starts again, of a log that did not move', async () => {
    const { render, stub } = await opened();
    valueOf(await stub.poke());

    expect(textOf((await render()).tree)).toBe('first');

    const before = (await stub.stats()).revision;
    const place = await keptPlace(stub);
    await evictDurableObject(stub);

    // The object made again over its storage reads the log from where the one before left it.
    valueOf(await stub.poke());

    expect((await stub.stats()).revision).toBe(before);
    expect(place).toMatchObject({ epoch: expect.stringContaining(':'), seq: expect.any(Number) });
    await expect(keptPlace(stub)).resolves.toStrictEqual(place);
  });

  it('tells of the row written while it was evicted, and of no table whole', async () => {
    const { render, stub } = await opened();
    valueOf(await stub.poke());
    await render();
    const before = (await stub.stats()).revision;
    await evictDurableObject(stub);
    await env.REACTIVE_D1.prepare('UPDATE external_items SET title = ? WHERE id = ?')
      .bind('second', 'one')
      .run();
    const heard = commitsHeard();

    valueOf(await stub.poke());

    expect((await stub.stats()).revision).toBe(before + 1);
    // The commit names the row's record, which one of a table whole names none of.
    expect(heard()).toStrictEqual([['items:row']]);
    expect(textOf((await render()).tree)).toBe('second');
  });

  it('takes every table for changed where the log was rewound and written again past the place it kept', async () => {
    const { render, stub } = await opened();
    valueOf(await stub.poke());
    // The place its first read took from the log's head is kept with D1's own clock, of the read.
    const taken = await keptPlace(stub);
    await render();
    const restoredTo = await env.REACTIVE_D1.prepare(
      "SELECT seq FROM sqlite_sequence WHERE name = '_rs_changes'",
    ).first<number>('seq');
    await retitled('second');
    await retitled('third');
    valueOf(await stub.poke());
    const before = (await stub.stats()).revision;
    await evictDurableObject(stub);
    // What a restore of the database to before both updates leaves of the log: their entries gone,
    // and its head back where it was. Three rows are written since, the second numbered as the
    // place is.
    await env.REACTIVE_D1.prepare('DELETE FROM _rs_changes WHERE seq > ?').bind(restoredTo).run();
    await env.REACTIVE_D1.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = '_rs_changes'")
      .bind(restoredTo)
      .run();
    await new Promise((resolve) => {
      setTimeout(resolve, CLOCK.moves);
    });
    await retitled('fourth');
    await retitled('fifth');
    await retitled('sixth');
    const heard = commitsHeard();

    valueOf(await stub.poke());

    expect((await stub.stats()).revision).toBe(before + 1);
    // A commit of every table whole, which names no record: not the row past the place alone.
    expect(heard()).toStrictEqual([[]]);
    expect(textOf((await render()).tree)).toBe('sixth');
    expect(taken).toMatchObject({ at: expect.any(Number), seq: restoredTo });
  });
});
