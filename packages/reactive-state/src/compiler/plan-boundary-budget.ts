import type { Node } from 'typescript/ast';

import { readOnce } from './read-once.ts';

/**
 * How much the generic planner (`plan-boundary.ts`) may do for one component, counted in nodes of
 * the syntax and never in time, so that one component is drawn alike on every machine: each public
 * plan drawn, and each plan checked, costs the nodes of the component; each run that may be a
 * private unit's, the nodes it holds; the search for such runs, in a component of many, each read
 * it follows and each node of a run it compares; and each choice among them, the pairs of them it
 * compares. Each is taken before the work it pays for, so that past the bound (`LIMITS.nodes`) the
 * planner does no more of it, and the compile writes today's plan of the component
 * (`genericVerdict`). No component a person writes comes near it: it bounds what a component of a
 * shape nobody thought of costs a compile.
 */

/** The most nodes the planner reads for one component. */
export const LIMITS = { nodes: 5_000_000 } as const;

/** The work done for one component so far. */
export interface Budget {
  /** Takes `count` nodes of it: past the bound, the planner stops (`withinBudget`). */
  readonly take: (count: number) => void;
  /** How many nodes were taken. */
  readonly taken: () => number;
}

/** What stops the planner past the bound: caught by `withinBudget`, which no other error is. */
class SpentError extends Error {
  override readonly name = 'SpentError';
}

/** A budget of `limit` nodes. */
function budgetOf(limit: number): Budget {
  let taken = 0;
  return {
    take: (count) => {
      taken += count;
      if (taken > limit) throw new SpentError();
    },
    taken: () => taken,
  };
}

/** What `draw` answers of a budget of `limit` nodes: none where it takes more. */
export function withinBudget<Answer>(
  draw: (budget: Budget) => Answer,
  limit: number = LIMITS.nodes,
): Answer | undefined {
  try {
    return draw(budgetOf(limit));
  } catch (error) {
    if (error instanceof SpentError) return undefined;
    throw error;
  }
}

/** How many nodes `root` holds, itself counted. */
export const nodeCount = readOnce((root: Node): number => {
  let count = 0;
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    count += 1;
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
  return count;
});
