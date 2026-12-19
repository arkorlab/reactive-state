import { describe, expect, it } from 'vitest';

import {
  emptyPartApplication,
  emptyPartCases,
  emptyPartRoundtrip,
} from '../support/empty-part-subscriptions.ts';
import { authority } from './helpers.ts';
import { withEngine } from './todo-app-database.ts';

describe('explicit empty parts retained by subscriptions', () => {
  it.each(emptyPartCases)('preserves $name across event-driven renders', async (test) => {
    const result = await withEngine(authority(), emptyPartApplication, async (engine) =>
      emptyPartRoundtrip(engine, test),
    );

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
