import { writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  isJsxElement,
  isJsxExpression,
  isJsxFragment,
  isJsxSelfClosingElement,
  isJsxText,
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
  type Node,
} from 'typescript/ast';
import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { idPaths } from '../src/compiler/boundary-legality-ids.ts';
import { subscribeOrder } from '../src/compiler/boundary-legality-order.ts';
import { readingOf } from '../src/compiler/boundary-legality-reading.ts';
import { checkPlan, type LegalityContext } from '../src/compiler/boundary-legality.ts';
import { adaptedPlan, type PlanVariant } from '../src/compiler/boundary-plan-adapters.ts';
import type { BoundaryPlan, PlanContext } from '../src/compiler/boundary-plan.ts';
import {
  type BoundaryToPrint,
  choosePlansWith,
  type PrintedBoundary,
} from '../src/compiler/boundary-printing.ts';
import { jsxTextChild } from '../src/compiler/entities.ts';
import { openTypeScript, writeOutputs } from '../src/compiler/index.ts';
import { LIMITS } from '../src/compiler/plan-boundary-budget.ts';
import type { PlanMeasures } from '../src/compiler/plan-boundary-measures.ts';
import { noWorse, planWire, type Wire } from '../src/compiler/plan-boundary-wire.ts';
import {
  boundaryCandidates,
  type Gate,
  genericVerdict,
  type CandidateKind,
} from '../src/compiler/plan-boundary.ts';
import { printBoundary } from '../src/compiler/print-boundary.ts';
import { byCodeUnits } from '../src/compiler/splice.ts';
import { type Application, removed, typeCheck } from './fixtures/application.ts';
import {
  compareBoundaries,
  type Comparison,
  measureDifferences,
} from './support/boundary-comparison.ts';
import {
  compiledInputs,
  type CorpusInput,
  corpusGroups,
  corpusId,
  corpusInputs,
  knownErrors,
} from './support/boundary-corpus.ts';
import type { BoundaryDescription, WrittenOutputs } from './support/boundary-description.ts';
import { boundaryMetrics } from './support/boundary-metrics.ts';
import { describePlan } from './support/boundary-plan-description.ts';
import { nodesUnder, parsedOutput } from './support/boundary-syntax.ts';

/**
 * The generic planner (`src/compiler/plan-boundary.ts`) — its public cut, and the private units it
 * draws inside each public unit (`plan-boundary-private.ts`), with the JSX their parents make of
 * them (`plan-boundary-elements.ts`) — compared with today's plans: the corpus
 * (`support/boundary-corpus.ts`) compiled, and of each component the plan the planner draws beside
 * today's, written as one plan (`boundary-plan-adapters.ts`) — each drawn of what the compile
 * prints it of (`boundary-printing.ts`), which prints today's. Every plan the planner draws is
 * legal (`checkPlan`); what it stands for, beside what today's stands for (`describePlan`), is
 * compared (`compareBoundaries`) and counted, of each variant of today's; and each is printed
 * (`print-boundary.ts`), and type-checks, in each application the corpus is compiled in, as today's
 * does — `elements.ts` registering each component as its plan draws it: its view or its client, and
 * its client's narrower input where the plan's is today's — with no error but those of the inputs'
 * own code (`knownErrors`). With `REACTIVE_PLANNER_REPORT` set to a path, the run writes there what
 * it found of each input.
 */

/** What the run made of one component's plans. */
interface Drawn {
  readonly variant: PlanVariant;
  /** How the planner drew its plan. */
  readonly kind: CandidateKind;
  /** How its plan compares with today's: `gap` where either cannot be described. */
  readonly comparison: Comparison | 'gap';
  /** The measures that differ, or what describing threw. */
  readonly differences: readonly string[];
  /** What `checkPlan` finds illegal of its plan. */
  readonly illegal: readonly string[];
  /** Of each candidate the planner drew, how, what it is chosen by, and the checks it fails. */
  readonly tried: readonly string[];
  /** How many units each candidate the planner drew has, in the order drawn. */
  readonly sizes: readonly number[];
  /** What its plan costs, as the planner measures it (`plan-boundary-measures.ts`). */
  readonly measures: PlanMeasures;
  /** Its plan. */
  readonly plan: BoundaryPlan;
  /** Of each candidate the planner draws of it in a build whose JSX is not React's, briefly. */
  readonly plain: readonly string[];
  /** What the printer prints of its plan; none where it prints none of it. */
  readonly printed: PrintedBoundary | undefined;
  /**
   * Each count on which the compile keeps today's plan in place of its plan (`genericVerdict`):
   * none where it writes its plan.
   */
  readonly refused: readonly Gate[];
  /** The same, in a build that does not prove React's runtime (`unprovedOf`). */
  readonly unproved: readonly Gate[];
  /** What its plan renders otherwise than today's, read apart from the gates (`otherwise`). */
  readonly otherwise: readonly string[];
  /**
   * Whether its plan is printed as today's, to the byte, but for whether its view resolves the
   * application's own client, which each planner sets by its own rule.
   */
  readonly verbatim: boolean;
  /** How many nodes the planner took for the component (`plan-boundary-budget.ts`). */
  readonly taken: number;
  /** What today's plan's Flight and its plan's cost (`planWire`). */
  readonly wires: readonly [Wire, Wire];
  /** What today's plan and its plan stand for, where both are described. */
  readonly described: readonly [BoundaryDescription, BoundaryDescription] | undefined;
}

/** The classes of a comparison, counted. */
type Counts = Record<Comparison | 'gap', number>;

/** How long the compiles of the corpus, and their type checks, may take, in milliseconds. */
const TIMEOUT = 600_000;

/**
 * How the planner's plans compare with today's, of each variant: the plan it chooses of those that
 * fall below today's on no count, which the compile writes (`CHOSEN`); of no such plan, the one it
 * chooses of those that fall on the fewest. Each unit is handed the narrowest input today's
 * narrowing hands a client of its run — the states map alone where today's hands it a client beside
 * a private child, with one beside it or none — and inside each the private units that own each
 * state the smallest run reads, each handed the inert JSX its parent makes of it, of 32 nodes at
 * most — the whole return's unit beside one registered as today registers fields — with which each
 * plan is measured as it is chosen; held to the behaviour today's planners keep: no read of the
 * clock nor `ref` React calls again a render skips, no subscription apart from one its column may
 * be, Flight's placement of a slot, the host's registration of its entry. Each view of a component
 * within the bound of nodes resolves the application's own client, the first of several units
 * exported as the default too: today's public plans alone resolve it, so the independent controls
 * today's subtree draws are the same boundary by other names, and the public plans' controls the
 * very one.
 */
