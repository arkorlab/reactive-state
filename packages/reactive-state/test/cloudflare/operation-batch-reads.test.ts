import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';

import type { OperationCall } from '../../src/program.ts';
import { type AuthorityStub, json, valueOf } from './helpers.ts';
import { BATCH_MODULE, batched, ZC_MIGRATION, zcProgram } from './zero-config-fixture.ts';

/**
 * A server operation's batch of a read beside a write, of an application whose tables are in D1
 * and log their changes, in its Durable Object, run in workerd on Miniflare's D1, which is not
 * production's: a batch whose every statement D1 answered as of no row written leaves the
 * operation's own refusal as it is, and one that wrote a row leaves it a failure.
 */

const db = env.REACTIVE_D1;
/** How long a test's session lives. */
const LIFETIME_MS = 60_000;
const FORBIDDEN = { code: 'FORBIDDEN', ok: false, status: 403 };

/**
 * The call of the operation that reads the task `read` beside its write of the task `written`,
 * under an operation id of its own.
 */
function callOf(read: string, written: string): OperationCall {
  return {
    args: [json(read), json(written)],
    build: zcProgram.buildId,
    module: BATCH_MODULE,
    name: 'guarded',
    operationId: crypto.randomUUID(),
  };
}

/** The title the task `a` holds, read by the test alone. */
async function title(): Promise<unknown> {
  return db.prepare("SELECT title FROM zc_tasks WHERE id = 'a'").first('title');
}

/** The application's object, its table made by its own migration, of the task `a`. */
async function opened() {
  await db.exec(ZC_MIGRATION);
  await db.prepare("INSERT INTO zc_tasks VALUES ('a', 'Written')").run();
  const stub = env.APART.getByName(crypto.randomUUID()) as unknown as AuthorityStub;
  onTestFinished(async () => {
    await runInDurableObject(stub, async (_instance, state) => {
      await state.storage.deleteAlarm();
    });
  });
  const session = { expires: Date.now() + LIFETIME_MS, id: 'batch', user: 'alice' };
  return { session, stub };
}

describe('a server operation’s batch of a read beside a write, in a Durable Object', () => {
  beforeEach(async () => {
    batched.runs = 0;
    for (const table of ['zc_tasks', '_rs_changes', '_rs_meta']) {
      await db.exec(`DROP TABLE IF EXISTS ${table}`);
    }
  });

  it('answers its own refusal after a batch whose write wrote no row', async () => {
    const { session, stub } = await opened();

    const answer = await stub.operate(session, callOf('absent', 'absent'));
    const triggers = await db
      .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?")
      .bind('zc_tasks')
      .first('n');

    expect(answer).toMatchObject(FORBIDDEN);
    // The table logs its changes: the object made the log's triggers as it started.
    expect(triggers).toBeGreaterThan(0);
    await expect(title()).resolves.toBe('Written');
  });

  it('answers its own refusal after such a batch, though a call before it wrote a row', async () => {
    const { session, stub } = await opened();

    const wrote = valueOf(await stub.operate(session, callOf('a', 'a')));
    const answer = await stub.operate(session, callOf('absent', 'absent'));

    expect(wrote).toMatchObject({ result: 'retitled' });
    expect(answer).toMatchObject(FORBIDDEN);
    await expect(title()).resolves.toBe('Retitled');
  });

  it('runs the batch once of an operation sent twice, and answers its refusal again', async () => {
    const { session, stub } = await opened();
    const sent = callOf('absent', 'absent');

    const first = await stub.operate(session, sent);
    const again = await stub.operate(session, sent);

    expect(first).toMatchObject(FORBIDDEN);
    expect(again).toMatchObject(FORBIDDEN);
    expect(batched.runs).toBe(1);
  });

  it('answers a failure after a batch whose write wrote a row, and runs it once', async () => {
    const { session, stub } = await opened();
    const sent = callOf('absent', 'a');

    const first = await stub.operate(session, sent);
    const again = await stub.operate(session, sent);

    expect(first).toMatchObject({ code: 'OPERATION_FAILED', ok: false, status: 500 });
    expect(again).toMatchObject({ code: 'OPERATION_FAILED', ok: false, status: 500 });
    expect(batched.runs).toBe(1);
    await expect(title()).resolves.toBe('Retitled');
  });
});
