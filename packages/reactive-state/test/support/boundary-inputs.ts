import { source, variant } from '../fixtures/application.ts';

/**
 * One input of each path the planners draw a boundary by, as the suite it is of writes it, for
 * `compiler-boundaries-yardstick.test.ts` to describe each path's boundary once: by the file of the
 * application it is written at (`planners/<name>.reactive.tsx`), the planner whose path drew its
 * boundary — as the plan the compile answered of it said (`compileComponent`) when the input was
 * added — and the suite named beside it.
 */

/** A planner's input: where it is written, the path that draws its boundary, its suite, its text. */
export interface PlannerInput {
  readonly file: string;
  readonly planner: string;
  readonly suite: string;
  readonly text: string;
}

const COUNTER_CARD = [
  "import {useState} from 'react';",
  'export default function CounterCard() {',
  '  const [count, setCount] = useState(0);',
  '  return (',
  '    <section className="card">{/* This heading labels the controls. */}<h2>Counter &amp; controls</h2>',
  '      <div><label data-testid="label">Count: <button onClick={() => setCount(count + 1)}>{count}</button></label></div>',
  '      <p>One click adds one.</p>',
  '    </section>',
  '  );',
  '}',
].join('\n');

const PANEL = [
  "import { useState } from 'react';",
  'export default function Panel() {',
  '  const [open, setOpen] = useState(false);',
  '  const [pinned, setPinned] = useState(false);',
  '  const label = open ? "Close" : "Open";',
  '  const toggle = () => setOpen(!open);',
  '  return <section><div><span onClick={toggle}>{label}</span>   <strong>{label}</strong></div><p>Divider</p><button onClick={() => setPinned(!pinned)}>{pinned ? "Unpin" : "Pin"}</button></section>;',
  '}',
].join('\n');

const CONTROLS = [
  "import { useState } from 'react';",
  'export default function Controls({ start: initial, step }: { start: boolean; step: number }) {',
  '  const seed = initial;',
  '  const [open, setOpen] = useState(seed);',
  '  const [pinned, setPinned] = useState(false);',
  '  const [count, setCount] = useState(0);',
  '  const toggle = () => setOpen(!open);',
  '  const increment = () => setCount(current => current + step);',
  '  return <section><h1>Controls</h1><button aria-pressed={open} onClick={toggle}>Details</button><h2>Preferences &amp; settings</h2><button aria-pressed={pinned} onClick={() => setPinned(!pinned)}>Pin</button><p>Count</p><button onClick={increment}>{count}</button></section>;',
  '}',
].join('\n');

/** The imports of a component whose states the authority starts of the database. */
const DATABASE = [
  "import { eq } from 'drizzle-orm';",
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import { db } from '@/db';",
  "import { todos } from '@/schema';",
];

const NOTES = [
  ...DATABASE,
  "import { TextInput } from '@/ui';",
  'export default function Notes() {',
  "  const [saved, setSaved] = useReactiveState(db.todos.where(eq(todos.id, 't1')).title);",
  "  const [draft, setDraft] = useReactiveState('');",
  "  const [owner] = useReactiveState(db.todos.where(eq(todos.id, 't2')).title);",
  '  return (',
  '    <section data-form-owner={owner}>',
  '      <h3>Notes</h3>',
  '      {/* Preserve the positions of all three children. */}',
  '      <TextInput aria-label="Saved" value={saved} onChange={setSaved} />',
  '      <label>Draft<textarea value={draft} onChange={event => setDraft(event.currentTarget.value)} /></label>',
  '    </section>',
  '  );',
  '}',
].join('\n');

const EDITOR = [
  ...DATABASE,
  "import { TextInput, Checkbox } from '@/ui';",
  'export default function Editor({ id }: { id: string }) {',
  '  const row = db.todos.where(eq(todos.id, id));',
  '  const [title, setTitle] = useReactiveState(row.title);',
  '  const [done, setDone] = useReactiveState(row.completed);',
  '  const [open, setOpen] = useReactiveState(false);',
  "  const status = done ? 'Done' : 'Open';",
  '  return <section>',
  '    <TextInput value={title} onChange={setTitle} />',
  '    <Checkbox checked={done} onCheckedChange={setDone} />',
  '    <p>{status}</p>',
  '    <button onClick={() => setOpen(value => !value)}>Details</button>',
  '    {open && <p>Editing: {id}</p>}',
  '  </section>;',
  '}',
].join('\n');

const COUNT = [
  ...DATABASE,
  'export default function Count({ id }: { id: string }) {',
  '  const [count, setCount] = useReactiveState(db.todos.where(eq(todos.id, id)).estimate);',
  '  const [open, setOpen] = useReactiveState(false);',
  '  return <section><h2>Count</h2><output>{count}</output><div><button onClick={() => setCount(0)}>Reset</button></div>',
  '    <button onClick={() => setOpen(previous => !previous)}>Details</button>',
  '    {open && <p>Details of this count.</p>}</section>;',
  '}',
].join('\n');