const COUNTS: Readonly<Record<PlanVariant, Counts>> = {
  'controlled fields': { better: 5, equal: 0, gap: 0, identical: 0, mixed: 0, same: 0, worse: 0 },
  'direct input': { better: 0, equal: 0, gap: 0, identical: 2, mixed: 0, same: 0, worse: 0 },
  disclosure: { better: 0, equal: 0, gap: 0, identical: 0, mixed: 0, same: 6, worse: 0 },
  'editor fields': { better: 0, equal: 3, gap: 0, identical: 0, mixed: 0, same: 0, worse: 0 },
  'field form': { better: 0, equal: 4, gap: 0, identical: 0, mixed: 0, same: 0, worse: 0 },
  'filtered list': { better: 0, equal: 5, gap: 0, identical: 0, mixed: 0, same: 0, worse: 0 },
  heading: { better: 29, equal: 0, gap: 0, identical: 0, mixed: 1, same: 0, worse: 2 },
  'independent controls': {
    better: 0,
    equal: 0,
    gap: 0,
    identical: 0,
    mixed: 0,
    same: 20,
    worse: 0,
  },
  'private heading': { better: 3, equal: 0, gap: 0, identical: 0, mixed: 0, same: 0, worse: 0 },
  'private tail': { better: 11, equal: 0, gap: 0, identical: 11, mixed: 0, same: 0, worse: 0 },
  'public plan': { better: 9, equal: 0, gap: 0, identical: 10, mixed: 0, same: 0, worse: 0 },
  regions: { better: 64, equal: 0, gap: 0, identical: 2, mixed: 0, same: 0, worse: 0 },
  subtree: { better: 70, equal: 7, gap: 1, identical: 91, mixed: 1, same: 0, worse: 2 },
  'subtree and regions': {
    better: 7,
    equal: 0,
    gap: 0,
    identical: 15,
    mixed: 0,
    same: 0,
    worse: 0,
  },
  'whole client': { better: 73, equal: 0, gap: 0, identical: 168, mixed: 0, same: 0, worse: 0 },
};

/** The yardstick's classes of a plan no worse than today's in any measure. */
const NO_WORSE = new Set<Comparison | 'gap'>(['better', 'equal', 'identical', 'same']);

/**
 * Of each variant, how many inputs the compile writes the generic plan of — no worse than today's
 * in Flight and in every measure, rendering as it, and parting no tool's directive from what it
 * applies to — and how many today's (`genericChoice`).
 */
const CHOSEN: Readonly<Partial<Record<PlanVariant, { generic: number; today: number }>>> = {
  'controlled fields': { generic: 0, today: 5 },
  'direct input': { generic: 2, today: 0 },
  disclosure: { generic: 6, today: 0 },
  'editor fields': { generic: 0, today: 3 },
  'field form': { generic: 0, today: 4 },
  'filtered list': { generic: 0, today: 5 },
  heading: { generic: 26, today: 6 },
  'independent controls': { generic: 20, today: 0 },
  'private heading': { generic: 3, today: 0 },
  'private tail': { generic: 11, today: 11 },
  'public plan': { generic: 19, today: 0 },
  regions: { generic: 50, today: 16 },
  subtree: { generic: 158, today: 14 },
  'subtree and regions': { generic: 18, today: 4 },
  'whole client': { generic: 241, today: 0 },
};

/** How many inputs each count keeps today's plan of, of the candidate that falls on the fewest. */
const GATES: Readonly<Partial<Record<Gate, number>>> = {
  directives: 17,
  flight: 19,
  measures: 6,
  order: 9,
  paths: 24,
  rereads: 5,
};

/**
 * How many inputs the compile writes each plan of in a build that does not prove React's runtime,
 * as none with a configuration of Next.js does: counted of every input but `REDRAWN`'s, of which it
 * writes the generic plan there too — of 512 in all.
 */
const UNPROVED = { generic: 509, today: 110 } as const;

/**
 * The inputs whose plan today's planners draw of that proof alone: regions beside a state the
 * authority starts, in place of which they draw the client whole in such a build, as the generic
 * planner does. The run, whose build proves it, compares with the regions.
 */
const REDRAWN: ReadonlySet<string> = new Set([
  'client-regions/adjacent',
  'client-regions/seeds',
  'client-regions/two-sites',
]);

/** How many plans the planner drew of each kind. */
const KINDS: Readonly<Record<CandidateKind, number>> = {
  default: 18,
  finest: 132,
  lifted: 39,
  merged: 196,
  'whole return': 237,
};

/**
 * What a row pins of one input's plan: how it compares with today's, how it was drawn, the text of
 * the run each unit renders (`return` of the whole return), whether a view holds the rest, and how
 * many units each candidate the planner drew has.
 */
interface Pin {
  readonly comparison: Comparison | 'gap';
  readonly kind: CandidateKind;
  readonly runs: readonly string[];
  readonly view: boolean;
  readonly sizes: readonly number[];
}

/**
 * The input of two values in braces side by side, each no run a unit may return alone, and the only
 * children of the returned `<p>`: one client returns both as a fragment, and the view keeps the `<p>`.
 */
const PAIRED = 'field-pattern-placement/selected';

/**
 * A heading of one state above a paragraph of two: of the finest cut, two public units render the
 * heading and the paragraph's values; the whole return sends less, and measures worse than today's,
 * as its client writes the section too. Chosen is one public unit of the heading and the
 * paragraph, handed the states map once, above private units of the heading and of the paragraph's
 * values, measured with them: better than today's, of which a change of a value renders the
 * paragraph again.
 */
const MEASURED = 'readonly-heading/h1-direct';

/**
 * Two buttons apart, each of a state of its own, of which the first reads the second's by a direct
 * `eval`, which no binding tells: one unit renders the whole return, as today's does, as the scope
 * its code may observe is whole in one function alone, and the planner draws no cut of less.
 */
const OBSERVED: CorpusInput = {
  file: 'two-buttons.reactive.tsx',
  name: 'planner-rows/two-buttons',
  planner: 'unread',
  source: [
    "import { useState } from 'react';",
    'export default function Panel() {',
    '  const [open, setOpen] = useState(false);',
    '  const [pinned, setPinned] = useState(false);',
    "  return <section><button onClick={() => setOpen(!eval('pinned'))}>{open ? 'Close' : 'Open'}</button><p>Divider</p><button onClick={() => setPinned(!pinned)}>{pinned ? 'Unpin' : 'Pin'}</button></section>;",
    '}',
  ],
  suite: 'planner-rows',
  test: 'draws one unit of code that may observe its scope whole',
};

