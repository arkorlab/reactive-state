import path from 'node:path';

import type { Node } from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { checkPlan } from '../src/compiler/boundary-legality.ts';
import type { BoundaryPlan } from '../src/compiler/boundary-plan.ts';
import { type BoundaryToPrint, choosePlansWith } from '../src/compiler/boundary-printing.ts';
import { MAX_REGIONS } from '../src/compiler/client-regions.ts';
import { openTypeScript } from '../src/compiler/index.ts';
import type * as Budgets from '../src/compiler/plan-boundary-budget.ts';
import { LIMITS, nodeCount, withinBudget } from '../src/compiler/plan-boundary-budget.ts';
import { reachedBy } from '../src/compiler/plan-boundary-claim.ts';
import { cutPlan } from '../src/compiler/plan-boundary-units.ts';
import { genericVerdict, type Verdict } from '../src/compiler/plan-boundary.ts';
import { application, compiledApp, removed, source } from './fixtures/application.ts';
import {
  chain,
  detail,
  markup,
  settings,
  type ShapeFiles,
  toggles,
} from './support/boundary-shapes.ts';

/**
 * How much the generic planner (`src/compiler/plan-boundary.ts`) does of a component, by counts and
 * never by time: of components a person would write of many alike parts
 * (`support/boundary-shapes.ts`), how many plans it checks (`checkPlan`), and how many nodes of the
 * syntax it reads, at a size and at twice it. Each grows about as the component does. And the bound
 * behind it (`withinBudget`): of a component that takes more, the planner draws no more cuts and
 * looks for no more runs, and the compile writes today's plan.
 */

vi.mock(import('../src/compiler/boundary-legality.ts'), { spy: true });
vi.mock(import('../src/compiler/plan-boundary-budget.ts'), { spy: true });
vi.mock(import('../src/compiler/plan-boundary-claim.ts'), { spy: true });
vi.mock(import('../src/compiler/plan-boundary-units.ts'), { spy: true });

/** What drawing the plan of a component took. */
interface Work {
  /** How many plans were checked. */
  readonly checks: number;
  /** How many times the kind of a node was read. */
  readonly reads: number;
  /** The plan drawn; none where the planner draws none. */
  readonly verdict: Verdict | undefined;
}

const TIMEOUT = 120_000;

/** The prototype whose accessor answers the kind of `node`. */
function kindOwner(node: Node): Node {
  let at: Node | null = node;
  while (at !== null && !Object.hasOwn(at, 'kind')) at = Object.getPrototypeOf(at) as Node | null;
  if (at === null) throw new Error('No prototype of a node answers its kind.');
  return at;
}

/** What `draw` does of the syntax `node` is of, and of the plans it draws. */
function worked(node: Node, draw: () => Verdict | undefined): Work {
  const owner = kindOwner(node);
  const kind = Object.getOwnPropertyDescriptor(owner, 'kind');
  if (kind?.get === undefined) throw new Error('No accessor answers the kind of a node.');
  let reads = 0;
  Object.defineProperty(owner, 'kind', {
    ...kind,
    get(this: Node) {
      reads += 1;
      return kind.get?.call(this) as unknown;
    },
  });
  vi.mocked(checkPlan).mockClear();
  let verdict: Verdict | undefined;
  try {
    verdict = draw();
  } finally {
    Object.defineProperty(owner, 'kind', kind);
  }
  const checks = vi.mocked(checkPlan).mock.calls.length;
  vi.mocked(checkPlan).mockClear();
  return { checks, reads, verdict };
}

