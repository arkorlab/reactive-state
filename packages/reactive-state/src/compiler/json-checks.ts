import type { Expression } from 'typescript/ast';

import { firstLine } from './bounded.ts';
import type { SideState } from './reads.ts';

/**
 * What the component pipeline refuses of what the authority sends as JSON: what the readings find of
 * it no JSON holds (`Readings.states`).
 */

/** Refuses what no JSON holds as what a state the authority starts is of. */
export function checkJson(state: SideState, input: Expression): void {
  const found = state.modules.readings.states.nonJsonIn(input, false);
  if (found !== undefined) {
    state.fail(
      `A state the authority starts is of \`${firstLine(found.at)}\` here, which ${found.why}: the authority sends a state's first value to the browser as JSON. Start it from \`null\`, or from what JSON holds.`,
      found.at,
    );
  }
}

/**
 * Refuses what no JSON holds as what a dynamic site's element is given, a reactive component's
 * props, which are JSON: but `undefined`, which JSON leaves out.
 */
export function checkSiteValue(state: SideState, value: Expression): void {
  const found = state.modules.readings.states.nonJsonIn(value, true);
  if (found !== undefined) {
    state.fail(
      `What a dynamic site's element is given is of \`${firstLine(found.at)}\` here, which ${found.why} — a reactive component is rendered with JSON props — so the page's first render would fail of it, and a view of it be refused. Give it a finite number, or \`null\`.`,
      value,
    );
  }
}