/** An input of the rows' own, `planner-rows/<name>`, of `source`. */
function rowInput(name: string, test: string, source: readonly string[]): CorpusInput {
  return {
    file: `${name}.reactive.tsx`,
    name: `planner-rows/${name}`,
    planner: 'unread',
    source,
    suite: 'planner-rows',
    test,
  };
}

/**
 * A counter of React's `useState` by an alias of no hook's spelling, below an element whose `key`
 * reads another state, which mounts what it holds anew as it changes: no private unit holds the
 * counter there, which would start it again.
 */
const ALIASED = rowInput('aliased-key', 'keeps a state of an alias above a changing key', [
  "import { useState, useState as draft } from 'react';",
  'export default function Modes() {',
  '  const [mode, setMode] = useState(0);',
  '  const [count, setCount] = draft(0);',
  '  return <section data-mode={mode}><button onClick={() => setMode(mode + 1)}>Mode</button><div key={mode}><button onClick={() => setCount(count + 1)}>{count}</button></div></section>;',
  '}',
]);

/**
 * A counter whose reads stand in one value in braces, its `<div>`'s only child, beside `spans`
 * static spans in a section the whole client renders: the `<div>` is the counter's private unit,
 * of fewer runs than `MAX_REGIONS` and of more (`seededRuns`).
 */
function wide(spans: number): CorpusInput {
  const markup = Array.from({ length: spans }, (_, at) => `<span>${String(at)}</span>`);
  const counter =
    '<div>{count === 0 ? <button onClick={() => setCount(1)}>Start</button> : <button onClick={() => setCount(0)}>Reset</button>}</div>';
  return rowInput(`wide-${String(spans)}`, 'draws the run around a value in braces', [
    "import { useState } from 'react';",
    'export default function Wide({ tone }: { tone: string }) {',
    '  const [count, setCount] = useState(0);',
    ['  return <section className={tone}>', counter, ...markup, '</section>;'].join(''),
    '}',
  ]);
}

/** The counter's markup below the budget of runs, and past it. */
const [NARROW, WIDE] = [wide(20), wide(22)];

/** A counter of React's `useState` kept as its tuple, set by its element 1: a private unit's. */
const INDEXED = rowInput('indexed-setter', 'counts a state set by its element 1', [
  "import { useState } from 'react';",
  'export default function Counter({ tone }: { tone: string }) {',
  '  const counter = useState(0);',
  '  return <section className={tone}><h2>Count</h2><button onClick={() => counter[1](counter[0] + 1)}>{counter[0]}</button></section>;',
  '}',
]);

/** The same counter, its setter destructured: a private unit's. */
const DESTRUCTURED = rowInput('destructured-setter', 'counts a state set by its setter', [
  "import { useState } from 'react';",
  'export default function Counter({ tone }: { tone: string }) {',
  '  const [count, setCount] = useState(0);',
  '  return <section className={tone}><h2>Count</h2><button onClick={() => setCount(count + 1)}>{count}</button></section>;',
  '}',
]);

/**
 * A prop that starts the authority's state alone, `seed`, beside one the browser reads, `tone`: the
 * part carries `tone` alone (`carriedProps`), and so does a plan's measure of what crosses.
 */
const SEEDED = rowInput('seeded', 'counts the props the part carries', [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  'export default function Seeded({ seed, tone }: { seed: number; tone: string }) {',
  '  const [count, setCount] = useReactiveState(seed);',
  '  return <section className={tone}><h2>Count</h2><button onClick={() => setCount(count + 1)}>{count}</button></section>;',
  '}',
]);

/**
 * A counter's button that holds a span whose attribute holds JSX of `held`: an element of a `ref`
 * written in place, or of a component — work in the value of an attribute as in a child, which no
 * parent makes for the counter's unit.
 */
function attributeRow(name: string, imports: readonly string[], held: string): CorpusInput {
  return rowInput(name, 'makes no JSX of work in an attribute', [
    "import { useState } from 'react';",
    ...imports,
    'export default function Measured({ tone }: { tone: string }) {',
    '  const [count, setCount] = useState(0);',
    [
      '  return <section className={tone}><h2>Count</h2><button onClick={() => setCount(count + 1)}>',
      `<span children={${held}} />`,
      '{count}</button></section>;',
    ].join(''),
    '}',
  ]);
}

/** The span's JSX: of a `ref` written in place, and of a component. */
const [ATTRIBUTE_REF, ATTRIBUTE_WIDGET] = [
  attributeRow('attribute-ref', [], "<i ref={(node) => { if (node) node.title = 'seen'; }} />"),
  attributeRow(
    'attribute-widget',
    ["import { TextInput } from '@/ui';"],
    '<TextInput aria-label="Search" />',
  ),
];

/**
 * Such a button, whose span's attribute holds JSX that names a type of a global namespace's: a type
 * is read by no render, so the counter's unit stands apart as a widget's does.
 */
const ATTRIBUTE_TYPE = attributeRow(
  'attribute-type',
  [],
  '<i title={String(count as React.ReactNode)} />',
);

/**
 * A day picked beside a disclosure, shown by a method of the locale's and one of local time, which
 * answer a date alike at each render of one browser: the day's unit stands apart.
 */
const PICKED_DAY = rowInput('picked-day', 'keeps apart what shows a date in local time', [
  "import { useState } from 'react';",
  'export default function Picked() {',
  '  const [open, setOpen] = useState(false);',
  '  const [day, setDay] = useState<Date | null>(null);',
  '  return (',
  '    <section>',
  "      <div><button onClick={() => setOpen(!open)}>{open ? 'Close' : 'Open'}</button></div>",
  '      <div>',
  '        <button onClick={() => setDay(new Date(0))}>Pick</button>',
  "        <time>{day?.toLocaleDateString('en-US')}</time>",
  '        <i>{day?.getDate()}</i>',
  '      </div>',
  '    </section>',
  '  );',
  '}',
]);

/**
 * A field form whose last children hold a paragraph of `held`, work a render runs, beside its form
 * and its link: today's field form makes no suffix of it (`fieldFormRegion`), and no unit is handed
 * it lazily, which its memo would keep, skipping that work as a field changes.
 */
