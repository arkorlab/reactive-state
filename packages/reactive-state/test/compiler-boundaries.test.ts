import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { compileApp, openTypeScript } from '../src/compiler/index.ts';
import { byCodeUnits } from '../src/compiler/splice.ts';
import {
  type BoundaryDescription,
  type ClientUnit,
  describeBoundary,
  type Given,
  type PartContents,
  type ViewDescription,
  type WrittenOutputs,
} from './support/boundary-description.ts';
import { type BoundaryMetrics, boundaryMetrics } from './support/boundary-metrics.ts';
import { recordedRow } from './support/boundary-record.ts';

/**
 * The boundary each client of the fixtures is drawn at, described of what the compile wrote
 * (`support/boundary-description.ts`) and measured: the yardstick a planner that draws boundaries
 * otherwise is held to (`compiler-boundaries-yardstick.test.ts` holds it to the planners' inputs).
 * A pull request that changes a boundary records the rows anew: run this suite with
 * `REACTIVE_BOUNDARIES_RECORD=1`, and it writes each row as it is now.
 */

const FIXTURES = fileURLToPath(new URL('../../../fixtures/', import.meta.url));

/** Each fixture, compiled as its `compile` script compiles it. */
const COMPILES = [
  { app: 'src/app', fixture: 'next-project-todo', share: true, src: 'src' },
  { app: 'app', fixture: 'next-reactive-state', share: true, src: 'reactive' },
  { app: 'src/app', fixture: 'next-reactive-d1', share: false, src: 'src' },
  { app: 'src/app', fixture: 'next-reactive-drizzle', share: false, src: 'src' },
] as const;

/** What a view or the host hands a client, as the rows name it. */
const STATES: Given = { props: [], slots: false, states: true };
const PROPS_AND_STATES: Given = { props: 'all', slots: false, states: true };
const WHOLE: Given = { props: 'all', slots: true, states: true };

/** A description as a row writes it: of a view, a host or a direct input it names none, none. */
function boundary(
  fields: Omit<BoundaryDescription, 'direct' | 'host' | 'view'> & Partial<BoundaryDescription>,
): BoundaryDescription {
  return { direct: undefined, host: undefined, view: undefined, ...fields };
}

/** A unit as a row writes it: of what it names none, it has none. */
function unit(name: string, fields: Partial<Omit<ClientUnit, 'name'>> = {}): ClientUnit {
  return {
    elements: [],
    exported: undefined,
    locals: [],
    natives: [],
    props: [],
    receives: [],
    renders: [],
    resolves: [],
    sites: [],
    slots: [],
    subscribes: [],
    ...fields,
    name,
  };
}

/** A part as a row writes it. */
function part(fields: Partial<PartContents> = {}): PartContents {
  return { props: [], sites: [], slots: [], states: [], ...fields };
}

/** A view as a row writes it. */
function view(
  fields: Partial<ViewDescription> & Pick<ViewDescription, 'clients'>,
): ViewDescription {
  return { elements: [], props: [], slots: [], ...fields };
}

/** Whether the run writes each row as it is now, for a pull request to record them anew. */
const RECORD = process.env['REACTIVE_BOUNDARIES_RECORD'] !== undefined;

interface Row {
  readonly description: BoundaryDescription;
  readonly metrics: BoundaryMetrics;
}

