import { describe, expect, it } from 'vitest';

import {
  emptyPartApplication,
  emptyPartCases,
  emptyPartRoundtrip,
} from './support/empty-part-subscriptions.ts';
import { opened } from './support/todo-app/engine.ts';

describe('explicit empty parts retained by subscriptions', () => {
  it.each(emptyPartCases)('preserves $name across event-driven renders', async (test) => {
    const result = await emptyPartRoundtrip(await opened(emptyPartApplication), test);

    expect(result.shown).toMatchObject({
      childSites: test.childSites,
      parentRefused: test.parentRefused,
    });
    expect(result.stableBeforeCommit).toBe(true);
    expect(result.dependsOnCommit).toBe(true);
    expect(result.after).toMatchObject({
      childSites: test.childSites,
      parentRefused: test.parentRefused,
    });
    expect(result.after.text).toContain('Changed subscription title');
  });
});