function keptRow(name: string, held: string): CorpusInput {
  return rowInput(name, 'makes no work of a field form lazily', [
    "import { eq } from 'drizzle-orm';",
    "import { useReactiveState } from '@arkorlab/reactive-state';",
    "import { db } from '@/db';",
    "import { projects } from '@/schema';",
    "import { TextInput } from '@/ui';",
    "import { publishBoard } from '@/actions/publication';",
    'export default function Publication({ projectId }: { projectId: string }) {',
    '  const project = db.projects.where(eq(projects.id, projectId));',
    '  const [title, setTitle] = useReactiveState(project.title);',
    '  const [internalNote, setInternalNote] = useReactiveState(project.internalNote);',
    '  return (',
    '    <section>',
    '      <label>Name<TextInput aria-label="Name" value={title} onChange={setTitle} /></label>',
    '      <label>Note<TextInput aria-label="Note" value={internalNote} onChange={setInternalNote} /></label>',
    `      <p>${held}</p>`,
    '      <form action={publishBoard.bind(null, projectId)}><button type="submit">Publish</button></form>',
    `      <p><a href={\`/boards/\${encodeURIComponent(projectId)}\`}>Open</a></p>`,
    '    </section>',
    '  );',
    '}',
  ]);
}

/**
 * Such forms: of a widget of no field; of a list of such widgets, and one of elements whose `ref`
 * React calls again, each made in a function the render calls, which no run a field form's data
 * proves holds (`fieldFormInputs`).
 */
const [KEPT_WIDGET, KEPT_WIDGETS, KEPT_REFS] = [
  keptRow('kept-widget', '<TextInput aria-label="Search" />'),
  keptRow(
    'kept-widgets',
    "{['from', 'to'].map((item) => <TextInput key={item} aria-label={item} />)}",
  ),
  keptRow(
    'kept-refs',
    "{['from', 'to'].map((item) => <i key={item} ref={(node) => { if (node) node.title = item; }}>{item}</i>)}",
  ),
];

/**
 * A paragraph of bare text, of no element of its own, beside a button of a state: the client is the
 * button alone, and the view keeps the text, which a client of both would write into its module.
 */
const TERMS = rowInput('terms', 'keeps the static text beside a button in the view', [
  "import { useState } from 'react';",
  'export default function Terms() {',
  '  const [open, setOpen] = useState(false);',
  '  return (',
  '    <section>',
  '      By joining the project you agree that its members read what you write, that the owner may',
  '      remove it, and that a comment you delete stays in the history the owner keeps for a year.',
  '      <button onClick={() => setOpen(!open)}>{open ? "Less" : "More"}</button>',
  '    </section>',
  '  );',
  '}',
]);

/**
 * A detail of the first `count` columns of a to-do, each read-only and shown in a `<div>` of its
 * own, beside a disclosure of the framework's local state, declared before them (`first`) or after:
 * no two units apart may subscribe to two states that may be columns of one row, so one unit owns
 * them together, in the order declared, and the disclosure's stands apart.
 */
function detailRow(count: number, local: 'first' | 'last'): CorpusInput {
  const columns = ['title', 'completed', 'estimate'].slice(0, count);
  const disclosure = '  const [open, setOpen] = useReactiveState(false);';
  const states = columns.map((name) => `  const [${name}] = useReactiveState(todo.${name});`);
  return rowInput(
    `detail-${String(count)}-${local}`,
    'draws one unit of the columns of a row beside a local state',
    [
      "import { eq } from 'drizzle-orm';",
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      "import { db } from '@/db';",
      "import { todos } from '@/schema';",
      'export default function Detail({ id }: { id: string }) {',
      '  const todo = db.todos.where(eq(todos.id, id));',
      ...(local === 'first' ? [disclosure, ...states] : [...states, disclosure]),
      '  return <section><h2>Details</h2>',
      ...columns.map((name) => {
        const value = name === 'completed' ? "completed ? 'yes' : 'no'" : name;
        return `    <div><dt>The ${name}</dt><dd>{${value}}</dd></div>`;
      }),
      "    <button onClick={() => setOpen(!open)}>{open ? 'Less' : 'More'}</button></section>;",
      '}',
    ],
  );
}

/** The details of two columns and of three, with the shape of the units of each. */
const DETAILS = [
  {
    rows: [detailRow(2, 'last'), detailRow(2, 'first')],
    shape: [
      'Detail: div div button',
      'ClientRegion < Detail: div div; children: dt; element1: dt',
      'ClientRegion$2 < Detail: button',
    ],
  },
  {
    rows: [detailRow(3, 'last'), detailRow(3, 'first')],
    shape: [
      'Detail: div div div button',
      'ClientRegion < Detail: div div div; children: dt; element1: dt; element2: dt',
      'ClientRegion$2 < Detail: button',
    ],
  },
].flatMap(({ rows, shape }) => rows.map((row) => ({ name: row.name, row, shape })));

/**
 * The rows' own inputs, beside the corpus: compiled in an application of their own, checked and
 * printed as the corpus's are, and counted in neither `COUNTS` nor `KINDS`.
 */
const ROWS: readonly CorpusInput[] = [
  OBSERVED,
  ALIASED,
  NARROW,
  WIDE,
  INDEXED,
  DESTRUCTURED,
  SEEDED,
  ATTRIBUTE_REF,
  ATTRIBUTE_WIDGET,
  ATTRIBUTE_TYPE,
  PICKED_DAY,
  KEPT_WIDGET,
  KEPT_WIDGETS,
  KEPT_REFS,
  TERMS,
  ...DETAILS.map(({ row }) => row),
];

/**
 * A filtered list: a label of a checkbox of the browser's state and the list it filters, beside
 * which today's draws a private child of their whole run, which saves no element, and hands the
 * client the states map alone; the planner's client of their run is handed it too, and runs the
 * checkbox's state itself, so its change reads the list's descriptor again, which today's reads not
 * (`rereads`): the compile writes today's.
 */
const FILTERED = 'filtered-list/filtered';

/**
 * That list beside a `useState` whose value and setter no name holds, which the yardstick describes
 * no plan of: each plan's one client runs the list's states, and the planner's view writes less.
 */
const UNDESCRIBED = 'filtered-list/extraState';

/** The inputs whose plans the rows pin, by their names. */
const PINNED: ReadonlySet<string> = new Set([
  ...ROWS.map((input) => input.name),
  FILTERED,
  MEASURED,
  PAIRED,
]);

/** What the view or the host hands each unit of `plan`, by its input's kind: `private` of none. */
function handedOf(plan: BoundaryPlan): readonly string[] {
  return plan.units.map((unit) => unit.exported?.input.kind ?? 'private');
}