const PROJECT_TODO: readonly Row[] = [
  {
    description: boundary({
      component: 'components/member-editor',
      entry: 'view',
      part: part({ props: ['id'], states: ['canEdit'] }),
      units: [
        unit('MemberEditor', {
          elements: ['Checkbox'],
          exported: 'default',
          receives: ['states'],
          subscribes: ['canEdit'],
        }),
      ],
      view: view({
        clients: [{ given: STATES, unit: 'MemberEditor' }],
        elements: ['label'],
        props: ['id'],
      }),
    }),
    metrics: { extent: { canEdit: 1 }, jsx: 1, props: { count: 0, whole: false }, states: 1 },
  },
  {
    description: boundary({
      component: 'components/own-project-note',
      direct: 'states',
      entry: 'client',
      host: STATES,
      part: part({ states: ['memo', 'noteUser'] }),
      units: [
        unit('OwnProjectNote', {
          elements: ['section', 'h3'],
          exported: 'default',
          receives: ['states'],
          renders: ['ControlledFields'],
          resolves: ['memo'],
          subscribes: ['noteUser'],
        }),
        unit('ControlledFields', {
          elements: ['TextInput', 'label', 'textarea'],
          natives: ['draft'],
          receives: ['element', 'input:memo'],
          subscribes: ['memo'],
        }),
      ],
    }),
    metrics: {
      extent: { draft: 3, memo: 3, noteUser: 5 },
      jsx: 5,
      props: { count: 0, whole: false },
      states: 2,
    },
  },
  {
    description: boundary({
      component: 'components/project-workspace',
      entry: 'view',
      part: part({
        props: ['choices'],
        sites: ['d0', 'd1'],
        slots: ['s0'],
        states: ['useTodoFilter#0.filter', 'useTodoPanels#0.panels'],
      }),
      units: [
        unit('ProjectWorkspace', {
          elements: [
            'Disclosure',
            'WorkspaceControls',
            'label',
            'textarea',
            'PanelControls',
            'Suspense',
            'p',
            'div',
            'PanelCard',
            'p',
          ],
          exported: 'default',
          natives: ['workspaceMemo'],
          props: ['choices'],
          receives: ['props', 'slots', 'states'],
          sites: ['d0', 'd1'],
          slots: ['s0'],
          subscribes: ['useTodoFilter#0.filter', 'useTodoPanels#0.panels'],
        }),
      ],
      view: view({ clients: [{ given: WHOLE, unit: 'ProjectWorkspace' }], elements: ['section'] }),
    }),
    metrics: {
      extent: { 'useTodoFilter#0.filter': 10, 'useTodoPanels#0.panels': 10, workspaceMemo: 10 },
      jsx: 10,
      props: { count: 1, whole: true },
      states: 2,
    },
  },
  {
    description: boundary({
      component: 'components/publication-settings',
      entry: 'view',
      part: part({ props: ['projectId'], states: ['title', 'published', 'internalNote'] }),
      units: [
        unit('PublicationSettings', {
          elements: ['p', 'form', 'button', 'form', 'button', 'p', 'a', 'p', 'a'],
          exported: 'default',
          props: ['projectId'],
          receives: ['props', 'states'],
          renders: ['PublicationFields'],
        }),
        unit('PublicationFields', {
          elements: ['label', 'TextInput', 'label', 'TextInput', 'p'],
          receives: ['render', 'states'],
          subscribes: ['title', 'published', 'internalNote'],
        }),
      ],
      view: view({
        clients: [{ given: PROPS_AND_STATES, unit: 'PublicationSettings' }],
        elements: ['section', 'h2'],
      }),
    }),
    metrics: {
      extent: { internalNote: 5, published: 5, title: 5 },
      jsx: 14,
      props: { count: 1, whole: true },
      states: 3,
    },
  },
  {
    description: boundary({
      component: 'components/todo-editor',
      entry: 'view',
      part: part({ slots: ['s0'], states: ['title', 'completed', 'useEstimate#0.estimate'] }),
      units: [
        unit('TodoEditor', {
          elements: [
            'TextInput',
            'Checkbox',
            'p',
            'label',
            'select',
            'option',
            'option',
            'button',
            'button',
            'label',
            'textarea',
          ],
          exported: 'default',
          natives: ['step', 'expanded', 'draft'],
          receives: ['states'],
          subscribes: ['title', 'completed', 'useEstimate#0.estimate'],
        }),
      ],
      view: view({
        clients: [{ given: STATES, unit: 'TodoEditor' }],
        elements: ['section'],
        slots: ['s0'],
      }),
    }),
    metrics: {
      extent: {
        completed: 11,
        draft: 11,
        expanded: 11,
        step: 11,
        title: 11,
        'useEstimate#0.estimate': 11,
      },
      jsx: 11,
      props: { count: 0, whole: false },
      states: 3,
    },
  },
  {
    description: boundary({
      component: 'components/todo-readonly',
      entry: 'view',
      part: part({ states: ['title', 'completed', 'estimate'] }),
      units: [
        unit('TodoReadOnly', {
          elements: ['p'],
          exported: 'default',
          receives: ['states'],
          renders: ['ClientRegion', 'ClientRegion$2'],
          resolves: ['title', 'completed', 'estimate'],
        }),
        unit('ClientRegion', {
          elements: ['h3'],
          receives: ['input:title'],
          subscribes: ['title'],
        }),
        unit('ClientRegion$2', {
          receives: ['input:completed', 'input:estimate'],
          subscribes: ['completed', 'estimate'],
        }),
      ],
      view: view({
        clients: [{ given: STATES, unit: 'TodoReadOnly' }],
        elements: ['section', 'p'],
      }),
    }),
    metrics: {
      extent: { completed: 0, estimate: 0, title: 1 },
      jsx: 2,
      props: { count: 0, whole: false },
      states: 3,
    },
  },
  {
    description: boundary({
      component: 'components/todo-row',
      direct: 'props-and-states',
      entry: 'client',
      host: PROPS_AND_STATES,
      part: part({
        props: ['projectId', 'id', 'filter'],
        states: ['title', 'completed', 'estimate'],
      }),
      units: [
        unit('TodoRow', {
          elements: ['li', 'Link'],
          exported: 'default',
          props: ['projectId', 'id', 'filter'],
          receives: ['props', 'states'],
          subscribes: ['title', 'completed', 'estimate'],
        }),
      ],
    }),
    metrics: {
      extent: { completed: 2, estimate: 2, title: 2 },
      jsx: 2,
      props: { count: 3, whole: true },
      states: 3,
    },
  },
];

