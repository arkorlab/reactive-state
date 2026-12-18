import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import {
  application,
  type Application,
  compiledApp,
  removed,
  variant,
} from './fixtures/application.ts';
import {
  type Comparison,
  compareBoundaries,
  measureDifferences,
} from './support/boundary-comparison.ts';
import {
  type BoundaryDescription,
  describeBoundary,
  type WrittenOutputs,
} from './support/boundary-description.ts';
import {
  COMPARISONS,
  EDITS,
  renamedCopy,
  rendering,
  withCopy,
  withUnit,
} from './support/boundary-edits.ts';
import { plannerInputs } from './support/boundary-inputs.ts';
import { type BoundaryMetrics, boundaryMetrics, sameBoundary } from './support/boundary-metrics.ts';
import { recordedMetrics } from './support/boundary-record.ts';

/**
 * The yardstick of `compiler-boundaries.test.ts` held to the planners' own inputs: what the
 * boundary of one input of each path today's planners draw by costs, read of what the compile wrote
 * of it (`support/boundary-inputs.ts`) — the generic plan where one falls below today's on no count
 * (`emit-clients.ts`), as of `client-regions` and `read-only-heading`; which edits of a description
 * draw another boundary, and how the boundary of each of others compares with the original's
 * (`support/boundary-edits.ts`); and what the reader throws at a construct it does not know. A pull
 * request that changes a boundary records the planners' rows anew: run this suite with
 * `REACTIVE_BOUNDARIES_RECORD=1`.
 */

/** Whether the run writes each row of the planners as it is now. */
const RECORD = process.env['REACTIVE_BOUNDARIES_RECORD'] !== undefined;

/** What each planner's input costs, by the planner whose path today's planners draw it by. */
const PLANNER_ROWS: readonly {
  readonly planner: string;
  readonly suite: string;
  readonly metrics: BoundaryMetrics;
}[] = [
  {
    metrics: { extent: { count: 1 }, jsx: 1, props: { count: 0, whole: false }, states: 0 },
    planner: 'kept-subtree',
    suite: 'client-subtree',
  },
  {
    metrics: {
      extent: { open: 2, pinned: 1 },
      jsx: 5,
      props: { count: 0, whole: false },
      states: 0,
    },
    planner: 'client-regions',
    suite: 'client-regions',
  },
  {
    metrics: {
      extent: { count: 1, open: 1, pinned: 1 },
      jsx: 3,
      props: { count: 2, whole: false },
      states: 0,
    },
    planner: 'independent-controls',
    suite: 'independent-controls',
  },
  {
    metrics: {
      extent: { completed: 0, estimate: 0, title: 1 },
      jsx: 2,
      props: { count: 0, whole: false },
      states: 3,
    },
    planner: 'read-only-heading',
    suite: 'readonly-heading',
  },
  {
    metrics: {
      extent: { completed: 2, estimate: 0, title: 2 },
      jsx: 2,
      props: { count: 1, whole: true },
      states: 3,
    },
    planner: 'read-only-tail',
    suite: 'readonly-tail',
  },
  {
    metrics: {
      extent: { draft: 3, owner: 5, saved: 3 },
      jsx: 5,
      props: { count: 0, whole: false },
      states: 2,
    },
    planner: 'controlled-fields',
    suite: 'controlled-fields',
  },
  {
    metrics: {
      extent: { done: 3, open: 6, title: 3 },
      jsx: 6,
      props: { count: 1, whole: true },
      states: 2,
    },
    planner: 'editor-fields',
    suite: 'editor-fields',
  },
  {
    metrics: {
      extent: { count: 3, open: 2 },
      jsx: 5,
      props: { count: 0, whole: false },
      states: 1,
    },
    planner: 'local-disclosure',
    suite: 'local-disclosure',
  },
  {
    metrics: { extent: { all: 4, hide: 4 }, jsx: 4, props: { count: 0, whole: false }, states: 1 },
    planner: 'filtered-list',
    suite: 'filtered-list',
  },
  {
    metrics: {
      extent: { internalNote: 5, published: 5, title: 5 },
      jsx: 14,
      props: { count: 1, whole: true },
      states: 3,
    },
    planner: 'field-form-inputs',
    suite: 'field-form-inputs',
  },
  {
    metrics: { extent: { draft: 3 }, jsx: 3, props: { count: 1, whole: false }, states: 1 },
    planner: 'project-client-input',
    suite: 'projected-owner',
  },
  {
    metrics: { extent: { n: 2, open: 1 }, jsx: 5, props: { count: 0, whole: false }, states: 0 },
    planner: 'public-boundaries',
    suite: 'independent-controls',
  },
  {
    metrics: { extent: { a: 1, b: 1 }, jsx: 2, props: { count: 0, whole: false }, states: 0 },
    planner: 'fixed-slot-plan',
    suite: 'client-regions',
  },
  {
    metrics: { extent: { selected: 2 }, jsx: 2, props: { count: 0, whole: true }, states: 1 },
    planner: 'site-owner',
    suite: 'client-subtree',
  },
  {
    metrics: { extent: { count: 1 }, jsx: 1, props: { count: 1, whole: false }, states: 0 },
    planner: 'button-input',
    suite: 'single-button-inputs',
  },
  {
    metrics: {
      extent: { b: 1, fixedMarkup: 1 },
      jsx: 8,
      props: { count: 0, whole: false },
      states: 0,
    },
    planner: 'fixed-region-child',
    suite: 'fixed-region-child',
  },
  {
    metrics: {
      extent: { done: 2, title: 2 },
      jsx: 2,
      props: { count: 0, whole: false },
      states: 2,
    },
    planner: 'bound-input-pair',
    suite: 'direct-state-inputs',
  },
  {
    metrics: {
      extent: { active: 1, first: 1, last: 1, middle: 1, title: 1 },
      jsx: 1,
      props: { count: 1, whole: true },
      states: 1,
    },
    planner: 'native-local-states',
    suite: 'native-state',
  },
  {
    metrics: { extent: { open: 1, title: 1 }, jsx: 1, props: { count: 1, whole: true }, states: 1 },
    planner: 'constant-placement',
    suite: 'constant-placement',
  },
  {
    metrics: { extent: { n: 6, open: 6 }, jsx: 6, props: { count: 0, whole: true }, states: 0 },
    planner: 'whole-client',
    suite: 'independent-controls',
  },
];

