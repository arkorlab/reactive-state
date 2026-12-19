import { describe, expect, it } from 'vitest';

import { itemsWithin } from '../../src/authority/items.ts';
import { clientOf, textOf } from '../support/frames.ts';
import { ENTRY_COMPONENT, entryApplication, fieldCases } from '../support/list-entry-fields.ts';
import { BUILD } from '../support/todo-app/build.ts';
import { authority } from './helpers.ts';
import { withEngine } from './todo-app-database.ts';

describe('own data fields of generated list entries', () => {
  it.each(fieldCases())('checks $name without accessor evaluation', ({ expected, make }) => {
    const { calls, each } = make();
    const messages: string[] = [];

    const checked = itemsWithin('rows', each, {}, (message) => {
      messages.push(message);
    });

    expect(checked?.map(({ item, key }) => ({ item, key }))).toStrictEqual(expected);
    expect(calls).toStrictEqual([]);
    expect(messages.length > 0).toBe(expected === undefined);
  });

  it('contains an invalid authority-initial list without losing the sibling', async () => {
    const fixture = entryApplication();
    await withEngine(authority(), fixture.options, async (engine) => {
      const { sessionId } = await engine.login('alice');
      const first = await engine.render(sessionId, {
        build: BUILD,
        component: ENTRY_COMPONENT,
        props: {},
      });

      expect(clientOf(first.tree, ENTRY_COMPONENT).part.sites ?? {}).toStrictEqual({});
      expect(textOf(first.tree)).toContain('kept sibling');
      expect(fixture.calls).toStrictEqual([]);
    });
  });
});
