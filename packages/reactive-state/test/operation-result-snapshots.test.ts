import { describe, expect, it } from 'vitest';

import { resultApplication } from './support/operation-result-slots.ts';
import {
  checkReflectionFailure,
  checkSnapshotReceipts,
  operationSnapshotChecks,
  reflectionCases,
  snapshotCases,
  throwingResult,
} from './support/operation-result-snapshots.ts';
import { opened } from './support/todo-app/engine.ts';

// eslint-disable-next-line vitest/require-hook -- This call registers the shared snapshot cases.
operationSnapshotChecks();

describe('actual Node operation result snapshots', () => {
  it.each(snapshotCases)('$name', async ({ make }) => {
    expect.hasAssertions();

    const snapshot = make();
    const application = resultApplication(snapshot.value, snapshot.commit === true);
    await checkSnapshotReceipts(await opened(application.options), snapshot, application.runs);
  });

  describe.each([false, true])('first reflection trap after commit=%s', (commit) => {
    it.each(reflectionCases)('keeps the %s failure on a deduplicated resend', async (trap) => {
      expect.hasAssertions();

      const application = resultApplication(throwingResult(trap), commit);
      await checkReflectionFailure(await opened(application.options), commit, application.runs);
    });
  });
});
