import { describe, expect, it } from 'vitest';

import { resultApplication } from '../support/operation-result-slots.ts';
import {
  checkReflectionFailure,
  checkSnapshotReceipts,
  operationSnapshotChecks,
  reflectionCases,
  snapshotCases,
  throwingResult,
} from '../support/operation-result-snapshots.ts';
import { authority } from './helpers.ts';
import { withEngine } from './todo-app-database.ts';

// eslint-disable-next-line vitest/require-hook -- This call registers the shared snapshot cases.
operationSnapshotChecks();

describe('actual Durable Object operation result snapshots', () => {
  it.each(snapshotCases)('$name', async ({ make }) => {
    expect.hasAssertions();

    const snapshot = make();
    const application = resultApplication(snapshot.value, snapshot.commit === true);
    await withEngine(authority(), application.options, async (engine) =>
      checkSnapshotReceipts(engine, snapshot, application.runs),
    );
  });

  describe.each([false, true])('first reflection trap after commit=%s', (commit) => {
    it.each(reflectionCases)('keeps the %s failure on a deduplicated resend', async (trap) => {
      expect.hasAssertions();

      const application = resultApplication(throwingResult(trap), commit);
      await withEngine(authority(), application.options, async (engine) =>
        checkReflectionFailure(engine, commit, application.runs),
      );
    });
  });
});
