import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { onTestFinished } from 'vitest';

import { AuthorityEngine } from '../../src/authority/engine.ts';
import type { Application } from '../../src/authority/model.ts';
import { durableObjectSql } from '../../src/cloudflare/sql.ts';
import { IDLE_POLL_MS } from '../support/todo-app/build.ts';
import { connect, follow, refuseSecond } from '../support/todo-app/db.ts';
import { application } from '../support/todo-app/programs.ts';
import { DDL, SEED, TABLES } from '../support/todo-app/schema.ts';

/**
 * The test application's database in workerd, the twin of its Node one (`database.ts` beside its
 * schema): the suite's D1, `REACTIVE_D1`, its tables, log and seed dropped and made anew for each
 * test — the seed before the log, which tells no row of it — and connected until the test ends, so
 * that the application's Drizzle and its bound rows read and write it; one a test, as on Node.
 * Storage outlives a test within its file, and other files' tests use the same D1 of tables of
 * their own. And an engine of the test application over a Durable Object's storage, of that D1,
 * the twin of Node's `opened()` (`withEngine`).
 */

/** The tables dropped: the application's, and the log's own, which `follow.captureSql()` makes. */
const DROPPED: readonly string[] = [...TABLES, '_rs_changes', '_rs_meta'];

/** `REACTIVE_D1`, of the test application's tables, log and seed alone, made anew and connected. */
export async function fresh(): Promise<D1Database> {
  refuseSecond();
  const binding = env.REACTIVE_D1;
  onTestFinished(() => {
    connect(undefined);
  });
  for (const name of DROPPED) {
    await binding.exec(`DROP TABLE IF EXISTS ${name}`);
  }
  const statements = [...DDL, ...SEED, ...follow.captureSql()];
  await binding.batch(statements.map((statement) => binding.prepare(statement)));
  connect(binding);
  return binding;
}

/**
 * What `body` answers of an engine of the test application — `options` over it, as Node's
 * `opened(options)` takes them — over the storage of the Durable Object `stub` names, of the
 * suite's D1 made anew for the test (`fresh`). As an engine of Node's, it reads the log when the
 * test says so (`poke()`) or when it reads it itself, after an operation, and has read it once
 * before it is answered: the first read over a storage that kept no place in the log is a commit
 * of every table. It is closed once `body` is done, inside the object, where its storage is.
 */
export async function withEngine<R>(
  stub: DurableObjectStub,
  options: Partial<Application>,
  body: (engine: AuthorityEngine) => Promise<R>,
): Promise<R> {
  await fresh();
  return runInDurableObject(stub, async (_instance, state) => {
    const engine = new AuthorityEngine({
      ...application,
      externalPollMs: IDLE_POLL_MS,
      ...options,
      sql: durableObjectSql(state.storage),
    });
    try {
      await engine.poke();
      return await body(engine);
    } finally {
      await engine.close();
    }
  });
}