describe('the work of drawing a boundary', () => {
  let api: API;
  let schema: string;

  beforeAll(async () => {
    api = openTypeScript();
    schema = await source('schema.ts');
  });

  afterAll(() => {
    choosePlansWith(undefined);
    api[Symbol.dispose]();
  });

  /**
   * What drawing the plan of the shape of `files` takes: within the budget of every component, or
   * of so many nodes as `limitOf` says of those its component holds.
   */
  async function workOf(files: ShapeFiles, limitOf?: (size: number) => number): Promise<Work> {
    const real = await vi.importActual<typeof Budgets>('../src/compiler/plan-boundary-budget.ts');
    const app = await application(files);
    let work: Work | undefined;
    const draw = ({ build, input }: BoundaryToPrint, today: BoundaryPlan): void => {
      const { declaration } = input.component;
      const limit = limitOf?.(nodeCount(declaration));
      vi.mocked(withinBudget).mockImplementation((drawn) => real.withinBudget(drawn, limit));
      vi.mocked(cutPlan).mockClear();
      vi.mocked(reachedBy).mockClear();
      work = worked(declaration, () => genericVerdict(input, build, today));
      vi.mocked(withinBudget).mockImplementation((drawn) => real.withinBudget(drawn));
    };
    choosePlansWith((boundary, today) => {
      if (boundary.input.component.id === 'components/shape') draw(boundary, today);
      return today;
    });
    try {
      compiledApp(app, api);
    } finally {
      choosePlansWith(undefined);
      await removed(app);
    }
    if (work === undefined) throw new Error('The compile drew no boundary of the shape.');
    return work;
  }

  const shapes = [
    { files: (size: number) => detail(size, schema), name: 'read-only columns of a row', size: 8 },
    { files: settings, name: 'rows of a switch', size: 20 },
    { files: markup, name: 'rows of an icon', size: 60 },
    { files: toggles, name: 'buttons of a state each', size: 60 },
  ];

  it.each(shapes)(
    'grows as the component does: $name',
    async ({ files, size }) => {
      const [half, whole] = [await workOf(files(size)), await workOf(files(size * 2))];

      expect([half.verdict?.refused, whole.verdict?.refused]).toStrictEqual([[], []]);
      expect(whole.checks).toBeLessThan(half.checks * 2.5);
      expect(whole.reads).toBeLessThan(half.reads * 2.5);
    },
    TIMEOUT,
  );

  it.each([
    { files: toggles(320), name: 'three hundred and twenty buttons' },
    { files: chain(300), name: 'a chain of three hundred states' },
  ])(
    'draws the plan of $name within the budget',
    async ({ files }) => {
      const { verdict } = await workOf(files);

      expect(verdict?.refused).toStrictEqual([]);
      expect(verdict?.taken).toBeLessThan(LIMITS.nodes);
    },
    TIMEOUT,
  );

  it(
    'draws no cut of more units than a plan may have',
    async () => {
      await workOf(toggles(MAX_REGIONS + 1));
      const units = vi.mocked(cutPlan).mock.calls.map(([, ranges]) => ranges.length);

      expect(units).not.toStrictEqual([]);
      expect(Math.max(...units)).toBeLessThanOrEqual(MAX_REGIONS);
    },
    TIMEOUT,
  );

  it('draws no cut past the budget', async () => {
    // The first cut drawn and checked, and nothing after it.
    const { checks, verdict } = await workOf(toggles(8), (size) => size * 2);

    expect(verdict).toBeUndefined();
    expect(checks).toBe(1);
    expect(cutPlan).toHaveBeenCalledTimes(1);
  });

  it('looks for no run of a private unit past the budget', async () => {
    const count = 30;
    const files = toggles(count, true);
    await workOf(files);
    const whole = vi.mocked(reachedBy).mock.calls.length;
    // The whole return drawn and checked, each state's three reads found, and a few runs read.
    const { verdict } = await workOf(files, (size) => size * 2 + count * 4);
    const spent = vi.mocked(reachedBy).mock.calls.length;

    expect(verdict).toBeUndefined();
    expect(whole).toBeGreaterThanOrEqual(count);
    expect(spent).toBeGreaterThan(0);
    expect(spent).toBeLessThan(count);
  });

  /** The client and the view a compile writes of the shape of `files`. */
  async function writtenOf(files: ShapeFiles): Promise<readonly (string | undefined)[]> {
    const app = await application(files);
    try {
      const { outputs } = compiledApp(app, api);
      const written = path.join(app.out, 'components/shape');
      return [outputs.get(`${written}.client.tsx`), outputs.get(`${written}.view.tsx`)];
    } finally {
      await removed(app);
    }
  }

  it('writes today’s plan of a component that takes more than the budget', async () => {
    const files = toggles(3);
    const chosen = await writtenOf(files);
    choosePlansWith((_, today) => today);
    const todays = await writtenOf(files);
    choosePlansWith(undefined);
    const real = await vi.importActual<typeof Budgets>('../src/compiler/plan-boundary-budget.ts');
    const limit = 1000;
    vi.mocked(withinBudget).mockImplementation((draw) => real.withinBudget(draw, limit));
    const spent = await writtenOf(files);
    vi.mocked(withinBudget).mockImplementation((draw) => real.withinBudget(draw));

    expect(chosen).not.toStrictEqual(todays);
    expect(spent).toStrictEqual(todays);
  });
});
