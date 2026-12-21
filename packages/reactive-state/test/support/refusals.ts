import { expect } from 'vitest';

import type { ReactiveCompileError } from '../../src/compiler/index.ts';
import { application, positionOf, refusalOf, source, variant } from '../fixtures/application.ts';
import type { compilerApplications } from './compiler-applications.ts';

/**
 * The rows of what the compiler refuses, which `compiler-refusals.test.ts` and its parts `-02` to
 * `-04` hold: what a row is, the sources its changes start from where the fixture holds none, the
 * fixture's lines they change, and the compile of a row. Each compiles the fixture's application
 * of D1 (`reactiveDb` of a Drizzle schema of SQLite's tables), its own sources.
 */

export const EDITOR = 'components/todo-editor.reactive.tsx';
export const LAYOUT = 'components/project-layout.reactive.tsx';
export const CONTENT = 'components/project-content.reactive.tsx';
export const HOOK = 'hooks/use-estimate.ts';
export const PANEL = 'components/panel.reactive.tsx';

/** One change to one source of the application, and what a compile of it refuses, where. */
export interface Refused {
  readonly what: string;
  readonly file: string;
  readonly from: string;
  readonly to: string;
  /** Where in the changed source the refusal stands. */
  readonly marker: string;
  readonly reason: string;
  /** Other files of the application, by their path in `src`. */
  readonly beside?: Readonly<Record<string, string>>;
  /** A second change to the source: what it replaces, and with what. */
  readonly also?: readonly [string, string];
  /** The source changed, where the fixture holds none of the file. */
  readonly original?: string;
}

/** A module of the application's that types a selection of two kinds of JSON. */
export const SELECTION_SOURCE = 'export type Selection = string | { id: string };\n';

/** A component of a state started from a prop, which a site reads. */
export const KINDS_SOURCE = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import TodoCommands from '@/components/todo-commands.reactive';",
  '',
  'export default function Kinds({ projectId, first }: { projectId: string; first: string }) {',
  '  const [selected, setSelected] = useReactiveState(first);',
  '  return (',
  '    <section>',
  '      <button type="button" onClick={() => setSelected(\'t2\')}>t2</button>',
  "      <TodoCommands projectId={projectId} id={typeof selected === 'string' ? selected : ''} />",
  '    </section>',
  '  );',
  '}',
  '',
].join('\n');

/**
 * A shared module whose `frames` reads the stack of what `read` selects of `values`, a tuple of
 * the type `tuple` that holds an Error after a text, below the declarations `prelude` writes.
 */
export function tupleRestFrames(prelude: string, tuple: string, read: string): string {
  return [
    "import type {TodoFilter} from '@/navigation';",
    `${prelude}function frames(values:${tuple},i:number){return ${read}.stack;}`,
    "export function normalizeFilter(value:string):TodoFilter{return String(frames(['x',new Error(value)] as never,1)).length>40?'all':value==='active'||value==='done'?value:'all';}",
  ].join('\n');
}

/** A component of state given children, which the fixture has none of. */
export const PANEL_SOURCE = [
  "import type { ReactNode } from 'react';",
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import TodoCommands from '@/components/todo-commands.reactive';",
  '',
  'export default function Panel({ projectId, children }: { projectId: string; children: ReactNode }) {',
  '  const [open, setOpen] = useReactiveState(true);',
  '  return (',
  '    <section>',
  '      <button type="button" onClick={() => setOpen(value => !value)}>toggle</button>',
  '      {children}',
  '      <TodoCommands projectId={projectId} id="t1" />',
  '    </section>',
  '  );',
  '}',
  '',
].join('\n');

/** A card whose parameter names the type of its props, which the compile does not read. */
export const CARD: Readonly<Record<string, string>> = {
  'card-props.ts':
    "import type { ReactNode } from 'react';\n\nexport type CardProps = { header: ReactNode };\n",
  'components/card.reactive.tsx':
    "import type { CardProps } from '@/card-props';\n\nexport default function Card({ header }: CardProps) {\n  return <section>{header}</section>;\n}\n",
};

