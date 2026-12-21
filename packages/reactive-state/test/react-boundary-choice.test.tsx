// @vitest-environment jsdom
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { BoundaryPlan } from '../src/compiler/boundary-plan.ts';
import { type BoundaryToPrint, choosePlansWith } from '../src/compiler/boundary-printing.ts';
import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { boundaryCandidates } from '../src/compiler/plan-boundary.ts';
import { type Elements, renderTree } from '../src/next/render.ts';
import type { ClientPart } from '../src/program.ts';

/**
 * What React renders of the plan a compile chooses of a component (`genericChoice`), beside its
 * source and beside today's plan: of components of React's own state alone, whose source React
 * renders as it is written. Each is compiled twice, with the plan the compile chooses and with
 * today's (`choosePlansWith`).
 */

/** The props of a component: of one that takes none, none. */
type Props = ClientPart['props'];

/** A module a person wrote: the component of a source, by itself. */
interface Source {
  readonly default: (props: Props) => ReactElement;
}

/** What each source imports of React, and of the module beside it (`HELD`). */
const IMPORTS = [
  "import { useCallback, useId, useId as makeId, useRef, useState } from 'react';",
  "import { focusField, focuser, useName, useName as nameOf } from '@/held';",
];

/** The module beside the sources: what a `ref` is of it, and a custom hook that asks for an id. */
const HELD = [
  "import { useId } from 'react';",
  'export function focusField(node: HTMLInputElement | null) { node?.focus(); }',
  'export const focuser = () => (node: HTMLInputElement | null) => { node?.focus(); };',
  'export function useName() { return [useId(), "name"].join("-"); }',
];

/**
 * A field whose `ref` is `value`, above a note whose state a private unit may own: React calls a
 * function the component makes at each render again at each, which focuses the field. `held` makes
 * what `value` reads.
 */
function focused(value: string, held = ''): readonly string[] {
  return [
    ...IMPORTS,
    'export default function Field() {',
    "  const [draft, setDraft] = useState('');",
    `  ${held}`,
    '  return <section>',
    `    <label>Search <input ref={${value}} defaultValue="a" /></label>`,
    '    <p>Static text between the two controls</p>',
    '    <textarea value={draft} onChange={(event) => setDraft(event.target.value)} />',
    '    <p>{draft.length} characters</p>',
    '  </section>;',
    '}',
  ];
}

const FOCUS = '(node: HTMLInputElement | null) => { node?.focus(); }';

/** Each `ref` of a function the component makes as it renders, by what holds it. */
const CALLED = {
  'a conditional': focused('draft === "b" ? undefined : focus', `const focus = ${FOCUS};`),
  'a constant': focused('focus', `const focus = ${FOCUS};`),
  'a constant of a constant': focused('first', `const focus = ${FOCUS}; const first = focus;`),
  'a member of an object': focused('refs.focus', `const refs = { focus: ${FOCUS} };`),
  'a `useCallback` of no list': focused('focus', `const focus = useCallback(${FOCUS});`),
  'a `useCallback` whose list makes another': focused(
    'focus',
    `const first = ${FOCUS}; const focus = useCallback(first, [first]);`,
  ),
  'what a call answers': focused('focuser()'),
};

/** Each `ref` React calls once, which the component keeps or its module does. */
const KEPT = {
  'a function of a module': focused('focusField'),
  'a `useCallback`': focused('focus', `const focus = useCallback(${FOCUS}, []);`),
  'a `useRef`': focused('field', 'const field = useRef<HTMLInputElement>(null);'),
};

/** A counter in a `<p>`, whose first children are `first`, and whose last are `last`. */
function counted(first: string, last = ''): readonly string[] {
  return [
    ...IMPORTS,
    'export default function Total() {',
    '  const [count, setCount] = useState(0);',
    `  return <p>${first}<button onClick={() => setCount(count + 1)}>+</button>${last}</p>;`,
    '}',
  ];
}

