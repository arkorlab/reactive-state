import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AuthorityObject } from '../../src/cloudflare/object.ts';
import { textOf } from '../support/frames.ts';
import { externalFollow, externalProgram } from './external-store-fixture.ts';
import { type AuthorityStub, valueOf } from './helpers.ts';

/**
 * Following a store's log while nobody reads it, of an object whose table is read through a store,
 * in D1: its alarm reads the log every 15 s while a kept view of the store's is of a user seen
 * within the day — at once as an object let go of meanwhile starts again for it — and a change it
 * tells of is evaluated by the pump with no request; the pump's backstop and the idle read share the
 * one alarm, the earlier of them armed, the other once it rang; and once the day is over, nothing.
 */

const ROOT = {
  build: externalProgram.buildId,
  component: externalProgram.component,
  kept: true,
  props: {},
} as const;
/** How often the log is read while nobody reads it, and how long a use holds the streams' pace. */
const IDLE_MS = 15_000;
const WARM_MS = 30_000;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/** The pump's backstop of a user not seen within five minutes: 2 s past the view's due in 2 s. */
const BACKSTOP_MS = 4000;
/** How long a test of a wait of the pump's real 2 s is given. */
const TEST_MS = 15_000;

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

/**
 * An object of the application, on a clock ahead of workerd's own, by which it runs alarms — none
 * the test arms comes due by itself — which the test moves on; Alice's session; and the object's
 * alarm, as its storage holds it.
 */
async function opened() {
  await prepare();
  const clock = { now: Date.now() + 3_600_000 };
  const spied = vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  const stub = env.EXTERNAL_AUTHORITY.getByName(crypto.randomUUID()) as unknown as AuthorityStub &
    Pick<AuthorityObject, 'poke'>;
  onTestFinished(async () => {
    spied.mockRestore();
    await runInDurableObject(stub, async (_object, state) => {
      await state.storage.deleteAlarm();
    });
    await evictDurableObject(stub);
  });
  const session = { expires: clock.now + 10 * MINUTE_MS, id: 'k-alice', user: 'alice' };
  const alarm = async () =>
    runInDurableObject(stub, async (_object, state) => state.storage.getAlarm());
  return { alarm, clock, session, stub };
}

async function retitled(title: string): Promise<void> {
  await env.REACTIVE_D1.prepare('UPDATE external_items SET title = ? WHERE id = ?')
    .bind(title, 'one')
    .run();
}

describe('an object’s kept view of a store’s table while nobody reads', () => {
  it(
    'has the log read by the alarm of an object let go of, and the view a write changed evaluated with no request',
    async () => {
      const { alarm, clock, session, stub } = await opened();
      valueOf(await stub.poke());
      valueOf(await stub.render(session, ROOT));
      await vi.waitFor(async () => {
        await expect(alarm()).resolves.not.toBeNull();
      });
      // Past the 30 s of the use: nothing holds the log at the streams' pace.
      clock.now += WARM_MS + 1000;
      await retitled('second');
      await evictDurableObject(stub);

      const ran = await runDurableObjectAlarm(stub);
      // Of a user the object started again has not seen: due 2 s after the mark, by its timer.
      await vi.waitFor(
        async () => {
          expect((await stub.stats()).personalPumped).toBe(1);
        },
        { timeout: 5000 },
      );
      const pumped = await stub.stats();
      const answered = valueOf(await stub.render(session, ROOT));
      const after = await stub.stats();

      expect(ran).toBe(true);
      expect({
        changes: pumped.personalIdleChanges,
        dirtied: pumped.personalDirtied,
        reads: pumped.personalIdleReads,
      }).toStrictEqual({ changes: 1, dirtied: 1, reads: 1 });
      expect(textOf(answered.tree)).toBe('second');
      expect({
        answers: after.personalAnswers - pumped.personalAnswers,
        reads: after.personalReads - pumped.personalReads,
        renders: after.renders - pumped.renders,
      }).toStrictEqual({ answers: 1, reads: 0, renders: 0 });
    },
    TEST_MS,
  );

  it(
    'arms the earlier of the pump’s backstop and the idle read, the other once it rang, and nothing once the day is over',
    async () => {
      const { alarm, clock, session, stub } = await opened();
      valueOf(await stub.poke());
      valueOf(await stub.render(session, ROOT));
      await vi.waitFor(async () => {
        await expect(alarm()).resolves.not.toBeNull();
      });
      // Past the 30 s of the use; and of an object started again, which has seen no session of
      // Alice's: a view of hers, used 40 s before, is due 2 s after its mark.
      clock.now += 40_000;
      const start = clock.now;
      await evictDurableObject(stub);
      await runDurableObjectAlarm(stub);
      await vi.waitFor(async () => {
        await expect(alarm()).resolves.toBe(start + IDLE_MS);
      });

      // A view due later beside the next idle read: the backstop is the earlier.
      valueOf(await stub.expireKept({ user: 'alice' }));
      await vi.waitFor(async () => {
        const armed = (await alarm()) ?? 0;

        expect({ after: armed > start, before: armed <= start + BACKSTOP_MS }).toStrictEqual({
          after: true,
          before: true,
        });
      });
      await vi.waitFor(
        async () => {
          expect((await stub.stats()).personalPumped).toBe(1);
        },
        { timeout: 5000 },
      );
      // The backstop rings and finds nothing due: the idle read's alarm is armed again.
      await runDurableObjectAlarm(stub);
      await vi.waitFor(async () => {
        await expect(alarm()).resolves.toBe(start + IDLE_MS);
      });
      const before = await stub.stats();
      clock.now = start + IDLE_MS;
      await runDurableObjectAlarm(stub);
      const read = await stub.stats();
      // A day after Alice was last seen, the idle read finds nothing to follow for.
      clock.now += DAY_MS;
      await runDurableObjectAlarm(stub);
      const ended = await stub.stats();

      expect({
        ended: ended.personalIdleReads - read.personalIdleReads,
        read: read.personalIdleReads - before.personalIdleReads,
      }).toStrictEqual({ ended: 0, read: 1 });
      await expect(alarm()).resolves.toBeNull();
    },
    TEST_MS,
  );
});
