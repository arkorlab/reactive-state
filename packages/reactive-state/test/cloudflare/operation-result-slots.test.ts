import { describe, expect, it } from 'vitest';

import { isCarriedJson, isJson } from '../../src/authority/canonical.ts';
import {
  commitsAfter,
  nativeResultText,
  operationResultCases,
  resultApplication,
  resultReceipts,
} from '../support/operation-result-slots.ts';
import { authority } from './helpers.ts';
import { withEngine } from './todo-app-database.ts';

describe('operation result own slots', () => {
  it.each(operationResultCases)('$name', async (test) => {
    const fixture = test.make();
    const before = Object.getOwnPropertyDescriptors(fixture.value);

    expect(nativeResultText(fixture.value)).toStrictEqual(fixture.native);

    fixture.calls.length = 0;

    expect(isCarriedJson(fixture.value)).toBe(fixture.valid !== false);
    expect(isJson(fixture.value)).toBe(fixture.strict ?? fixture.valid !== false);

    const application = resultApplication(fixture.value, fixture.commit === true);
    const receipts = await withEngine(authority(), application.options, resultReceipts);
    const kept = { ...receipts, runs: application.runs() };

    // An operation of the application's tables answers no revision of its own, whether it wrote a
    // row or not: a case that writes holds its result settled after the write, which the count of
    // commits tells.
    expect(kept.first).toMatchObject({
      committedRevision: null,
      deduplicated: false,
      result: fixture.expected,
    });
    expect(kept.again).toStrictEqual({ ...kept.first, deduplicated: true });
    expect([
      nativeResultText(kept.first.result),
      nativeResultText(kept.again.result),
    ]).toStrictEqual([nativeResultText(fixture.expected), nativeResultText(fixture.expected)]);
    expect({ stats: kept.stats, runs: kept.runs, calls: fixture.calls }).toMatchObject({
      stats: { commits: commitsAfter(fixture.commit === true), deduplicated: 1, operationRuns: 1 },
      runs: 1,
      calls: [],
    });
    expect(Object.getOwnPropertyDescriptors(fixture.value)).toStrictEqual(before);
  });
});