/** A wrapper the fixture has none of, which hands the card a title, and a change hands it nodes. */
export const WRAPPER = 'components/wrapper.reactive.tsx';
export const WRAPPER_SOURCE = [
  "import type { ReactNode } from 'react';",
  "import Card from '@/components/card.reactive';",
  '',
  'export default function Wrapper({ title, children }: { title: string; children: ReactNode }) {',
  '  const heading = <h3>{title}</h3>;',
  '  return (',
  '    <section>',
  '      <Card header={title} />',
  '      {heading}',
  '      {children}',
  '    </section>',
  '  );',
  '}',
  '',
].join('\n');

/** A hook of a local state of its parameter, typed as the value itself. */
export const USE_FILTER = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import type { TodoFilter } from '@/navigation';",
  '',
  'export function useFilter(initialFilter: TodoFilter) {',
  '  const [filter, setFilter] = useReactiveState<TodoFilter>(initialFilter);',
  '  return { filter, setFilter };',
  '}',
  '',
].join('\n');

/** A component that starts `useFilter`'s state from a prop, which a change gives a field instead. */
export const SHEET = 'components/sheet.reactive.tsx';
export const SHEET_SOURCE = [
  "import { eq } from 'drizzle-orm';",
  "import { db } from '@/db';",
  "import type { TodoFilter } from '@/navigation';",
  "import { todos } from '@/schema';",
  "import { useFilter } from '@/hooks/use-filter';",
  '',
  'export default function Sheet({ id, initialFilter }: { id: string; initialFilter: TodoFilter }) {',
  '  const ref = db.todos.where(eq(todos.id, id));',
  '  const { filter } = useFilter(initialFilter);',
  '  return <p>{filter}</p>;',
  '}',
  '',
].join('\n');

/** A hook that gives its parameter on to a hook of a local state, typed as a change types it. */
export const OUTER = 'hooks/use-outer.ts';
export const OUTER_SOURCE = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import type { FieldRef } from '@arkorlab/reactive-state/program';",
  "import { useInner } from '@/hooks/use-inner';",
  '',
  'export function useOuter(title: string) {',
  '  const { value } = useInner(title);',
  '  return { value };',
  '}',
  '',
].join('\n');

/** A hook of a filter the page holds, and the filter it lists by, computed of it. */
export const LISTED_HOOK = 'hooks/use-listed.ts';
export const LISTED_HOOK_SOURCE = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import type { TodoFilter } from '@/navigation';",
  "import { projectHref } from '@/navigation';",
  '',
  'export function useListed(initialFilter: TodoFilter) {',
  '  const [filter, setFilter] = useReactiveState<TodoFilter>(initialFilter);',
  "  const listed = filter === 'done' ? 'done' : 'all';",
  '  return { filter, setFilter, listed };',
  '}',
  '',
].join('\n');

/** A component that lists by what the hook computes, which changes make it compute otherwise. */
export const LISTING = 'components/listing.reactive.tsx';
export const LISTING_SOURCE = [
  "import type { TodoFilter } from '@/navigation';",
  "import TodoResults from '@/components/todo-results.reactive';",
  "import { useListed } from '@/hooks/use-listed';",
  '',
  'export default function Listing({ projectId, initialFilter }: { projectId: string; initialFilter: TodoFilter }) {',
  '  const { filter, setFilter, listed } = useListed(initialFilter);',
  '  const shown = listed;',
  '  return (',
  '    <section>',
  '      <button type="button" onClick={() => setFilter(\'done\')}>{filter}</button>',
  '      <TodoResults projectId={projectId} filter={shown} />',
  '    </section>',
  '  );',
  '}',
  '',
].join('\n');