const ROW = '{ readonly id: string; readonly done: boolean; readonly title: string }';
const FILTERED = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  `export default function FilterControls({ initial }: { initial: readonly [${ROW}, ${ROW}] }) {`,
  '  const [all] = useReactiveState(initial);',
  '  const [hide, change] = useReactiveState(false);',
  '  const visible = hide ? all.filter(record => !record.done) : all;',
  '  return <section className="filter"><label><input type="checkbox" checked={hide} onChange={e => change(e.currentTarget.checked)} /> Hide done</label>',
  '    {/* retained */}',
  '    <ul data-testid="filtered">{visible.map(item => (<li key={item.id}>{item.title}</li>))}</ul></section>;',
  '}',
].join('\n');

const SUBSCRIBED = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  'export default function Panel({ title: caption, note, suffix: end, initial }: { title: string; note: string; suffix: string; initial: string }) {',
  '  const [draft, setDraft] = useReactiveState(initial);',
  '  const next = (): typeof caption => draft + end;',
  '  return <section><h2>{caption}</h2><p>{note}</p><div><output>{draft}</output><button onClick={() => setDraft(next())}>Append</button></div></section>;',
  '}',
].join('\n');

/** The import of the component a fixed slot renders. */
const COMMANDS = "import Commands from '@/components/todo-commands.reactive';";

/** Two owners of disjoint states around a fixed slot (`compiler-independent-controls`). */
const OWNERS = [
  "import { useState } from 'react';",
  COMMANDS,
  'export default function Panel() {',
  '  const [n, setN] = useState(0);',
  '  const [open, setOpen] = useState(false);',
  '  const inc = () => setN(n + 1);',
  '  const toggle = () => setOpen(!open);',
  '  return <section><div><span>{n}</span><button onClick={inc}>+</button></div><Commands projectId="p" id="fixed" /><aside><button onClick={toggle}>{open ? \'Close\' : \'Open\'}</button></aside></section>;',
  '}',
].join('\n');

/** Two counters after a fragment-wrapped fixed slot (`compiler-client-regions`, `buttons-after`). */
const SLOT_SIBLINGS = [
  "import { useState } from 'react';",
  COMMANDS,
  'export default function Panel() {',
  '  const [a, sa] = useState(0);',
  '  const [b, sb] = useState(0);',
  '  return <section><><><Commands projectId="p" id="fixed" /></></><button onClick={() => sa(a + 1)}>{a}</button><button onClick={() => sb(b + 1)}>{b}</button></section>;',
  '}',
].join('\n');

/** A dynamic site beside its control under a literal host (`compiler-client-subtree`, `with-site`). */
const SITE = [
  "import {useReactiveState} from '@arkorlab/reactive-state';",
  COMMANDS,
  'export default function Board() {',
  "  const [selected,setSelected] = useReactiveState<string>('first');",
  '  return <section><h2>Board</h2><div>',
  '    <button onClick={() => setSelected("second")}>{selected}</button>',
  '    <Commands projectId="p" id={selected} />',
  '  </div></section>;',
  '}',
].join('\n');

const BUTTON = [
  "import { useState } from 'react';",
  'export default function Counter({ initialSize: size, title }: { initialSize: number; title: string }) {',
  '  const seed = size;',
  '  const [count, setCount] = useState(seed);',
  '  const add = () => setCount(current => current + size);',
  '  return <section><h1>{title}</h1><button onClick={add}>{count}</button></section>;',
  '}',
].join('\n');

/** A static host inside a region's button, larger than the one before it (`nested`). */
const FIXED_CHILD = [
  "import { useState } from 'react';",
  'export default function Panel() {',
  '  const [fixedMarkup, increment] = useState(0);',
  '  const [b, setB] = useState(1);',
  "  return <section><button onClick={() => increment(fixedMarkup + 1)}><span><em>Fixed</em></span>  {/* keep */}{' '}  <aside><h2>Rating</h2><p>Use the button</p></aside>{fixedMarkup}</button><p>Other</p><button onClick={() => setB(b + 1)}>{b}</button></section>;",
  '}',
].join('\n');

const BOUND_PAIR = [
  ...DATABASE,
  'export default function Fields({ id }: { id: string }) {',
  '  const row = db.todos.where(eq(todos.id, id));',
  '  const [done, setDone] = useReactiveState(row.completed);',
  '  const [title, setTitle] = useReactiveState(row.title);',
  '  return <>',
  '    <input type="checkbox" aria-label="Done" checked={done} onChange={event => setDone(event.currentTarget.checked)} />',
  '    <input className="title" maxLength={200} value={title} onChange={e => setTitle(e.currentTarget.value)} />',
  '  </>;',
  '}',
].join('\n');