/** A candidate of a plan, briefly: how it was drawn, its units, its view and its registration. */
function briefPlan(kind: CandidateKind, plan: BoundaryPlan): string {
  const view = plan.view === undefined ? 'no view' : 'a view';
  return `${kind}: ${String(plan.units.length)} units, ${view}, ${plan.direct ?? 'the part'}`;
}

/** What a row pins of `drawn`. */
function pinOf({ comparison, kind, plan, sizes }: Drawn): Pin {
  const runs = plan.units.map(({ at }) =>
    at === 'return' ? at : at.map((node) => node.getText()).join(''),
  );
  return { comparison, kind, runs, sizes, view: plan.view !== undefined };
}

/** What a row of the shape of an input's units pins: how its plan compares, and the shape. */
interface Shaped {
  readonly name: string;
  readonly comparison: Comparison | 'gap';
  readonly shape: readonly string[];
}

/**
 * One input of each kind of JSX today's plans have a parent make for a private unit — a region's
 * fixed child, an editor's toggle and detail, the heading of controlled fields, a field form's
 * suffix, made lazily — with how the planner's plan compares with today's and its units' shape
 * (`shapeOf`): the toggle and the detail stay with the unit that runs the state they read.
 */
const MADE: readonly Shaped[] = [
  {
    comparison: 'better',
    name: 'fixed-region-child/nested',
    shape: [
      'Panel: button p button',
      'ClientRegion < Panel: button; children: span; element1: aside',
      'ClientRegion$2 < Panel: button',
    ],
  },
  {
    comparison: 'equal',
    name: 'editor-fields/names',
    shape: ['EditorFields: return', 'ClientRegion < EditorFields: TextInput Checkbox p'],
  },
  {
    comparison: 'better',
    name: 'controlled-fields/notes',
    shape: [
      'Notes: return',
      'ClientRegion < Notes: section; children: h3',
      'ClientRegion$2 < ClientRegion: TextInput label',
    ],
  },
  {
    comparison: 'equal',
    name: 'field-form-inputs/one-form',
    shape: [
      'PublicationSettings: label label p p form p p',
      'ClientRegion < PublicationSettings: label label p p form p p; renderSuffix lazily: p form p p',
    ],
  },
];

/**
 * The inputs of JSX no parent makes for a unit, with how the plan compares and its units' shape:
 * what an attribute's value holds is read as a child's is — the button that holds a `ref` written in
 * place renders it, so no unit's parent may skip it (`boundary-legality-renders.ts`) — a field form
 * today's makes no suffix of hands none lazily, and a button of more inert spans than a unit takes
 * element props of renders them itself.
 */
const HELD: readonly Shaped[] = [
  { comparison: 'identical', name: ATTRIBUTE_REF.name, shape: ['Measured: return'] },
  {
    comparison: 'better',
    name: ATTRIBUTE_WIDGET.name,
    shape: ['Measured: return', 'ClientRegion < Measured: button'],
  },
  {
    comparison: 'better',
    name: ATTRIBUTE_TYPE.name,
    shape: ['Measured: return', 'ClientRegion < Measured: button'],
  },
  {
    comparison: 'better',
    name: PICKED_DAY.name,
    shape: ['Picked: div div', 'ClientRegion < Picked: button time i'],
  },
  { comparison: 'identical', name: KEPT_WIDGET.name, shape: ['Publication: return'] },
  { comparison: 'identical', name: KEPT_WIDGETS.name, shape: ['Publication: return'] },
  { comparison: 'identical', name: KEPT_REFS.name, shape: ['Publication: return'] },
  {
    comparison: 'better',
    name: 'client-regions/large',
    shape: [
      'Panel: button button',
      'ClientRegion < Panel: button',
      'ClientRegion$2 < Panel: button',
    ],
  },
];

/** What `node` of a run is, briefly: an element's tag, `{}`, text; none of what renders nothing. */
function briefOf(node: Node): string | undefined {
  if (isJsxElement(node)) return node.openingElement.tagName.getText();
  if (isJsxSelfClosingElement(node)) return node.tagName.getText();
  if (isJsxFragment(node)) return '<>';
  if (isJsxExpression(node)) return node.expression === undefined ? undefined : '{}';
  return isJsxText(node) && node.getText().trim() === '' ? undefined : 'text';
}

/** The nodes of `run`, briefly (`briefOf`). */
function briefRun(run: readonly Node[]): string {
  return run.flatMap((node) => briefOf(node) ?? []).join(' ');
}

/**
 * Each unit of `plan`: its name, its parent's, its run briefly (`return` of the whole return), and
 * each element prop it takes — `lazily` of one its parent makes lazily.
 */
function shapeOf(plan: BoundaryPlan): readonly string[] {
  return plan.units.map(({ at, elements, name, parent }) => {
    const above = parent === undefined ? '' : ` < ${plan.units[parent]?.name ?? ''}`;
    const made = elements.map(({ lazy, prop, run }) => {
      const how = lazy === undefined ? '' : ' lazily';
      return `; ${prop}${how}: ${briefRun(run)}`;
    });
    return `${name}${above}: ${at === 'return' ? at : briefRun(at)}${made.join('')}`;
  });
}

/** An error of a type check's: its file, its place, its code and its message. */
const ERROR = /^(?<file>\S[^(]*)\(\d+,\d+\): (?<message>error TS\d+: .*)$/u;

/** The errors of the type check of `app` with `outputs` written, of no place in their files. */
function errorsOf(app: Application, outputs: ReadonlyMap<string, string>): readonly string[] {
  writeOutputs(outputs, app.out);
  const { stderr, stdout } = typeCheck(app);
  return `${stdout}${stderr}`
    .split('\n')
    .flatMap((line) => {
      const { file = '', message = '' } = ERROR.exec(line)?.groups ?? {};
      return file === '' ? [] : [`${path.relative(app.root, file)}: ${message}`];
    })
    .toSorted(byCodeUnits);
}

/** How `generic` compares with `today`, both read with `context`. */
function compared(today: BoundaryPlan, generic: BoundaryPlan, context: PlanContext) {
  try {
    const a = describePlan(today, context);
    const b = describePlan(generic, context);
    return {
      comparison: compareBoundaries(a, b),
      described: [a, b] as const,
      differences: measureDifferences(boundaryMetrics(a), boundaryMetrics(b)),
    };
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'Error') throw error;
    return { comparison: 'gap' as const, described: undefined, differences: [error.message] };
  }
}

/** The states whose descriptor a unit of `units` that declares one of React's own reads. */
function readBeside({ units }: BoundaryDescription): ReadonlySet<string> {
  const apart = units.filter((unit) => unit.natives.length > 0);
  return new Set(apart.flatMap((unit) => [...unit.resolves, ...unit.subscribes]));
}

