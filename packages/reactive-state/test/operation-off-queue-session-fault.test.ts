import { describe, expect, it, onTestFinished } from 'vitest';

import { AuthorityEngine } from '../src/authority/engine.ts';
import { nodeSql } from '../src/authority/node-sql.ts';
import { PROTOCOL_VERSION, type RenderScope } from '../src/program.ts';
import { inPglite, openedAtEnd, settled, tasks, WAIT } from './support/apart.ts';
import { databaseFor } from './support/drizzle.ts';

/**
 * A storage that fails the authority's look at the session of an operation apart from the queue,
 * where its code sends its first write, is the call's fault: answered as a fault is, told to the
 * application and kept nowhere, so that the same operation id sent again, once the storage works,
 * runs. It is no refusal of the operation's, which a resend would be answered with for good.
 */

const BUILD = 'b_drizzle';
const MODULE = 'actions/session-fault';
const TEST_TIMEOUT_MS = 20_000;
/** What `promise` settles to, or the error it is rejected with. */
async function outcome(promise: Promise<unknown>): Promise<unknown> {
  try {
    return await promise;
  } catch (error) {
    return error;
  }
}

describe.each([
  ['lets the error of its statement escape', false],
  ['catches the error of its statement and returns', true],
] as const)(
  'a storage that fails the session’s read before a first write of code that %s',
  (_name, catches) => {
    it(
      'answers the fault, keeps nothing, and runs the operation sent again',
      { timeout: TEST_TIMEOUT_MS },
      async () => {
        const setup = await inPglite();
        const gate = Promise.withResolvers<undefined>();
        const started = Promise.withResolvers<undefined>();
        const failing = { left: 0 };
        const told: unknown[] = [];
        let runs = 0;
        const real = nodeSql(':memory:');
        const engine = new AuthorityEngine({
          buildId: BUILD,
          database: databaseFor(setup),
          externalPollMs: 60_000,
          onError: (error) => {
            told.push(error);
          },
          operations: {
            [MODULE]: {
              late: async (): Promise<string> => {
                runs += 1;
                started.resolve(undefined);
                await gate.promise;
                try {
                  await setup.orm.insert(tasks).values({ id: 'late', title: 'written' });
                } catch (error) {
                  if (!catches) throw error;
                }
                return 'done';
              },
            },
          },
          programs: [
            {
              buildId: BUILD,
              component: 'components/session-fault',
              evaluate: (_props, $: RenderScope) => $.h('p', null, 'shown'),
              protocolVersion: PROTOCOL_VERSION,
              updaters: {},
              writable: [],
            },
          ],
          sql: {
            ...real,
            get: (query, ...parameters) => {
              if (failing.left > 0 && query.startsWith('SELECT * FROM sessions')) {
                failing.left -= 1;
                throw new Error('disk I/O error');
              }
              return real.get(query, ...parameters);
            },
          },
        });
        onTestFinished(async () => {
          failing.left = 0;
          await engine.close();
        });
        openedAtEnd(gate);
        const { sessionId } = await engine.login('alice');
        const call = {
          args: [],
          build: BUILD,
          module: MODULE,
          name: 'late',
          operationId: crypto.randomUUID(),
        };
        const first = outcome(engine.operate(sessionId, call));
        await settled(started.promise);
        // Only the read before the first write fails: the last look at the session, after it, works.
        failing.left = 1;
        gate.resolve(undefined);

        const answer = await settled(first);

        expect(answer).toMatchObject({ message: 'disk I/O error' });
        expect(answer).not.toMatchObject({ code: 'OPERATION_REJECTED' });
        await expect
          .poll(() => told.map((error) => (error as Error).message), { timeout: WAIT.answeredMs })
          .toContain('disk I/O error');

        const ids = () => setup.orm.select({ id: tasks.id }).from(tasks).orderBy(tasks.id);

        await expect(ids()).resolves.toStrictEqual([{ id: 'a' }]);

        const again = await settled(outcome(engine.operate(sessionId, call)));

        expect(again).toMatchObject({ deduplicated: false, result: 'done' });
        expect(runs).toBe(2);
        await expect(ids()).resolves.toStrictEqual([{ id: 'a' }, { id: 'late' }]);
      },
    );
  },
);
