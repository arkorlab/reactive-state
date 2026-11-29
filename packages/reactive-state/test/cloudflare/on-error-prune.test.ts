import { runDurableObjectAlarm } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AuthorityStub } from './helpers.ts';
import { PRUNE_FAULT, PRUNE_MIGRATION, PRUNE_REPORT_TABLE } from './on-error-fixture.ts';

/**
 * The prune of an object's change log, which its alarm runs: a failure of it is told to the
 * application's `onError`, as the Node authority tells it, and the console is not written of it.
 */

const db = env.REACTIVE_D1;

describe('a prune of the change log that fails, in an object with an onError', () => {
  it('is told to the hook as a fault of the log, and not logged', async () => {
    for (const table of ['prune_tasks', '_rs_changes', '_rs_meta', PRUNE_REPORT_TABLE]) {
      await db.exec(`DROP TABLE IF EXISTS ${table}`);
    }
    await db.exec(`CREATE TABLE ${PRUNE_REPORT_TABLE} (kind TEXT, message TEXT)`);
    await db.exec(PRUNE_MIGRATION);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {
      // What the object says, asserted below.
    });
    onTestFinished(async () => {
      errors.mockRestore();
      await db.exec(`DROP TABLE IF EXISTS ${PRUNE_REPORT_TABLE}`);
    });
    const stub = env.PRUNE_REPORTING.getByName(crypto.randomUUID()) as unknown as AuthorityStub;
    await stub.stats();

    await runDurableObjectAlarm(stub);

    await vi.waitFor(async () => {
      const { results } = await db.prepare(`SELECT kind, message FROM ${PRUNE_REPORT_TABLE}`).all();

      expect(results).toStrictEqual([{ kind: 'log', message: PRUNE_FAULT }]);
    });

    expect(errors).not.toHaveBeenCalledWith(expect.stringContaining('Pruning the change log'));
  });
});