/** States of React's own of three spellings, and a literal the compile lowers to one. */
const LOWERED = [
  "import {eq} from 'drizzle-orm';",
  "import React, {useState as useLocal} from 'react';",
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import {db} from '@/db';",
  "import {todos} from '@/schema';",
  'export default function Mixed({id}:{id:string}) {',
  '  const [first, setFirst] = useLocal<string>();',
  '  const trimmed = (first ?? id).trim();',
  '  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);',
  '  const [middle] = React.useState(() => new Set([id]));',
  '  const [active] = useReactiveState(true);',
  '  const caption = active ? title : trimmed;',
  '  const [last] = useLocal(caption);',
  '  return <button onClick={() => { setFirst(old => old ?? id); setTitle(id); }}>{middle.size}{last}</button>;',
  '}',
].join('\n');

/** A display constant moved to the client and a row back to the authority (`both`). */
const PLACED = [
  "import { and, eq } from 'drizzle-orm';",
  "import { useState } from 'react';",
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import { db } from '@/db';",
  "import { projects, todos } from '@/schema';",
  'export default function Editor({ id, compact, allowed }: { id: string; compact: boolean; allowed: boolean }) {',
  '  if (!allowed) return <p>Locked</p>;',
  "  const label = compact ? 'Edit' : 'Edit title';",
  '  const [open, setOpen] = useState(false);',
  '  const row = db.todos.where(eq(todos.id, id));',
  '  const [title, setTitle] = useReactiveState(row.title);',
  '  return <button onClick={() => { setOpen(!open); setTitle(label); }}>{open ? title : label}</button>;',
  '}',
].join('\n');

/** The planners' inputs, each by the path that draws its boundary, with its suite, file and text. */
export async function plannerInputs(): Promise<readonly PlannerInput[]> {
  const readOnly = await source('components/todo-readonly.reactive.tsx');
  const row = await source('components/todo-row.reactive.tsx');
  const publication = await source('components/publication-settings.reactive.tsx');
  const span = variant(
    row,
    "<Link href={projectHref(projectId, filter, id)}>{title || '無題'}</Link>",
    "<span>{title || '無題'}</span>",
  );
  const form = '<form action={publishBoard.bind(null, projectId)}>';
  return [
    { file: 'counter-card', planner: 'kept-subtree', suite: 'client-subtree', text: COUNTER_CARD },
    { file: 'panel', planner: 'client-regions', suite: 'client-regions', text: PANEL },
    {
      file: 'controls',
      planner: 'independent-controls',
      suite: 'independent-controls',
      text: CONTROLS,
    },
    {
      file: 'caption',
      planner: 'read-only-heading',
      suite: 'readonly-heading',
      text: variant(readOnly, '<p>閲覧のみ</p>', '<p>閲覧のみ {id}</p>'),
    },
    {
      file: 'interleaved',
      planner: 'read-only-tail',
      suite: 'readonly-tail',
      text: variant(
        span,
        'const [title] = useReactiveState(todo.title);\n  const [completed] = useReactiveState(todo.completed);',
        'const [completed] = useReactiveState(todo.completed);\n  const [title] = useReactiveState(todo.title);',
      ),
    },
    { file: 'notes', planner: 'controlled-fields', suite: 'controlled-fields', text: NOTES },
    { file: 'editor', planner: 'editor-fields', suite: 'editor-fields', text: EDITOR },
    { file: 'count', planner: 'local-disclosure', suite: 'local-disclosure', text: COUNT },
    { file: 'filtered', planner: 'filtered-list', suite: 'filtered-list', text: FILTERED },
    {
      file: 'commented',
      planner: 'field-form-inputs',
      suite: 'field-form-inputs',
      text: variant(publication, form, `{/* Publish the current project. */}\n      ${form}`),
    },
    {
      file: 'subscribed',
      planner: 'project-client-input',
      suite: 'projected-owner',
      text: SUBSCRIBED,
    },
    { file: 'owners', planner: 'public-boundaries', suite: 'independent-controls', text: OWNERS },
    {
      file: 'slot-siblings',
      planner: 'fixed-slot-plan',
      suite: 'client-regions',
      text: SLOT_SIBLINGS,
    },
    { file: 'site', planner: 'site-owner', suite: 'client-subtree', text: SITE },
    { file: 'button', planner: 'button-input', suite: 'single-button-inputs', text: BUTTON },
    {
      file: 'fixed-child',
      planner: 'fixed-region-child',
      suite: 'fixed-region-child',
      text: FIXED_CHILD,
    },
    {
      file: 'bound-pair',
      planner: 'bound-input-pair',
      suite: 'direct-state-inputs',
      text: BOUND_PAIR,
    },
    { file: 'lowered', planner: 'native-local-states', suite: 'native-state', text: LOWERED },
    { file: 'placed', planner: 'constant-placement', suite: 'constant-placement', text: PLACED },
    {
      file: 'whole',
      planner: 'whole-client',
      suite: 'independent-controls',
      text: variant(OWNERS, 'setOpen(!open)', 'setOpen(!open && n > 0)'),
    },
  ];
}