const REACTIVE_STATE: readonly Row[] = [
  {
    description: boundary({
      component: 'counter',
      entry: 'view',
      part: part({ states: ['count'] }),
      units: [
        unit('Counter', {
          exported: 'default',
          receives: ['states'],
          renders: ['BoundCounter', 'LocalDisclosure'],
          resolves: ['count'],
        }),
        unit('BoundCounter', {
          elements: ['output', 'div', 'button', 'button', 'button'],
          receives: ['input:count'],
          subscribes: ['count'],
        }),
        unit('LocalDisclosure', { elements: ['button', 'p'], locals: ['expanded'] }),
      ],
      view: view({
        clients: [{ given: STATES, unit: 'Counter' }],
        elements: ['section', 'p', 'h2'],
      }),
    }),
    metrics: {
      extent: { count: 5, expanded: 2 },
      jsx: 7,
      props: { count: 0, whole: false },
      states: 1,
    },
  },
  {
    description: boundary({
      component: 'counter-access',
      entry: 'view',
      part: part({ states: ['bob'] }),
      units: [
        unit('CounterAccess', {
          elements: ['Checkbox'],
          exported: 'default',
          receives: ['states'],
          subscribes: ['bob'],
        }),
      ],
      view: view({ clients: [{ given: STATES, unit: 'CounterAccess' }], elements: ['label'] }),
    }),
    metrics: { extent: { bob: 1 }, jsx: 1, props: { count: 0, whole: false }, states: 1 },
  },
  {
    description: boundary({
      component: 'todo-editor',
      direct: 'props-and-states',
      entry: 'client',
      host: PROPS_AND_STATES,
      part: part({ props: ['id'], states: ['title', 'completed'] }),
      units: [
        unit('TodoEditor', {
          elements: ['section', 'button', 'p'],
          exported: 'default',
          locals: ['expanded'],
          props: ['id'],
          receives: ['props', 'states'],
          renders: ['EditorFields'],
        }),
        unit('EditorFields', {
          elements: ['TextInput', 'Checkbox', 'p'],
          receives: ['element', 'element', 'states'],
          subscribes: ['title', 'completed'],
        }),
      ],
    }),
    metrics: {
      extent: { completed: 3, expanded: 6, title: 3 },
      jsx: 6,
      props: { count: 1, whole: true },
      states: 2,
    },
  },
];

