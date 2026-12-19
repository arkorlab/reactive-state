import { isDeepStrictEqual } from 'node:util';

import { byCodeUnits } from '../../src/compiler/splice.ts';
import type { BoundaryDescription } from './boundary-description.ts';
import { type BoundaryMetrics, boundaryMetrics, sameBoundary } from './boundary-metrics.ts';

/**
 * How the boundary one description draws compares with another's (`compareBoundaries`), and the
 * words a report gives the difference of their measures (`measureDifferences`). The measures are
 * compared one by one, none weighed against another: the props that cross, whether a whole map of
 * them does, the states that cross, the client's JSX, and each state's extent, of the part's states
 * by key and of those a unit declares by binding — the measures of `boundary-metrics.ts`.
 */

/**
 * How `b` compares with `a`: `identical`, the same description, names included; `same`, the same
 * boundary (`sameBoundary`); `equal`, another boundary of equal measures; `better` or `worse`, at
 * most or at least `a` in every measure and less or more in one; `mixed`, less in one and more in
 * another.
 */
export type Comparison = 'better' | 'equal' | 'identical' | 'mixed' | 'same' | 'worse';

/** One measure of two descriptions: its name as a report words it, and its value of each. */
interface Measure {
  readonly name: string;
  readonly a: boolean | number;
  readonly b: boolean | number;
}

/**
 * The measures of `a` and `b`, paired. Two that measure other states throw: the states of one
 * component are measured alike by both, by the keys of its part and the bindings of its states.
 */
function paired(a: BoundaryMetrics, b: BoundaryMetrics): readonly Measure[] {
  const states = Object.keys(a.extent).toSorted(byCodeUnits);
  const others = Object.keys(b.extent).toSorted(byCodeUnits);
  if (!isDeepStrictEqual(states, others)) {
    throw new Error(
      `The measures are of other states: ${states.join(', ')}; ${others.join(', ')}.`,
    );
  }
  return [
    { a: a.props.count, b: b.props.count, name: 'props' },
    { a: a.props.whole, b: b.props.whole, name: 'props whole:' },
    { a: a.states, b: b.states, name: 'states' },
    { a: a.jsx, b: b.jsx, name: 'jsx' },
    ...states.map((state) => {
      const name = `extent ${state}:`;
      return { a: a.extent[state] ?? 0, b: b.extent[state] ?? 0, name };
    }),
  ];
}

/** How the boundary `b` describes compares with the one `a` describes. */
export function compareBoundaries(a: BoundaryDescription, b: BoundaryDescription): Comparison {
  if (isDeepStrictEqual(a, b)) return 'identical';
  if (sameBoundary(a, b)) return 'same';
  let less = false;
  let more = false;
  const measures = paired(boundaryMetrics(a), boundaryMetrics(b));
  for (const measure of measures) {
    const difference = Number(measure.b) - Number(measure.a);
    less ||= difference < 0;
    more ||= difference > 0;
  }
  if (less && more) return 'mixed';
  if (less) return 'better';
  return more ? 'worse' : 'equal';
}

/** Each measure `b` differs from `a` in, worded for a report: `props 3 → 1`, `extent count: 5 → 2`. */
export function measureDifferences(a: BoundaryMetrics, b: BoundaryMetrics): readonly string[] {
  return paired(a, b).flatMap((measure) =>
    measure.a === measure.b ? [] : [`${measure.name} ${String(measure.a)} → ${String(measure.b)}`],
  );
}
