import { isDeepStrictEqual } from 'node:util';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { adaptedPlan, type PlanVariant } from '../src/compiler/boundary-plan-adapters.ts';
import type { BoundaryPlan } from '../src/compiler/boundary-plan.ts';
import { type BoundaryToPrint, choosePlansWith } from '../src/compiler/boundary-printing.ts';
import { openTypeScript } from '../src/compiler/index.ts';
import { removed } from './fixtures/application.ts';
import { measureDifferences } from './support/boundary-comparison.ts';
import {
  compiledInputs,
  corpusGroups,
  corpusId,
  type CorpusInput,
  corpusInputs,
} from './support/boundary-corpus.ts';
import { type BoundaryDescription, describeBoundary } from './support/boundary-description.ts';
import { boundaryMetrics, sameBoundary } from './support/boundary-metrics.ts';
import { describePlan } from './support/boundary-plan-description.ts';

/**
 * What is printed of a plan is the boundary the plan describes: today's plans, written as one plan
 * (`src/compiler/boundary-plan-adapters.ts`) and described without printing
 * (`support/boundary-plan-description.ts`). Of each input of the corpus
 * (`support/boundary-corpus.ts`), the compile prints today's plan
 * (`src/compiler/print-boundary.ts`), as the hook of `src/compiler/boundary-printing.ts` chooses
 * it; the plan is described then, while the compile still holds its syntax; and what it stands for
 * is the boundary the yardstick reads of what the compile wrote of it (`describeBoundary`): the
 * same (`sameBoundary`), and, where the names agree, the very description. Each variant of today
 * counts the inputs written, and those described alike.
 */

/** What the run made of one component's plan, as the compile made it. */
interface Planned {
  readonly variant: PlanVariant;
  /** What the plan, written as one, stands for: none where describing it threw. */
  readonly described?: BoundaryDescription;
  /** What describing it threw. */
  readonly failure?: string;
  /** What the plan stands for with each statement run in the unit the view or the host renders. */
  readonly unsplit?: BoundaryDescription;
}

/** `plan` with each statement run in the first unit, of a plan of more units than one. */
function unsplit(plan: BoundaryPlan): BoundaryPlan | undefined {
  if (plan.units.length < 2) return undefined;
  return { ...plan, owner: new Map([...plan.owner.keys()].map((statement) => [statement, 0])) };
}

/** What the run makes of `plan`, today's plan of `boundary`, which the compile prints. */
function plannedOf({ compiled, input }: BoundaryToPrint, plan: BoundaryPlan): Planned {
  const { variant } = adaptedPlan(compiled, input);
  try {
    const moved = unsplit(plan);
    return {
      described: describePlan(plan, compiled),
      variant,
      ...(moved && { unsplit: describePlan(moved, compiled) }),
    };
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'Error') throw error;
    return { failure: error.message, variant };
  }
}

/** How long the compiles of the corpus may take, in milliseconds. */
const TIMEOUT = 180_000;

/** What became of the inputs of one variant. */
interface Counts {
  /** Written as one plan. */
  adapted: number;
  /** Described as the very description the yardstick reads. */
  identical: number;
  /** Described as the same boundary, names aside. */
  same: number;
  /** Written, of outputs the yardstick cannot read (`compiler-boundaries-corpus.test.ts`). */
  gaps: number;
}

/** How many inputs' plans hold more units than one, each described again unsplit. */
const SPLIT = 184;

/** The counts of each variant, as this pull request leaves them. */
const COUNTS: Readonly<Record<PlanVariant, Counts>> = {
  'controlled fields': { adapted: 5, gaps: 0, identical: 5, same: 5 },
  'direct input': { adapted: 2, gaps: 0, identical: 2, same: 2 },
  disclosure: { adapted: 6, gaps: 0, identical: 6, same: 6 },
  'editor fields': { adapted: 3, gaps: 0, identical: 3, same: 3 },
  'field form': { adapted: 4, gaps: 0, identical: 4, same: 4 },
  'filtered list': { adapted: 5, gaps: 0, identical: 5, same: 5 },
  heading: { adapted: 32, gaps: 0, identical: 32, same: 32 },
  'independent controls': { adapted: 20, gaps: 0, identical: 20, same: 20 },
  'private heading': { adapted: 3, gaps: 0, identical: 3, same: 3 },
  'private tail': { adapted: 22, gaps: 0, identical: 22, same: 22 },
  'public plan': { adapted: 19, gaps: 0, identical: 19, same: 19 },
  regions: { adapted: 66, gaps: 0, identical: 66, same: 66 },
  subtree: { adapted: 172, gaps: 3, identical: 169, same: 169 },
  'subtree and regions': { adapted: 22, gaps: 0, identical: 22, same: 22 },
  'whole client': { adapted: 241, gaps: 0, identical: 241, same: 241 },
};