/**
 * How many characters of static text the module `client` writes among the children of its JSX, read
 * of its text, as React renders them: JSX text, and strings in braces.
 */
function staticText(api: API, client: string): number {
  return parsedOutput(api, 'client.tsx', client, (file) => {
    let count = 0;
    for (const node of nodesUnder(file)) {
      if (isJsxText(node)) count += (jsxTextChild(node.text) ?? '').length;
      const value = isJsxExpression(node) ? node.expression : undefined;
      if (value === undefined || (!isJsxElement(node.parent) && !isJsxFragment(node.parent))) {
        continue;
      }
      if (isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value)) {
        count += value.text.length;
      }
    }
    return count;
  });
}

/** Whether the client of `ours` writes more static text than that of `theirs` (`staticText`). */
function writesMore(api: API, ours: PrintedBoundary | undefined, theirs: PrintedBoundary): boolean {
  return ours !== undefined && staticText(api, ours.client) > staticText(api, theirs.client);
}

/**
 * What `plans`' second renders otherwise than its first, today's, beside what the yardstick
 * measures: a node's `useId` path, the order its units subscribe to the authority's states, and a
 * state's descriptor a unit reads again as a state of its own changes, which none of today's does.
 */
function otherwise(
  plans: readonly [BoundaryPlan, BoundaryPlan],
  legality: LegalityContext,
  described: Drawn['described'],
): readonly string[] {
  const [today, ours] = [readingOf(plans[0], legality), readingOf(plans[1], legality)];
  const paths = idPaths(today);
  const moved = [...idPaths(ours)].some(([node, at]) => paths.get(node) !== at);
  const order = subscribeOrder(ours).join(',') !== subscribeOrder(today).join(',');
  const known = described && readBeside(described[0]);
  const again = described === undefined ? [] : [...readBeside(described[1])];
  return [
    ...(moved ? ['paths'] : []),
    ...(order ? ['order'] : []),
    ...(again.some((key) => known?.has(key) !== true) ? ['rereads'] : []),
  ];
}

/**
 * Each count on which the compile keeps `today`, today's plan of `boundary`, in a build that does
 * not prove React's runtime, where it keeps it on `refused` in one that does: the same of a
 * component of no state the authority evaluates, which alone asks the proof.
 */
function unprovedOf(
  { build, compiled, input }: BoundaryToPrint,
  today: BoundaryPlan,
  refused: readonly Gate[],
): readonly Gate[] {
  if (compiled.sides.evaluated.length === 0) return refused;
  const verdict = genericVerdict(input, { ...build, regionRuntime: false }, today);
  if (verdict === undefined) throw new Error('The planner draws no legal plan of a component.');
  return verdict.refused;
}

/**
 * What the run makes of a component's plans, of the input its client is emitted with and what the
 * build decides of it, as the compile draws its plan (`BoundaryToPrint`), beside `today`, today's.
 */
function drawnOf(api: API, boundary: BoundaryToPrint, today: BoundaryPlan): Drawn {
  const { build, compiled, input } = boundary;
  const { variant } = adaptedPlan(compiled, input);
  const texts = printBoundary(today, input);
  if (texts === undefined)
    throw new Error('The printer prints none of today’s plan of a component.');
  const candidates = boundaryCandidates(input, build);
  const verdict = genericVerdict(input, build, today);
  if (verdict === undefined) throw new Error('The planner draws no legal plan of a component.');
  const { plan } = verdict;
  const legality: LegalityContext = {
    ...build,
    component: compiled.component,
    packageReact: input.packageReact(),
    sides: compiled.sides,
  };
  const comparison = compared(today, plan, compiled);
  const resolveRegistered = today.view?.resolveRegistered === true;
  const view = plan.view && { ...plan.view, resolveRegistered };
  const alike = printBoundary({ ...plan, view }, input);
  const printed = printBoundary(plan, input);
  return {
    ...comparison,
    otherwise: [
      ...otherwise([today, plan], legality, comparison.described),
      ...(writesMore(api, printed, texts) ? ['text'] : []),
    ],
    illegal: checkPlan(plan, legality).map((each) => `${each.check}: ${each.reason}`),
    kind: verdict.kind,
    plan,
    tried: candidates.map(({ kind, nodes, plan: drawn, violations, wire }) => {
      const checks = [...new Set(violations.map((each) => each.check))].join(', ');
      const units = String(drawn.units.length);
      const sent = [...wire.opaque].map(([key, count]) => `${key}×${String(count)}`).join(' ');
      return `${kind}: ${String(nodes)} nodes, ${String(wire.fixed)} wire (${sent}), ${units} units: ${checks}`;
    }),
    measures: verdict.measures,
    plain: boundaryCandidates(input, { ...build, reactJsx: false }).map((each) =>
      briefPlan(each.kind, each.plan),
    ),
    printed,
    sizes: candidates.map((each) => each.plan.units.length),
    taken: verdict.taken,
    variant,
    verbatim: alike?.client === texts.client && alike.view === texts.view,
    wires: [planWire(today, compiled), verdict.wire],
    refused: verdict.refused,
    unproved: unprovedOf(boundary, today, verdict.refused),
  };
}

/** The maps of `elements.ts` that register a client the host hands a narrower input, by it. */
const DIRECT = new Map([
  ['propsStateClients', 'props-and-states'],
  ['stateClients', 'states'],
]);

/**
 * `elements`, registering the component `id` as `plan` draws it: its view where it has one, else its
 * client; and its client with a narrower input where the plan's is the one today's registers it
 * with, else with none.
 */