/** Each text at an end of the children a client renders, by where it stands. */
const TEXTS = {
  'a first space in braces': counted("{' '}Total: {count} "),
  'a first text of a space before it': counted(' Total: {count} '),
  'a first text of its own line': counted('\n    Total: {count}{" "}\n    '),
  'a last text of a space after it': counted('{count}', ' in all '),
  'a last text of its own line': counted('{count}', '\n    in all\n  '),
  'a text beside no space': counted('Total: {count}'),
};

/** A component whose own hook, `hook`, makes the `id` of a button beside a count. */
function identified(hook: string): readonly string[] {
  return [
    ...IMPORTS,
    'export default function Counter() {',
    '  const [n, setN] = useState(0);',
    `  const id = ${hook};`,
    '  return <>Count: {n}<button id={id} onClick={() => setN(n + 1)}>Add</button></>;',
    '}',
  ];
}

/** Each component whose own hook asks React for an id, by which. */
const IDS = {
  'a custom hook': identified('useName()'),
  'a custom hook by another name': identified('nameOf()'),
  'React’s `useId`': identified('useId()'),
  'React’s `useId` by another name': identified('makeId()'),
};

/**
 * A title the view alone shows, beside two controls that each read a whole prop: the view hands
 * each the part but the title, where a plan draws a client of each.
 */
const PARTED = [
  ...IMPORTS,
  'export default function Parted({ title, user }: { title: string; user: { name: string } }) {',
  '  const [first, setFirst] = useState(0);',
  '  const [second, setSecond] = useState(0);',
  '  return <section>',
  '    <h1>{title}</h1>',
  '    <div><button onClick={() => setFirst(first + 1)}>{user.name} {first}</button></div>',
  '    <p>Static text between the two controls</p>',
  '    <div><button onClick={() => setSecond(second + 1)}>{user.name} {second}</button></div>',
  '  </section>;',
  '}',
];

/** The props the part of `PARTED` carries. */
const PROPS = { title: 'Team', user: { name: 'Ada' } };

/** The files of `named`'s components, each by a name of no space. */
function filesOf(group: string, named: Readonly<Record<string, readonly string[]>>) {
  return Object.values(named).map((lines, at) => [`${group}-${String(at)}`, lines] as const);
}

/** The rows of `named`'s components: each by its name, and the file it is written in. */
function rowsOf(group: string, named: Readonly<Record<string, readonly string[]>>) {
  return Object.keys(named).map((name, at) => ({ file: `${group}-${String(at)}`, name }));
}

/** The finest cut the planner draws of `boundary`; none where it draws none. */
function finestOf({ build, input }: BoundaryToPrint): BoundaryPlan | undefined {
  return boundaryCandidates(input, build).find(({ kind }) => kind === 'finest')?.plan;
}

/** Where the focus is after `element`, hydrated, takes a letter in its note. */
function typed(element: ReactElement): string | undefined {
  const container = document.createElement('div');
  const sent = new DOMParser().parseFromString(renderToString(element), 'text/html');
  container.append(...sent.body.childNodes);
  document.body.append(container);
  const onRecoverableError = vi.fn<(error: unknown) => void>();
  render(element, { container, hydrate: true, onRecoverableError });
  if (onRecoverableError.mock.calls.length > 0) throw new Error('React rendered another tree.');
  const [field, note] = within(container).getAllByRole('textbox');
  note?.focus();
  if (note !== undefined) fireEvent.change(note, { target: { value: 'a' } });
  const named = new Map<Element | null | undefined, string>([
    [field, 'field'],
    [note, 'note'],
  ]);
  return named.get(document.activeElement);
}