describe('today’s plans, written as one plan and described', () => {
  const inputs = corpusInputs();
  /** What the run made of each component's plan, by its id. */
  const made = new Map<string, Planned>();
  const counts = new Map<PlanVariant, Counts>();
  const mismatches: string[] = [];
  /** The inputs whose plan, its statements run in its first unit, the compile's boundary still is. */
  const insensitive: string[] = [];
  /** The inputs whose plan holds more units than one. */
  const split: string[] = [];
  let api: API;

  /** The counts of `variant`, made where none are. */
  function countsOf(variant: PlanVariant): Counts {
    let known = counts.get(variant);
    if (known === undefined) {
      known = { adapted: 0, gaps: 0, identical: 0, same: 0 };
      counts.set(variant, known);
    }
    return known;
  }

  /** What the yardstick reads of `input`'s outputs; none where it cannot read them. */
  function read(
    written: Parameters<typeof describeBoundary>[1],
    input: CorpusInput,
  ): BoundaryDescription | undefined {
    try {
      return describeBoundary(api, written, corpusId(input));
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'Error') throw error;
      return undefined;
    }
  }

  /** Compares what `input`'s plan stands for with what the yardstick reads of its outputs. */
  function compare(input: CorpusInput, planned: Planned, written: Parameters<typeof read>[0]) {
    const count = countsOf(planned.variant);
    count.adapted += 1;
    const wrote = read(written, input);
    if (wrote === undefined) {
      count.gaps += 1;
      return;
    }
    const { described } = planned;
    if (planned.unsplit !== undefined) {
      split.push(input.name);
      if (sameBoundary(wrote, planned.unsplit)) insensitive.push(input.name);
    }
    if (described !== undefined && sameBoundary(wrote, described)) {
      count.same += 1;
      if (isDeepStrictEqual(wrote, described)) count.identical += 1;
      return;
    }
    const measures =
      described === undefined
        ? [planned.failure ?? '']
        : measureDifferences(boundaryMetrics(wrote), boundaryMetrics(described));
    mismatches.push(
      [
        `${input.name} (${planned.variant}): ${measures.join('; ')}`,
        `  written: ${JSON.stringify(wrote)}`,
        `  planned: ${JSON.stringify(described)}`,
      ].join('\n'),
    );
  }

  beforeAll(async () => {
    api = openTypeScript();
    choosePlansWith((boundary, today) => {
      made.set(boundary.compiled.component.id, plannedOf(boundary, today));
      return today;
    });
    for (const group of corpusGroups(inputs)) {
      made.clear();
      const { app, refusals, written } = await compiledInputs(api, group);
      try {
        if (refusals.length > 0) {
          throw new Error(refusals.map((refusal) => refusal.message).join('\n'));
        }
        for (const input of group) {
          const planned = made.get(corpusId(input));
          if (planned === undefined) throw new Error(`The compile made no plan of ${input.name}.`);
          compare(input, planned, written);
        }
      } finally {
        await removed(app);
      }
    }
  }, TIMEOUT);

  afterAll(() => {
    choosePlansWith(undefined);
    api[Symbol.dispose]();
  });

  it('describes each plan it writes as the boundary the compile wrote of it', () => {
    expect(mismatches).toStrictEqual([]);
  });

  it('tells a plan whose private units’ statements run in their parent from what was written', () => {
    expect({ insensitive, split: split.length }).toStrictEqual({ insensitive: [], split: SPLIT });
  });

  it('counts, of each variant, the inputs written and those described alike', () => {
    expect(Object.fromEntries(counts)).toStrictEqual(COUNTS);
  });
});