/** Outputs edited to hold what the reader does not know, and what it says of each. */
const UNKNOWN = [
  {
    component: 'planners/count',
    file: 'planners/count.client.tsx',
    from: 'stateOf, useReactiveState }',
    thrown: 'an import of the framework the boundary reader does not know: useSomething',
    to: 'stateOf, useReactiveState, useSomething }',
  },
  {
    component: 'planners/editor',
    file: 'planners/editor.client.tsx',
    from: 'const { id } = part.props as { readonly id: string };',
    thrown: 'a use of `part` the boundary reader does not know: Object.keys(part)',
    to: 'const { id } = part.props as { readonly id: string };\n  void Object.keys(part);',
  },
  {
    component: 'planners/count',
    file: 'planners/count.client.tsx',
    from: '<ClientRegion input0={count} />',
    thrown: 'a use of `count` the boundary reader does not know: title={count}',
    to: '<ClientRegion input0={count} /><output title={count} />',
  },
  {
    component: 'planners/count',
    file: 'planners/count.client.tsx',
    from: 'function ClientRegion$2() {',
    thrown: 'a statement of a client the boundary reader does not know: const LIMIT = 3;',
    to: 'const LIMIT = 3;\n\nfunction ClientRegion$2() {',
  },
  {
    component: 'planners/count',
    file: 'planners/count.view.tsx',
    from: '<Client states={part.states} />',
    thrown: 'an attribute of a client the boundary reader does not know: slots={part.slots}',
    to: '<Client states={part.states} slots={part.slots} />',
  },
  {
    component: 'planners/count',
    file: 'elements.ts',
    from: '\n};',
    thrown:
      'a statement of the registrations the boundary reader does not know: registerProjectedElements(registry, {});',
    to: '\n};\nregisterProjectedElements(registry, {});',
  },
  {
    component: 'planners/count',
    file: 'planners/count.authority.mts',
    from: '    slots: {},',
    thrown: 'a member of a client part the boundary reader does not know: reads: {}',
    to: '    slots: {},\n    reads: {},',
  },
  {
    component: 'planners/panel',
    file: 'planners/panel.client.tsx',
    from: 'const [pinned, setPinned] = useState(false);',
    thrown: 'a state of no binding the boundary reader does not know: useState(false)',
    to: 'useState(false);',
  },
] as const;

/** A planner's path, of its suite, as a row or an input names it. */
function pathOf({ planner, suite }: { readonly planner: string; readonly suite: string }): string {
  return `${planner} (${suite})`;
}

/** Each unit of `description` that declares a state, with the states it declares of each kind. */
function declaring(description: BoundaryDescription) {
  return description.units.flatMap(({ locals, name, natives }) =>
    locals.length + natives.length === 0 ? [] : [{ locals, name, natives }],
  );
}

