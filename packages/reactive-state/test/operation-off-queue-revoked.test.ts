import { describe, expect, it, onTestFinished } from 'vitest';

import { Engine } from '../src/authority/node-engine.ts';
import { type OperationCall, PROTOCOL_VERSION, type RenderScope } from '../src/program.ts';
import {
  inPglite,
  openedAtEnd,
  type Setup,
  settled,
  tasks,
  WAIT,
  within,
} from './support/apart.ts';
import { databaseFor, engineOf } from './support/drizzle.ts';

/**
 * An operation apart from the queue whose session is ended while its code awaits: the session's end
 * is the end of what it may write. The queue held a logout back until the operation was over; apart
 * from it, the logout completes while the code awaits, so a statement the code sends once it has
 * completed is refused (401) — the write is not made, and what the code does with the refusal does
 * not change the answer. A statement sent before the end lands, and its operation answers what it
 * returned: the end of a session does not undo what began under it. An assertion that merely
 * expires is no end: a call that began while it lasted runs on.
 */

const BUILD = 'b_drizzle';
const MODULE = 'actions/revoked';
const TEST_TIMEOUT_MS = 20_000;
/** The clock of an asserted test, and how far its assertions reach and the clock moves. */
const CLOCK = { assertedMs: 60_000, movedMs: 10_000, shortMs: 5000, start: 1_000_000 } as const;

/** The call of `name`, under an operation id of its own. */
function callOf(name: string): OperationCall {
  return { args: [], build: BUILD, module: MODULE, name, operationId: crypto.randomUUID() };
}

/** What `promise` settles to, or the error it is rejected with. */
async function outcome(promise: Promise<unknown>): Promise<unknown> {
  try {
    return await promise;
  } catch (error) {
    return error;
  }
}

/** The ids of the tasks the database holds, in order. */
async function heldIds(setup: Setup): Promise<readonly unknown[]> {
  const client = setup.pg as unknown as {
    readonly query: (
      text: string,
    ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
  };
  const { rows } = await client.query('SELECT id FROM tasks ORDER BY id');
  return rows.map((row) => row['id']);
}

/** The assertion of the application's server for `alice`, under the key `key`, to last until `expires`. */
function assertion(expires: number) {
  return { expires, id: 'key', user: 'alice' };
}

/** An engine of the application's sessions, of a clock the test moves, with `operations`. */
function assertedEngine(setup: Setup, operations: Readonly<Record<string, unknown>>) {
  const now = { value: CLOCK.start };
  const engine = new Engine({
    buildId: BUILD,
    clock: () => now.value,
    database: databaseFor(setup),
    externalPollMs: 60_000,
    operations: { [MODULE]: operations },
    programs: [
      {
        buildId: BUILD,
        component: 'components/revoked',
        evaluate: (_props, $: RenderScope) => $.h('p', null, 'shown'),
        protocolVersion: PROTOCOL_VERSION,
        updaters: {},
        writable: [],
      },
    ],
    sessions: 'asserted',
  });
  onTestFinished(async () => {
    await engine.close();
  });
  return { engine, now };
}

describe('a demo session that ends while the code of an operation apart from the queue awaits', () => {
  it(
    'refuses the write the code sends after, answers 401, and keeps nothing',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const setup = await inPglite();
      const gate = Promise.withResolvers<undefined>();
      const started = Promise.withResolvers<undefined>();
      const { engine, session } = await engineOf(
        setup,
        (_props, $: RenderScope) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            late: async (): Promise<string> => {
              started.resolve(undefined);
              await gate.promise;
              await setup.orm.insert(tasks).values({ id: 'late', title: 'written' });
              return 'done';
            },
          },
        },
      );
      openedAtEnd(gate);
      const running = engine.operate(session, callOf('late'));
      await settled(started.promise);

      await within(engine.logout(session), WAIT.answeredMs);
      gate.resolve(undefined);
      const answered = await outcome(settled(running));
      const stats = await engine.stats();

      expect(answered).toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
      expect(stats.operations).toBe(0);
      await expect(heldIds(setup)).resolves.toStrictEqual(['a']);
    },
  );

  it(
    'answers 401 though the code caught the refusal of its write and returned',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const setup = await inPglite();
      const gate = Promise.withResolvers<undefined>();
      const started = Promise.withResolvers<undefined>();
      const { engine, session } = await engineOf(
        setup,
        (_props, $: RenderScope) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            caught: async (): Promise<string> => {
              started.resolve(undefined);
              await gate.promise;
              try {
                await setup.orm.insert(tasks).values({ id: 'late', title: 'written' });
              } catch {
                // The code goes on: what it was refused stays the call's outcome.
              }
              try {
                await setup.orm.insert(tasks).values({ id: 'later', title: 'written' });
              } catch {
                // Nor the next one: the run sends no more once it was refused.
              }
              return 'done';
            },
          },
        },
      );
      openedAtEnd(gate);
      const running = engine.operate(session, callOf('caught'));
      await settled(started.promise);

      await within(engine.logout(session), WAIT.answeredMs);
      gate.resolve(undefined);
      const answered = await outcome(settled(running));

      expect(answered).toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
      await expect(heldIds(setup)).resolves.toStrictEqual(['a']);
    },
  );

  it(
    'lets a write it sent before the end land, and answers what it returned',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const setup = await inPglite();
      const gate = Promise.withResolvers<undefined>();
      const started = Promise.withResolvers<undefined>();
      const { engine, session } = await engineOf(
        setup,
        (_props, $: RenderScope) => $.h('p', null, 'shown'),
        {
          [MODULE]: {
            early: async (): Promise<string> => {
              await setup.orm.insert(tasks).values({ id: 'early', title: 'written' });
              started.resolve(undefined);
              await gate.promise;
              return 'done';
            },
          },
        },
      );
      openedAtEnd(gate);
      const running = engine.operate(session, callOf('early'));
      await settled(started.promise);

      await within(engine.logout(session), WAIT.answeredMs);
      gate.resolve(undefined);
      const answered = await settled(running);
      const stats = await engine.stats();

      expect(answered).toMatchObject({ deduplicated: false, result: 'done' });
      expect(stats.operations).toBe(0);
      await expect(heldIds(setup)).resolves.toStrictEqual(['a', 'early']);
    },
  );
});

