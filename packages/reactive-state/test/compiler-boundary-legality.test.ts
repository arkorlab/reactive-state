import type { Node } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  checkPlan,
  type LegalityCheck,
  type LegalityContext,
  type Violation,
} from '../src/compiler/boundary-legality.ts';
import { adaptedPlan, type PlanVariant } from '../src/compiler/boundary-plan-adapters.ts';
import type { BoundaryPlan } from '../src/compiler/boundary-plan.ts';
import { type BoundaryToPrint, choosePlansWith } from '../src/compiler/boundary-printing.ts';
import { openTypeScript } from '../src/compiler/index.ts';
import { byCodeUnits } from '../src/compiler/splice.ts';
import { removed } from './fixtures/application.ts';
import {
  compiledInputs,
  type CorpusInput,
  corpusGroups,
  corpusId,
  corpusInputs,
} from './support/boundary-corpus.ts';
import { type Mutation, MUTATIONS, ROWS } from './support/boundary-legality-mutations.ts';

/**
 * The checks of a plan's legality (`src/compiler/boundary-legality.ts`), calibrated on today's
 * plans: of each input of the corpus (`support/boundary-corpus.ts`), today's plan, written as one
 * plan and taken of the compile by the hook of `src/compiler/boundary-printing.ts`, of what the
 * build decides of the component as the generic planner is told it, passes every check; and each
 * mutation of a few of them (`support/boundary-legality-mutations.ts`), which breaks what one check
 * guards, is reported by that check and no other — of the corpus's plans, or of the mutations' own
 * inputs (`ROWS`), checked beside them and counted in no variant.
 */

/**
 * What the run made of one component's plan: its variant, what was found of it, and of each
 * mutation.
 */
interface Checked {
  readonly variant: PlanVariant;
  readonly found: readonly string[];
  /**
   * Of each mutation applied to it, by name, the checks that reported it; none where it applies
   * not.
   */
  readonly mutated: ReadonlyMap<string, readonly LegalityCheck[] | undefined>;
}

/** How `node` reads in its file, cut short. */
function textOf(node: Node | undefined, context: LegalityContext): string {
  if (node === undefined) return '';
  const { sourceFile } = context.component;
  const text = sourceFile.text.slice(node.getStart(sourceFile), node.end).replaceAll(/\s+/gu, ' ');
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

/** How a violation reads in a row. */
function described(violation: Violation, context: LegalityContext): string {
  const unit = violation.unit === undefined ? 'plan' : `unit ${String(violation.unit)}`;
  return `${violation.check}: ${unit}: ${textOf(violation.node, context)}: ${violation.reason}`;
}

/** The checks that report `plan`, each once, in order. */
function checksOf(plan: BoundaryPlan, context: LegalityContext): readonly LegalityCheck[] {
  return [...new Set(checkPlan(plan, context).map((violation) => violation.check))].toSorted(
    byCodeUnits,
  );
}

/** What the run makes of `plan`, today's of `boundary`: its violations, and each mutation's. */
function checkedOf({ build, compiled, input }: BoundaryToPrint, plan: BoundaryPlan): Checked {
  const { variant } = adaptedPlan(compiled, input);
  const context: LegalityContext = {
    ...build,
    component: compiled.component,
    packageReact: input.packageReact(),
    sides: compiled.sides,
  };
  const found = checkPlan(plan, context).map((violation) => described(violation, context));
  const name = compiled.component.id.replace(/^corpus\//u, '');
  const mutated = new Map<string, readonly LegalityCheck[] | undefined>();
  for (const mutation of MUTATIONS) {
    if (!mutation.inputs.includes(name)) continue;
    const broken = mutation.mutate(plan, context);
    mutated.set(mutation.name, broken && checksOf(broken.plan, broken.context));
  }
  return { found, mutated, variant };
}

/** The plans checked, of each variant: every plan the corpus's inputs are compiled to. */
const COUNTS: Readonly<Record<PlanVariant, number>> = {
  'controlled fields': 5,
  'direct input': 2,
  disclosure: 6,
  'editor fields': 3,
  'field form': 4,
  'filtered list': 5,
  heading: 32,
  'independent controls': 20,
  'private heading': 3,
  'private tail': 22,
  'public plan': 19,
  regions: 66,
  subtree: 172,
  'subtree and regions': 22,
  'whole client': 241,
};

/** How long the compiles of the corpus may take, in milliseconds. */
const TIMEOUT = 180_000;

describe('the legality of today’s plans', () => {
  const inputs = corpusInputs();
  /** What the run made of each component's plan, by its id. */
  const made = new Map<string, Checked>();
  const found: string[] = [];
  const counts = new Map<PlanVariant, number>();
  const mutations = new Map<string, Map<string, readonly LegalityCheck[] | undefined>>();
  let api: API;

  /** Compiles `group`, and takes what the run made of each input's plan: counted, of the corpus's. */
  async function checkGroup(group: readonly CorpusInput[], counted: boolean): Promise<void> {
    made.clear();
    const { app, refusals } = await compiledInputs(api, group);
    try {
      if (refusals.length > 0) {
        throw new Error(refusals.map((refusal) => refusal.message).join('\n'));
      }
      for (const input of group) {
        const checked = made.get(corpusId(input));
        if (checked === undefined) throw new Error(`The compile made no plan of ${input.name}.`);
        if (counted) counts.set(checked.variant, (counts.get(checked.variant) ?? 0) + 1);
        found.push(...checked.found.map((each) => `${input.name} (${checked.variant}): ${each}`));
        for (const [mutation, checks] of checked.mutated) {
          const rows =
            mutations.get(mutation) ?? new Map<string, readonly LegalityCheck[] | undefined>();
          rows.set(input.name, checks);
          mutations.set(mutation, rows);
        }
      }
    } finally {
      await removed(app);
    }
  }

  beforeAll(async () => {
    api = openTypeScript();
    choosePlansWith((boundary, today) => {
      made.set(boundary.compiled.component.id, checkedOf(boundary, today));
      return today;
    });
    for (const group of corpusGroups(inputs)) await checkGroup(group, true);
    await checkGroup(ROWS, false);
  }, TIMEOUT);

  afterAll(() => {
    choosePlansWith(undefined);
    api[Symbol.dispose]();
  });

  it('finds every plan of today legal', () => {
    expect(found).toStrictEqual([]);
  });

  it('counts the plans checked, of each variant', () => {
    expect(Object.fromEntries(counts)).toStrictEqual(COUNTS);
  });

  it.each(MUTATIONS.filter(({ also }) => also === undefined))(
    'reports $name by $check alone',
    (mutation: Mutation) => {
      const rows = mutations.get(mutation.name);

      expect(Object.fromEntries(rows ?? [])).toStrictEqual(
        Object.fromEntries(mutation.inputs.map((input) => [input, [mutation.check]])),
      );
    },
  );

  it.each(MUTATIONS.filter(({ also }) => also !== undefined))(
    'reports $name by $check and $also.0',
    (mutation: Mutation) => {
      const rows = mutations.get(mutation.name);
      const checks = [mutation.check, ...(mutation.also ?? [])].toSorted(byCodeUnits);

      expect(Object.fromEntries(rows ?? [])).toStrictEqual(
        Object.fromEntries(mutation.inputs.map((input) => [input, checks])),
      );
    },
  );
});
