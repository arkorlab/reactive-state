import { runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

import { AuthorityEngine } from '../../src/authority/engine.ts';
import { durableObjectSql } from '../../src/cloudflare/sql.ts';
import { DIRTIED_BY_ITS_ROW, headingsAroundWrite, REGISTRY } from '../support/followed-children.ts';
import { type BackEnd, type Registry, sharedChildrenCases } from '../support/shared-children.ts';
import { IDLE_POLL_MS } from '../support/todo-app/build.ts';
import { connected, db } from '../support/todo-app/db.ts';
import { followedBoard } from '../support/todo-app/twins.ts';
import { authority } from './helpers.ts';
import { fresh } from './todo-app-database.ts';

/**
 * Shared children in workerd (`support/shared-children.ts`), of the same cases as on Node: over the
 * test application's tables in the suite's D1, `REACTIVE_D1`, made anew for each test, which an
 * engine over a Durable Object's storage follows. Each authority of a case is an object of its own,
 * whose storage outlives an engine: a restart is another engine over it.
 */

const inWorkerd: BackEnd = {
  name: 'tables in D1 the authority follows, in workerd',
  store: followedBoard,
  within: async (body) => {
    // One database a test: a case of two authorities reads it from each.
    if (connected() === undefined) await fresh();
    await runInDurableObject(authority(), async (_instance, state) => {
      const engines: AuthorityEngine[] = [];
      const open = async (registry: Registry): Promise<AuthorityEngine> => {
        const engine = new AuthorityEngine({
          ...registry,
          database: db,
          externalPollMs: IDLE_POLL_MS,
          sql: durableObjectSql(state.storage),
        });
        engines.push(engine);
        // Each has read the log once before it is answered, as an engine of Node's has: the
        // first over a storage a commit of every table, one made again over it on from the place
        // the storage keeps.
        await engine.poke();
        return engine;
      };
      try {
        await body({
          engine: open,
          restarted: async (engine, registry) => {
            await engine.close();
            return open(registry);
          },
        });
      } finally {
        for (const engine of engines) await engine.close();
      }
    });
  },
};

// eslint-disable-next-line vitest/require-hook -- This call registers the cases over a followed D1.
sharedChildrenCases(inWorkerd);

describe('shared children over tables in D1 the authority follows, in workerd', () => {
  it('dirties a child by a followed write once the log is read, and no child that read other rows', async () => {
    const observed: unknown[] = [];
    await inWorkerd.within(async ({ engine }) => {
      observed.push(await headingsAroundWrite(await engine(REGISTRY)));
    });

    expect(observed).toStrictEqual([DIRTIED_BY_ITS_ROW]);
  });
});