describe('an asserted session apart from the queue', () => {
  it(
    'refuses the write an operation sends after its key was ended, and answers 401',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const setup = await inPglite();
      const gate = Promise.withResolvers<undefined>();
      const started = Promise.withResolvers<undefined>();
      const { engine, now } = assertedEngine(setup, {
        late: async (): Promise<string> => {
          started.resolve(undefined);
          await gate.promise;
          await setup.orm.insert(tasks).values({ id: 'late', title: 'written' });
          return 'done';
        },
      });
      openedAtEnd(gate);
      const running = engine.operate(assertion(now.value + CLOCK.assertedMs), callOf('late'));
      await settled(started.promise);

      await within(engine.endSession('key'), WAIT.answeredMs);
      gate.resolve(undefined);
      const answered = await outcome(settled(running));

      expect(answered).toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });
      await expect(heldIds(setup)).resolves.toStrictEqual(['a']);
    },
  );

  it(
    'lets the write of an operation land though its assertion expired while the code awaited',
    { timeout: TEST_TIMEOUT_MS },
    async () => {
      const setup = await inPglite();
      const gate = Promise.withResolvers<undefined>();
      const started = Promise.withResolvers<undefined>();
      const { engine, now } = assertedEngine(setup, {
        late: async (): Promise<string> => {
          started.resolve(undefined);
          await gate.promise;
          await setup.orm.insert(tasks).values({ id: 'late', title: 'written' });
          return 'done';
        },
      });
      openedAtEnd(gate);
      const call = callOf('late');
      const running = engine.operate(assertion(now.value + CLOCK.shortMs), call);
      await settled(started.promise);

      now.value += CLOCK.movedMs;
      gate.resolve(undefined);
      const first = await settled(running);
      const resent = await engine.operate(assertion(now.value + CLOCK.assertedMs), call);

      expect(first).toMatchObject({ deduplicated: false, result: 'done' });
      expect(resent).toStrictEqual({ ...first, deduplicated: true });
      await expect(heldIds(setup)).resolves.toStrictEqual(['a', 'late']);
    },
  );
});