function registered(elements: string, id: string, plan: BoundaryPlan): string {
  const [from, to] = plan.view === undefined ? ['.view.tsx', '.client'] : ['.client', '.view.tsx'];
  const entry = `    "${id}": `;
  const locals = new Set<string>();
  let map = '';
  const lines = elements.split('\n').filter((line) => {
    map = /^ {2}(?<name>\w+): \{$/u.exec(line)?.groups?.['name'] ?? map;
    const direct = DIRECT.get(map);
    if (direct === undefined || direct === plan.direct || !line.startsWith(entry)) return true;
    locals.add(line.slice(entry.length, -1));
    return false;
  });
  const imports = new Set([...locals].map((local) => `import ${local} from './${id}.client.tsx';`));
  return lines
    .filter((line) => !imports.has(line))
    .join('\n')
    .replace(`'./${id}${from}';`, () => `'./${id}${to}';`);
}

describe('the generic planner’s plans, beside today’s', () => {
  const inputs = corpusInputs();
  const made = new Map<string, Drawn>();
  const counts = new Map<PlanVariant, Counts>();
  const kinds = new Map<CandidateKind, number>(
    (['default', 'finest', 'lifted', 'merged', 'whole return'] as const).map((kind) => [kind, 0]),
  );
  const illegal: string[] = [];
  /** Of each variant, how many inputs the compile writes the generic plan of, and today's. */
  const chosen = new Map<PlanVariant, { generic: number; today: number }>();
  /** How many inputs each count keeps today's plan of. */
  const gates = new Map<Gate, number>();
  /** How many inputs the compile writes each plan of in a build of no proof of React's runtime. */
  const unproved = { generic: 0, today: 0 };
  /** The inputs the compile writes a generic plan of that falls below today's. */
  const fallen: string[] = [];
  /**
   * The inputs whose plans the yardstick does not describe, and that are not printed as today's:
   * what the compile writes of them is held to today's by the gates alone.
   */
  const undescribed: string[] = [];
  /** What the rows pin of each of `PINNED`'s plans, by the input's name. */
  const pins = new Map<string, Pin>();
  /** What the rows of `MADE` pin of each of its plans, by the input's name. */
  const shapes = new Map<string, Shaped>();
  /** What the rows pin of the measures of each of `PINNED`'s plans, by the input's name. */
  const measured = new Map<string, PlanMeasures | undefined>();
  /** What the view or the host hands each unit of each of `PINNED`'s plans, by the input's name. */
  const handed = new Map<string, readonly string[]>();
  /** How many nodes the planner took for each input (`Verdict.taken`). */
  const takenOf: number[] = [];
  /** What keeps today's plan of each of `PINNED`'s inputs, by the input's name. */
  const kept = new Map<string, readonly Gate[]>();
  /** Of each input, the candidates the planner draws in a build whose JSX is not React's. */
  const plain = new Set<string>();
  /** The inputs whose plans the printer prints none of. */
  const unprinted: string[] = [];
  /** The errors of the type check of what is printed of today's plans, and of the planner's. */
  const errors: Readonly<Record<'drawn' | 'today', string[]>> = { drawn: [], today: [] };
  const report: unknown[] = [];
  let api: API;

  /** `written`, with what the printer prints of each of `ids`' plans, each registered so. */
  function drawnOutputs(written: WrittenOutputs, ids: readonly string[]): Map<string, string> {
    const outputs = new Map(written.outputs);
    const file = path.join(written.outDir, 'elements.ts');
    let elements = outputs.get(file) ?? '';
    for (const id of ids) {
      const drawn = made.get(id);
      const printed = drawn?.printed;
      if (drawn === undefined || printed === undefined) continue;
      const base = path.join(written.outDir, id);
      outputs.set(`${base}.client.tsx`, printed.client);
      if (printed.view === undefined) outputs.delete(`${base}.view.tsx`);
      else outputs.set(`${base}.view.tsx`, printed.view);
      elements = registered(elements, id, drawn.plan);
    }
    outputs.set(file, elements);
    return outputs;
  }

  /** Takes whether the generic plan the compile writes of `name` falls below today's. */
  function judge(name: string, drawn: Drawn): void {
    const { comparison, variant, verbatim, wires } = drawn;
    if (comparison === 'gap' && !verbatim) undescribed.push(name);
    const asToday = NO_WORSE.has(comparison) || comparison === 'gap';
    if (asToday && noWorse(wires[1], wires[0]) && drawn.otherwise.length === 0) return;
    const found = [comparison, `${String(wires[1].fixed)} wire`, ...drawn.otherwise];
    fallen.push(`${name} (${variant}): ${found.join(', ')}`);
  }

  /** Takes what the run made of `name`'s plans: counted, of an input of the corpus. */
  function count(name: string, drawn: Drawn, counted: boolean): void {
    illegal.push(...drawn.illegal.map((each) => `${name} (${drawn.variant}): ${each}`));
    if (drawn.printed === undefined) unprinted.push(name);
    takenOf.push(drawn.taken);
    if (PINNED.has(name)) pins.set(name, pinOf(drawn));
    if (PINNED.has(name)) measured.set(name, drawn.measures);
    if (PINNED.has(name)) handed.set(name, handedOf(drawn.plan));
    if (PINNED.has(name)) kept.set(name, drawn.refused);
    plain.add(drawn.plain.join('; '));
    const {
      comparison,
      described,
      differences,
      kind,
      plan,
      printed,
      refused,
      tried,
      variant,
      verbatim,
      wires,
    } = drawn;
    if ([...MADE, ...HELD, ...DETAILS].some((row) => row.name === name)) {
      shapes.set(name, { comparison, name, shape: shapeOf(plan) });
    }
    const costs = wires.map(({ fixed, opaque }) => ({ fixed, opaque: Object.fromEntries(opaque) }));
    report.push({
      comparison,
      costs,
      described,
      differences,
      handed: handedOf(plan),
      kind,
      measures: drawn.measures,
      name,
      otherwise: drawn.otherwise,
      pin: pinOf(drawn),
      printed,
      refused,
      shape: shapeOf(plan),
      taken: drawn.taken,
      tried,
      unproved: drawn.unproved,
      variant,
      verbatim,
    });
    if (!counted) return;
    if (!REDRAWN.has(name)) unproved[drawn.unproved.length === 0 ? 'generic' : 'today'] += 1;
    const written = refused.length === 0 ? 'generic' : 'today';
    const taken = chosen.get(variant) ?? { generic: 0, today: 0 };
    taken[written] += 1;
    chosen.set(variant, taken);
    for (const gate of refused) gates.set(gate, (gates.get(gate) ?? 0) + 1);
    if (refused.length === 0) judge(name, drawn);
    const known: Counts = counts.get(drawn.variant) ?? {
      better: 0,
      equal: 0,
      gap: 0,
      identical: 0,
      mixed: 0,
      same: 0,
      worse: 0,
    };
    known[drawn.comparison] += 1;
    counts.set(drawn.variant, known);
    kinds.set(drawn.kind, (kinds.get(drawn.kind) ?? 0) + 1);
  }

  /** Compiles `group`, and takes what the run made of each input: counted, of the corpus's. */
  async function drawGroup(group: readonly CorpusInput[], counted: boolean): Promise<void> {
    made.clear();
    const { app, refusals, written } = await compiledInputs(api, group);
    try {
      if (refusals.length > 0) {
        throw new Error(refusals.map((refusal) => refusal.message).join('\n'));
      }
      for (const input of group) {
        const drawn = made.get(corpusId(input));
        if (drawn === undefined) throw new Error(`The compile printed no client of ${input.name}.`);
        count(input.name, drawn, counted);
      }
      errors.today.push(...errorsOf(app, written.outputs));
      const ids = group.map((input) => corpusId(input));
      errors.drawn.push(...errorsOf(app, drawnOutputs(written, ids)));
    } finally {
      await removed(app);
    }
  }

  beforeAll(async () => {
    api = openTypeScript();
    choosePlansWith((boundary, today) => {
      made.set(boundary.compiled.component.id, drawnOf(api, boundary, today));
      return today;
    });
    for (const group of corpusGroups(inputs)) await drawGroup(group, true);
    await drawGroup(ROWS, false);
    const file = process.env['REACTIVE_PLANNER_REPORT'];
    if (file !== undefined) writeFileSync(file, `${JSON.stringify(report, undefined, 1)}\n`);
  }, TIMEOUT);

  afterAll(() => {
    choosePlansWith(undefined);
    api[Symbol.dispose]();
  });

  it('draws a legal plan of every component', () => {
    expect(illegal).toStrictEqual([]);
  });

  it('counts, of each variant, how its plans compare with today’s', () => {
    expect(Object.fromEntries(counts)).toStrictEqual(COUNTS);
  });

  it('counts the plans drawn of each kind', () => {
    expect(Object.fromEntries(kinds)).toStrictEqual(KINDS);
  });

  it('draws one client of two values in braces that its parent holds alone', () => {
    expect(pins.get(PAIRED)).toStrictEqual({
      comparison: 'better',
      kind: 'finest',
      runs: ['{draft}{saved}'],
      sizes: [1, 2, 1],
      view: true,
    });
  });

  it('draws one unit of code that may observe its scope whole', () => {
    expect(pins.get(OBSERVED.name)).toStrictEqual({
      comparison: 'identical',
      kind: 'whole return',
      runs: ['return'],
      sizes: [1, 1, 1],
      view: false,
    });
  });

  it('measures each plan with its private units', () => {
    expect({ ...pins.get(MEASURED), kept: kept.get(MEASURED) }).toStrictEqual({
      comparison: 'better',
      kept: [],
      kind: 'merged',
      runs: [
        "<h1>{title}</h1><p>{completed ? '完了' : '未完了'} / 見積もり {estimate}</p>",
        '<h1>{title}</h1>',
        "{completed ? '完了' : '未完了'}/ 見積もり {estimate}",
      ],
      sizes: [2, 3, 3, 3, 3, 1],
      view: true,
    });
  });

  it('keeps today’s plan of a filtered list, whose checkbox would read its descriptor again', () => {
    expect({
      comparison: pins.get(FILTERED)?.comparison,
      handed: handed.get(FILTERED),
      kept: kept.get(FILTERED),
    }).toStrictEqual({ comparison: 'equal', handed: ['states'], kept: ['rereads'] });
  });

  it('draws the default plan alone where the build’s JSX is not React’s', () => {
    expect([...plain]).toStrictEqual(['default: 1 units, no view, the part']);
  });

  it('counts the props the part carries', () => {
    expect(measured.get(SEEDED.name)).toStrictEqual({
      extent: [1],
      renders: [1],
      jsx: 3,
      props: 1,
      states: true,
      text: 5,
      whole: true,
    });
  });

  it('keeps the static text beside a button in the view', () => {
    expect({ ...pins.get(TERMS.name), kept: kept.get(TERMS.name) }).toMatchObject({
      kept: [],
      runs: ['<button onClick={() => setOpen(!open)}>{open ? "Less" : "More"}</button>'],
      view: true,
    });
  });

  it('keeps a state of an alias above a changing key', () => {
    expect(pins.get(ALIASED.name)?.runs).toStrictEqual(['return']);
  });

  it.each([NARROW, WIDE])('draws the run around a value in braces: $name', ({ name }) => {
    expect(pins.get(name)?.runs).toStrictEqual([
      'return',
      '<div>{count === 0 ? <button onClick={() => setCount(1)}>Start</button> : <button onClick={() => setCount(0)}>Reset</button>}</div>',
    ]);
  });

  it.each([INDEXED, DESTRUCTURED])('draws a private unit of a counter: $name', ({ name }) => {
    expect(pins.get(name)?.runs).toStrictEqual(['return', expect.stringMatching(/^<button /u)]);
  });

  it.each(DETAILS)('draws one unit of the columns of a row: $name', ({ name, shape }) => {
    expect({
      ...shapes.get(name),
      handed: handed.get(name),
      kept: kept.get(name),
    }).toStrictEqual({
      comparison: 'better',
      handed: ['states', 'private', 'private'],
      kept: [],
      name,
      shape,
    });
  });

  it.each(MADE)('has a parent make JSX of $name', (row) => {
    expect(shapes.get(row.name)).toStrictEqual(row);
  });

  it.each(HELD)('has no parent make the work of $name', (row) => {
    expect(shapes.get(row.name)).toStrictEqual(row);
  });

  it('takes of one component of the corpus alone more than a fiftieth of the budget', () => {
    const [chain = 0, next = 0] = takenOf.toSorted((a, b) => b - a);

    // A chain of a hundred states, each button showing the next's, whose runs grow into one.
    expect(chain).toBeLessThan(LIMITS.nodes / 15);
    expect(next).toBeLessThan(LIMITS.nodes / 50);
  });

  it('prints every plan it draws', () => {
    expect(unprinted).toStrictEqual([]);
  });

  it('writes the generic plan of an input only where it is no worse than today’s and renders as it', () => {
    expect(fallen).toStrictEqual([]);
  });

  it('leaves the gates alone to judge one input, of a state of no name', () => {
    expect(undescribed).toStrictEqual([UNDESCRIBED]);
  });

  it('counts, of each variant, the inputs the compile writes the generic plan of, and today’s', () => {
    expect(Object.fromEntries(chosen)).toStrictEqual(CHOSEN);
  });

  it('counts the inputs each count keeps today’s plan of', () => {
    expect(Object.fromEntries(gates)).toStrictEqual(GATES);
  });

  it('counts what the compile writes in a build that does not prove React’s runtime', () => {
    expect(unproved).toStrictEqual(UNPROVED);
  });

  it('prints what type-checks but for its inputs’ own errors, of today’s plans too', () => {
    const known = knownErrors();

    expect(errors.today.toSorted(byCodeUnits)).toStrictEqual(known);
    expect(errors.drawn.toSorted(byCodeUnits)).toStrictEqual(known);
  });
});