/** A component that shows the detail of each panel open: a list site, which changes make otherwise. */
export const PANELS_LIST = 'components/panels-list.reactive.tsx';
export const PANELS_LIST_SOURCE = [
  "import { PanelCard } from '@/controls/todo-panels';",
  "import TodoDetails from '@/components/todo-details.reactive';",
  "import { initialPanelsFor } from '@/domain/todo-panels';",
  "import { useTodoPanels } from '@/hooks/use-todo-panels';",
  '',
  'export default function PanelsList({ projectId, initialSelectedId }: { projectId: string; initialSelectedId: string }) {',
  '  const initialPanels = initialPanelsFor(initialSelectedId);',
  '  const { panels, closeAll } = useTodoPanels(initialPanels);',
  '  return (',
  '    <section>',
  '      <button type="button" onClick={closeAll}>close</button>',
  '      {panels.map((panel) => (',
  '        <PanelCard key={panel.panelId} panelId={panel.panelId} todoId={panel.todoId}>',
  '          <TodoDetails projectId={projectId} id={panel.todoId} />',
  '        </PanelCard>',
  '      ))}',
  '    </section>',
  '  );',
  '}',
  '',
].join('\n');

/** The list's callback, which a change writes another way. */
export const PANEL_MAP = '      {panels.map((panel) => (';
/** The list's keyed card, which a change keys another way. */
export const PANEL_CARD =
  '        <PanelCard key={panel.panelId} panelId={panel.panelId} todoId={panel.todoId}>';
/** The list's item element, which a change renders of something else. */
export const PANEL_DETAIL = '          <TodoDetails projectId={projectId} id={panel.todoId} />';

/** A list refused for `what`: the panels' list, `from` changed `to`, refused at `marker` for `reason`. */
export function panelsRefused(
  what: string,
  change: { readonly from: string; readonly to: string; readonly marker: string },
  reason: string,
): Refused {
  return {
    ...change,
    file: PANELS_LIST,
    original: PANELS_LIST_SOURCE,
    reason,
    what,
  };
}

/** The TodoEditor's reactive child, which a change renders another way. */
export const COMMANDS = '      <TodoCommands projectId={projectId} id={id} />';
/** The TodoEditor's binding of its row, a reference of its columns. */
export const ROW =
  '  const todo = db.todos.where(and(eq(todos.id, id), eq(todos.projectId, projectId)));';
/** The TodoEditor's states between its reference and its memo. */
export const STATES = [
  '  const [title, setTitle] = useReactiveState(todo.title);',
  '  const [completed, setCompleted] = useReactiveState(todo.completed);',
  '  const [step, setStep] = useReactiveState(1);',
  '  const [expanded, setExpanded] = useReactiveState(false);',
].join('\n');
/** The TodoEditor's state of its own memo, which a change starts another way. */
export const DRAFT = "  const [draft, setDraft] = useReactiveState('');";
/** The TodoEditor's reactive child, rendered of its memo. */
export const OF_DRAFT = [
  COMMANDS,
  '      <TodoCommands projectId={projectId} id={draft} />',
] as const;

/** The TodoEditor's call of `useEstimate`, which a change writes inline. */
export const INLINE = '  const [estimate, increase] = useEstimate(todo.estimate, step);';
export const HOOK_IMPORT = "import { useEstimate } from '@/hooks/use-estimate';";
export const ADD_ESTIMATE = [
  HOOK_IMPORT,
  "import { addEstimate } from '@/domain/estimate';",
] as const;

/** What a row expects of the one refusal of its compile, and that refusal. */
interface Compared {
  readonly expected: Readonly<Record<string, unknown>>;
  readonly refusal: ReactiveCompileError;
}

/**
 * The one refusal of a compile of the application with `row`'s change — each of its applications
 * kept in `apps` for the suite to remove — and what the row expects of it: the file, the place of
 * its marker in the changed source, and its reason.
 */
export async function refusedBy(
  row: Refused,
  { apps, compile }: ReturnType<typeof compilerApplications>,
): Promise<Compared> {
  const { also, beside = {}, file, from, marker, original, reason, to } = row;
  const once = variant(original ?? (await source(file)), from, to);
  const changed = also === undefined ? once : variant(once, ...also);
  const app = await application({ ...beside, [file]: changed });
  apps.push(app);
  return {
    expected: {
      ...positionOf(changed, marker),
      fileName: file,
      name: 'ReactiveCompileError',
      reason: expect.stringContaining(reason) as unknown,
    },
    refusal: refusalOf(compile(app)),
  };
}