/** `next-reactive-d1`'s and `next-reactive-drizzle`'s, alike. */
const TASKS: readonly Row[] = [
  {
    description: boundary({
      component: 'reactive/task-filter',
      entry: 'view',
      part: part({ states: ['all'] }),
      units: [
        unit('TaskFilter', {
          exported: 'default',
          receives: ['states'],
          renders: ['FilterControls'],
          subscribes: ['all'],
        }),
        unit('FilterControls', {
          elements: ['label', 'input', 'ul', 'li'],
          locals: ['hideDone'],
          receives: ['value:all'],
        }),
      ],
      view: view({ clients: [{ given: STATES, unit: 'TaskFilter' }], elements: ['section'] }),
    }),
    metrics: {
      extent: { all: 4, hideDone: 4 },
      jsx: 4,
      props: { count: 0, whole: false },
      states: 1,
    },
  },
  {
    description: boundary({
      component: 'reactive/task-title',
      direct: 'states',
      entry: 'client',
      host: STATES,
      part: part({ states: ['done', 'title'] }),
      units: [
        unit('TaskTitle', {
          elements: ['input', 'input'],
          exported: 'default',
          receives: ['states'],
          subscribes: ['done', 'title'],
        }),
      ],
    }),
    metrics: {
      extent: { done: 2, title: 2 },
      jsx: 2,
      props: { count: 0, whole: false },
      states: 2,
    },
  },
];

const FIXTURE_ROWS = [
  ...PROJECT_TODO.map((row) => ({ ...row, fixture: 'next-project-todo' })),
  ...REACTIVE_STATE.map((row) => ({ ...row, fixture: 'next-reactive-state' })),
  ...TASKS.map((row) => ({ ...row, fixture: 'next-reactive-d1' })),
  ...TASKS.map((row) => ({ ...row, fixture: 'next-reactive-drizzle' })),
];

describe('the client boundaries the compile draws', () => {
  let api: API;
  const written = new Map<string, WrittenOutputs>();

  beforeAll(() => {
    api = openTypeScript();
    for (const { fixture, share, src, ...at } of COMPILES) {
      const root = path.join(FIXTURES, fixture);
      const outDir = path.join(root, '.reactive');
      const { outputs } = compileApp({
        api,
        appDir: path.join(root, at.app),
        outDir,
        shells: false,
        srcDir: path.join(root, src),
        ...(!share && { share }),
      });
      written.set(fixture, { outDir, outputs });
    }
  });

  afterAll(() => {
    api[Symbol.dispose]();
  });

  /** What the compile of `fixture` wrote. */
  function writtenOf(fixture: string): WrittenOutputs {
    const outputs = written.get(fixture);
    if (outputs === undefined) throw new Error(`No compile of ${fixture}.`);
    return outputs;
  }

  /** Each component of `fixture` with a client part, by its id. */
  function clientsOf(fixture: string): readonly string[] {
    const { outDir, outputs } = writtenOf(fixture);
    return [...outputs.keys()]
      .filter((file) => file.endsWith('.client.tsx'))
      .map((file) => path.relative(outDir, file).replace(/\.client\.tsx$/u, ''))
      .toSorted(byCodeUnits);
  }

  it.runIf(RECORD)('writes each row as it is now', () => {
    const rows = COMPILES.flatMap(({ fixture }) => {
      return [
        `// ${fixture}\n`,
        ...clientsOf(fixture).map((id) => {
          const description = describeBoundary(api, writtenOf(fixture), id);
          return recordedRow(description, boundaryMetrics(description));
        }),
      ];
    });
    process.stdout.write(rows.join(''));

    expect(rows.length).toBeGreaterThan(COMPILES.length);
  });

  it.each(FIXTURE_ROWS)('$fixture: $description.component', ({ description, fixture, metrics }) => {
    const described = describeBoundary(api, writtenOf(fixture), description.component);

    expect(described).toStrictEqual(description);
    expect(boundaryMetrics(described)).toStrictEqual(metrics);
  });

  it('describes every client of the fixtures', () => {
    const described = COMPILES.flatMap(({ fixture }) =>
      clientsOf(fixture).map((id) => `${fixture}: ${id}`),
    );

    expect(described).toStrictEqual(
      FIXTURE_ROWS.map(({ description, fixture }) => `${fixture}: ${description.component}`),
    );
  });
});