/** How `a` compares with `b` where `b` compares with `a` as each answer says. */
const MIRRORED: Readonly<Record<Comparison, Comparison>> = {
  better: 'worse',
  equal: 'equal',
  identical: 'identical',
  mixed: 'mixed',
  same: 'same',
  worse: 'better',
};

describe('the yardstick of client boundaries', () => {
  let api: API;
  let app: Application;
  let written: WrittenOutputs;
  let inputs: Awaited<ReturnType<typeof plannerInputs>>;

  beforeAll(async () => {
    api = openTypeScript();
    inputs = await plannerInputs();
    app = await application(
      Object.fromEntries(inputs.map(({ file, text }) => [`planners/${file}.reactive.tsx`, text])),
    );
    written = { outDir: app.out, outputs: compiledApp(app, api).outputs };
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await removed(app);
  });

  /** The description of `component`, of the compile of the application and the planners' inputs. */
  function described(component: string): BoundaryDescription {
    return describeBoundary(api, written, component);
  }

  /** The description of the input whose boundary the path of `planner` draws. */
  function plannerOf(planner: string): BoundaryDescription {
    return described(`planners/${inputs.find((input) => input.planner === planner)?.file ?? ''}`);
  }

  /** The read-only item of the application, of a heading and a paragraph: the edits' subject. */
  function readOnly(): BoundaryDescription {
    return described('components/todo-readonly');
  }

  it.runIf(RECORD)('writes each row as it is now', () => {
    const rows = inputs.map((input) =>
      recordedMetrics(input, boundaryMetrics(plannerOf(input.planner))),
    );
    process.stdout.write(rows.join(''));

    expect(rows).toHaveLength(inputs.length);
  });

  it.each(PLANNER_ROWS)('measures what $planner draws', ({ metrics, planner }) => {
    expect(boundaryMetrics(plannerOf(planner))).toStrictEqual(metrics);
  });

  it('reads a planner input of each path, of its suite', () => {
    expect(inputs.map((input) => pathOf(input))).toStrictEqual(
      PLANNER_ROWS.map((row) => pathOf(row)),
    );
  });

  it('draws the same boundary whatever units are named, in any order, tags spaced', () => {
    const original = readOnly();
    const names = new Map([
      ['ClientRegion$2', 'Second'],
      ['ClientRegion', 'First'],
      ['TodoReadOnly', 'Owner'],
    ]);
    const renamed = (name: string): string => names.get(name) ?? name;
    const units = original.units.map((each) => {
      return {
        ...each,
        name: renamed(each.name),
        renders: each.renders.map((name) => renamed(name)),
      };
    });
    const { view } = original;
    const other: BoundaryDescription = {
      ...original,
      units: units.toReversed(),
      view: view && {
        ...view,
        clients: view.clients.map((each) => ({ ...each, unit: renamed(each.unit) })),
        elements: view.elements.map((tag) => ` ${tag} `),
      },
    };

    expect(units.map(({ name }) => name)).toStrictEqual(['Owner', 'First', 'Second']);
    expect(sameBoundary(original, other)).toBe(true);
  });

  it.each(EDITS)('draws another boundary of $what', ({ edit }) => {
    const original = readOnly();

    expect(sameBoundary(original, edit(original))).toBe(false);
  });

  it('takes a JSX comment for no other boundary, and a prop the view shows for another', () => {
    expect(
      sameBoundary(plannerOf('field-form-inputs'), described('components/publication-settings')),
    ).toBe(true);
    expect(sameBoundary(plannerOf('read-only-heading'), readOnly())).toBe(false);
  });

  it.each(['planners/count', 'planners/notes', 'components/todo-readonly'])(
    'draws the same boundary of %s renamed everywhere',
    (component) => {
      const original = described(component);

      expect(sameBoundary(original, renamedCopy(original))).toBe(true);
    },
  );

  it('tells a child under a subscriber from one under its sibling that subscribes to none', () => {
    const base = withCopy(described('planners/count'), 'ClientRegion$2', 'Child');
    const under = rendering(base, { ClientRegion: ['Child'] });
    const beside = rendering(base, { ClientRegion$2: ['Child'] });

    expect(boundaryMetrics(under).extent).toStrictEqual({ count: 5, open: 2, open$Child: 2 });
    expect(boundaryMetrics(beside).extent).toStrictEqual({ count: 3, open: 4, open$Child: 2 });
    expect(sameBoundary(under, beside)).toBe(false);
  });

  it('tells a child two subscribers share from a child of each', () => {
    const copied = withCopy(described('planners/count'), 'ClientRegion', 'Second');
    const base = withCopy(copied, 'ClientRegion$2', 'Other');
    const counted = { Count: ['ClientRegion', 'Second'] };
    const shared = rendering(base, {
      ...counted,
      ClientRegion: ['ClientRegion$2'],
      Second: ['ClientRegion$2'],
    });
    const apart = rendering(base, {
      ...counted,
      ClientRegion: ['ClientRegion$2'],
      Second: ['Other'],
    });

    expect([boundaryMetrics(shared).extent, boundaryMetrics(apart).extent]).toStrictEqual([
      { count: 8, open: 2, open$Other: 2 },
      { count: 10, open: 2, open$Other: 2 },
    ]);
    expect(sameBoundary(shared, apart)).toBe(false);
  });

  it('ends at a unit that renders itself and at two that render each other, renamed', () => {
    const original = described('planners/count');
    const itself = rendering(original, { ClientRegion$2: ['ClientRegion$2'] });
    const mutual = rendering(original, {
      ClientRegion: ['ClientRegion$2'],
      ClientRegion$2: ['ClientRegion'],
    });

    expect(sameBoundary(itself, renamedCopy(itself))).toBe(true);
    expect(sameBoundary(mutual, renamedCopy(mutual))).toBe(true);
  });

  it('tells a unit that renders itself, or two that render each other, from one that does not', () => {
    const original = described('planners/count');
    const itself = rendering(original, { ClientRegion$2: ['ClientRegion$2'] });
    const oneWay = rendering(original, { ClientRegion: ['ClientRegion$2'] });
    const mutual = rendering(oneWay, { ClientRegion$2: ['ClientRegion'] });

    expect(sameBoundary(itself, original)).toBe(false);
    expect(sameBoundary(mutual, oneWay)).toBe(false);
  });

  it('names each state a unit declares by its binding, the framework’s apart from React’s', () => {
    expect(declaring(plannerOf('local-disclosure'))).toStrictEqual([
      { locals: ['open'], name: 'ClientRegion$2', natives: [] },
    ]);
    expect(declaring(plannerOf('native-local-states'))).toStrictEqual([
      { locals: [], name: 'Mixed', natives: ['first', 'middle', 'active', 'last'] },
    ]);
  });

  it('measures no two states of one name, which would share a measure', () => {
    const twice = withUnit(plannerOf('client-regions'), 'ClientRegion$2', (each) => {
      const natives = ['open'];
      return { ...each, natives };
    });

    expect(() => boundaryMetrics(twice)).toThrow(
      'planners/panel: two states are named open, and would share one measure.',
    );
  });

  it.each(COMPARISONS)('compares $what: $answer', ({ answer, edit }) => {
    const original = plannerOf('client-regions');
    const edited = edit(original);

    expect([
      compareBoundaries(original, edited),
      compareBoundaries(edited, original),
    ]).toStrictEqual([answer, MIRRORED[answer]]);
  });

  it('compares the boundaries drawn of near inputs, and words how their measures differ', () => {
    const whole = plannerOf('whole-client');
    const owners = plannerOf('public-boundaries');

    expect([
      compareBoundaries(
        described('components/publication-settings'),
        plannerOf('field-form-inputs'),
      ),
      compareBoundaries(readOnly(), plannerOf('read-only-heading')),
      compareBoundaries(whole, owners),
    ]).toStrictEqual(['same', 'equal', 'better']);
    expect(measureDifferences(boundaryMetrics(whole), boundaryMetrics(owners))).toStrictEqual([
      'props whole: true → false',
      'jsx 6 → 5',
      'extent n: 6 → 2',
      'extent open: 6 → 1',
    ]);
    expect(() => measureDifferences(boundaryMetrics(whole), boundaryMetrics(readOnly()))).toThrow(
      'The measures are of other states: n, open; completed, estimate, title.',
    );
  });

  it('reads past the check of the clients whose props the build selects', () => {
    const at = path.join(written.outDir, 'elements.ts');
    const check =
      'registerProjectedElements(elements, { clients: { "planners/count": client$planners$count }, modules: {} });';
    const outputs = new Map(written.outputs).set(
      at,
      `${written.outputs.get(at) ?? ''}\n${check}\n`,
    );

    expect(
      describeBoundary(api, { outDir: written.outDir, outputs }, 'planners/count'),
    ).toStrictEqual(described('planners/count'));
  });

  it.each(UNKNOWN)(
    'throws at what it does not know: $to',
    ({ component, file, from, thrown, to }) => {
      const at = path.join(written.outDir, file);
      const outputs = new Map(written.outputs).set(
        at,
        variant(written.outputs.get(at) ?? '', from, to),
      );

      expect(() => describeBoundary(api, { outDir: written.outDir, outputs }, component)).toThrow(
        `${at}: ${thrown}`,
      );
    },
  );
});
