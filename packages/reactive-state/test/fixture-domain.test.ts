import { describe, expect, it } from 'vitest';

import {
  appendPanels,
  initialPanelsFor,
  MAX_PANELS,
  movePanelBy,
  removePanel,
  replacePanelTodo,
  type TodoPanel,
} from '../../../fixtures/next-project-todo/src/domain/todo-panels.ts';

/**
 * The project fixture's panels, as its domain module changes them, which its workspace's hook
 * updates its local state with: pure, so that React may run an update of them twice, never
 * changing the panels they are given — each frozen here, which a change would throw at — with the
 * application's own limit of four, and a panel's id once.
 */

/** Panels of `pairs`, each its panel's id and its to-do, frozen. */
function panels(...pairs: readonly (readonly [string, string])[]): readonly TodoPanel[] {
  return Object.freeze(pairs.map(([panelId, todoId]) => Object.freeze({ panelId, todoId })));
}

/** The ids of `open`, in order. */
function idsOf(open: readonly TodoPanel[]): readonly string[] {
  return open.map(({ panelId }) => panelId);
}

describe('the fixture’s panels', () => {
  it('open with the panel of the to-do the address selects, or none', () => {
    expect(initialPanelsFor('t1')).toStrictEqual([{ panelId: 'initial:t1', todoId: 't1' }]);
    expect(initialPanelsFor('')).toStrictEqual([]);
  });

  it('add the same panels to the same panels alike, however often, leaving them as they were', () => {
    const before = panels(['A', 't1']);
    const candidates = panels(['B', 't1'], ['C', 't2']);

    const once = appendPanels(before, candidates);
    const twice = appendPanels(before, candidates);

    expect(once).toStrictEqual(twice);
    expect(idsOf(once)).toStrictEqual(['A', 'B', 'C']);
    expect(before).toStrictEqual([{ panelId: 'A', todoId: 't1' }]);
  });

  it('open no more than four, the first of several where one is left', () => {
    const three = panels(['A', 't1'], ['B', 't1'], ['C', 't2']);
    const four = appendPanels(three, panels(['D', 't1'], ['E', 't2']));

    expect(MAX_PANELS).toBe(4);
    expect(idsOf(four)).toStrictEqual(['A', 'B', 'C', 'D']);
    expect(appendPanels(four, panels(['F', 't2']))).toBe(four);
  });

  it('open a to-do another panel shows, and never a panel’s id twice', () => {
    const open = panels(['A', 't1']);

    expect(appendPanels(open, panels(['B', 't1']))).toStrictEqual([
      { panelId: 'A', todoId: 't1' },
      { panelId: 'B', todoId: 't1' },
    ]);
    expect(appendPanels(open, panels(['A', 't2']))).toBe(open);
  });

  it('close, move and switch a panel by its id, and leave the panels as they are for an id they have not', () => {
    const open = panels(['A', 't1'], ['B', 't2']);

    expect(removePanel(open, 'A')).toStrictEqual([{ panelId: 'B', todoId: 't2' }]);
    expect(removePanel(open, 'Z')).toBe(open);
    expect(idsOf(movePanelBy(open, 'A', 1))).toStrictEqual(['B', 'A']);
    expect(movePanelBy(open, 'A', -1)).toBe(open);
    expect(replacePanelTodo(open, 'A', 't2')).toStrictEqual([
      { panelId: 'A', todoId: 't2' },
      { panelId: 'B', todoId: 't2' },
    ]);
    expect(replacePanelTodo(open, 'Z', 't2')).toBe(open);
    expect(idsOf(open)).toStrictEqual(['A', 'B']);
  });
});