describe('what React renders of the plan a compile chooses', () => {
  let root: string;

  /** Compiles each component below `out`. */
  function compile(out: string): void {
    const srcDir = path.join(root, 'src');
    const outDir = path.join(root, out);
    const compiled = compileApp({ appDir: path.join(srcDir, 'app'), outDir, srcDir });
    if (compiled.refusals.length > 0) throw new Error(JSON.stringify(compiled.refusals));
    // No alias of the compile's resolves in this run: what it wrote imports the module of the
    // sources as they are written.
    const outputs = new Map<string, string>();
    for (const [file, text] of compiled.outputs)
      outputs.set(file, text.replace('@/held', '../written/held.ts'));
    writeOutputs(outputs, outDir);
  }

  beforeAll(async () => {
    root = await mkdtemp(path.join(import.meta.dirname, '.boundary-choice-'));
    const srcDir = path.join(root, 'src');
    const asWritten = path.join(root, 'written');
    await mkdir(srcDir);
    await mkdir(asWritten);
    await writeFile(
      path.join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
    );
    const groups = [
      filesOf('called', CALLED),
      filesOf('kept', KEPT),
      filesOf('text', TEXTS),
      filesOf('id', IDS),
      [['parted', PARTED] as const],
    ];
    for (const [file, lines] of groups.flat()) {
      const text = lines.join('\n');
      await writeFile(path.join(srcDir, `${file}.reactive.tsx`), text);
      await writeFile(path.join(asWritten, `${file}.tsx`), text.replace('@/held', './held.ts'));
    }
    const held = HELD.join('\n');
    await writeFile(path.join(srcDir, 'held.ts'), held);
    await writeFile(path.join(asWritten, 'held.ts'), held);
    compile('chosen');
    try {
      choosePlansWith((_, today) => today);
      compile('todays');
      choosePlansWith((boundary, today) => finestOf(boundary) ?? today);
      compile('finest');
    } finally {
      choosePlansWith(undefined);
    }
  });

  afterEach(cleanup);

  afterAll(async () => rm(root, { force: true, recursive: true }));

  /** `file`'s component, of what the compile wrote below `out`. */
  async function compiledOf(out: string, file: string, props: Props = {}): Promise<ReactElement> {
    const { elements } = (await import(path.join(root, out, 'elements.ts'))) as {
      elements: Elements;
    };
    const part = { props, slots: {}, states: {} };
    const model = { component: file, key: 'it', kind: 'client', part } as const;
    return renderTree(model, elements) as ReactElement;
  }

  /** `file`'s component as it is written. */
  async function sourceOf(file: string, props: Props = {}): Promise<ReactElement> {
    const source = path.join(root, 'written', `${file}.tsx`);
    return createElement(((await import(source)) as Source).default, props);
  }

  it.each(rowsOf('called', CALLED))(
    'calls a ref the component makes at each render: $name',
    async ({ file }) => {
      const source = typed(await sourceOf(file));
      cleanup();

      expect(source).toBe('field');
      expect(typed(await compiledOf('chosen', file))).toBe(source);
    },
  );

  it.each(rowsOf('kept', KEPT))(
    'calls a ref kept over the renders once: $name',
    async ({ file }) => {
      const source = typed(await sourceOf(file));
      cleanup();

      expect(source).toBe('note');
      expect(typed(await compiledOf('chosen', file))).toBe(source);
    },
  );

  it.each(rowsOf('text', TEXTS))('writes the text of its source: $name', async ({ file }) => {
    const html = renderToString(await compiledOf('chosen', file));

    expect(html).toBe(renderToString(await sourceOf(file)));
  });

  it.each(rowsOf('id', IDS))('gives the ids of today’s plan: $name', async ({ file }) => {
    const html = renderToString(await compiledOf('chosen', file));

    expect(html).toBe(renderToString(await compiledOf('todays', file)));
  });

  it('declares what the view hands two clients of one part once', async () => {
    const html = renderToString(await compiledOf('finest', 'parted', PROPS));

    expect(html).toBe(renderToString(await sourceOf('parted', PROPS)));
  });
});
