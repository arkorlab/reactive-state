import { evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AuthorityObject } from '../../src/cloudflare/object.ts';
import { textOf } from '../support/frames.ts';
import { externalFollow, externalProgram } from './external-store-fixture.ts';
import { type AuthorityStub, valueOf } from './helpers.ts';

/**
 * The personal views of an object whose table is read through a store, in D1: a view it kept is
 * written to its storage, and once the object starts again it answers it with no evaluation after
 * one read of the log, from the place it kept; a write to the table, once the log was read past
 * two of its intervals, has the next render evaluate.
 */

/** The object's interval of its log: a second, as it is given none. */
const PAST_TWO_INTERVALS_MS = 2001;
const ROOT = {
  build: externalProgram.buildId,
  component: externalProgram.component,
  kept: true,
  props: {},
} as const;

/** The test's D1 records, under the names the store's own suite uses. */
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

describe('the personal views of an object of a table read through a store', () => {
  it('answers a view it kept once it starts again, after one read of the log', async () => {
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
    const session = { expires: now + 600_000, id: 'k-alice', user: 'alice' };
    valueOf(await stub.poke());
    valueOf(await stub.render(session, ROOT));

    await evictDurableObject(stub);
    const answered = valueOf(await stub.render(session, ROOT));
    const restarted = await stub.stats();
    await env.REACTIVE_D1.prepare('UPDATE external_items SET title = ? WHERE id = ?')
      .bind('second', 'one')
      .run();
    now += PAST_TWO_INTERVALS_MS;
    const changed = valueOf(await stub.render(session, ROOT));
    const after = await stub.stats();

    expect(textOf(answered.tree)).toBe('first');
    expect({
      answers: restarted.personalAnswers,
      reads: restarted.personalReads,
      renders: restarted.renders,
    }).toStrictEqual({ answers: 1, reads: 1, renders: 0 });
    expect(textOf(changed.tree)).toBe('second');
    expect({
      dirtied: after.personalDirtied,
      reads: after.personalReads,
      renders: after.renders,
    }).toStrictEqual({ dirtied: 1, reads: 2, renders: 1 });
  });
});
