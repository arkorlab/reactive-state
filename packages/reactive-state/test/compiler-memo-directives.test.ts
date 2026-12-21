import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Compiled, compileApp, openTypeScript } from '../src/compiler/index.ts';
import {
  type Application,
  application,
  removed,
  source,
  variant,
  variantApplication,
} from './fixtures/application.ts';
import { NO_AUTHORITY_FILES, noAuthorityApp } from './support/no-authority-app.ts';

/**
 * The React Compiler's directives a component gives — `'use memo'` and `'use no memo'`, at the top
 * of its file or of its body — carried to the Client Components the compile writes of it
 * (`memo-directives.ts`): `'use no memo'` at the top of each client's module, `'use memo'` at the
 * top of each component function a client's module declares, and nothing anywhere else. Of every
 * component of the fixture's application with its independent controls
 * (`probe-nested-controls`), compiled whole three times — with neither, and with each at the top of
 * every file — and of the private children the compile writes of other shapes: a pair of controlled
 * fields beside a disclosure, a local disclosure and the counter after it, a filtered list, client
 * regions and a read-only summary.
 */

// Three compiles of the fixture's whole application, which a loaded machine runs past a minute.
vi.setConfig({ hookTimeout: 300_000, testTimeout: 300_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));

/** A component function a client's module declares at its top level, by its name. */
const TOP_FUNCTION = /^(?:export default )?function (?<name>[\w$]+)\(/u;

/** The directives, as a line of an output writes each. */
const OPT_IN = "'use memo';";
const OPT_OUT = "'use no memo';";

/** What a compile of the fixture's application was given at the top of each component's file. */
type Given = 'nothing' | 'use memo' | 'use no memo';

/** A component function of a client's module: what it opens with, and whether it is rendered. */
interface Opened {
  readonly file: string;
  readonly name: string;
  readonly next: string;
  /** Whether it is the module's default, one it exports by name, or one it renders as an element. */
  readonly rendered: boolean;
}

/** Every `.reactive.tsx` file under `directory`, by its absolute path. */
async function componentsUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.reactive.tsx'))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** The text of `compiled`'s outputs by their paths from `outDir`, its build id written as `BUILD`. */
function outputsOf(compiled: Compiled, outDir: string): Map<string, string> {
  const outputs = new Map<string, string>();
  for (const [file, text] of compiled.outputs) {
    outputs.set(path.relative(outDir, file), text.replaceAll(compiled.buildId, 'BUILD'));
  }
  return outputs;
}

/** What a client's module exports by name — the controls a view renders. */
function exportedNames(lines: readonly string[]): ReadonlySet<string> {
  const names = new Set<string>();
  const opening = 'export { ';
  const closing = ' };';
  for (const line of lines) {
    if (line.startsWith(opening) && line.endsWith(closing)) {
      const listed = line.slice(opening.length, -closing.length).split(', ');
      for (const each of listed) {
        names.add(each.split(' as ', 1)[0] ?? each);
      }
    }
  }
  return names;
}

/** Each component function the client `text` declares at its top level, in order. */
function openedIn(file: string, text: string): Opened[] {
  const lines = text.split('\n');
  const exported = exportedNames(lines);
  return lines.flatMap((line, index) => {
    const name = TOP_FUNCTION.exec(line)?.groups?.['name'];
    if (name === undefined) {
      return [];
    }
    const element = [' ', '>', '/'].some((after) => text.includes(`<${name}${after}`));
    const rendered = line.startsWith('export') || exported.has(name) || element;
    return [{ file, name, next: lines[index + 1]?.trim() ?? '', rendered }];
  });
}

/** How many lines of `text` are `'use memo'`. */
function optInsOf(text: string): number {
  return text.split('\n').filter((each) => each.trim() === OPT_IN).length;
}

/** The paths of `outputs`, in order. */
function sortedPaths(outputs: ReadonlyMap<string, string>): string[] {
  return [...outputs.keys()].toSorted((a, b) => a.localeCompare(b));
}

/** `text` without the lines that are the directive `line`, as a compile of none writes it. */
function without(text: string, line: string): string {
  return text
    .split('\n')
    .filter((each) => each.trim() !== line)
    .join('\n');
}

/** Each client's module of `outputs`, by its path. */
function clientsOf(outputs: ReadonlyMap<string, string>): (readonly [string, string])[] {
  return [...outputs].filter(([file]) => file.endsWith('.client.tsx'));
}

describe('the React Compiler’s directives of every component of an application', () => {
  let api: API;
  const apps: Application[] = [];
  const compiles = new Map<Given, Map<string, string>>();

  /** The fixture's application compiled with `given` at the top of each component's file. */
  async function compiledWith(given: Given): Promise<Map<string, string>> {
    const app = await variantApplication(['probe-nested-controls']);
    apps.push(app);
    if (given !== 'nothing') {
      const components = await componentsUnder(app.src);
      for (const file of components) {
        await writeFile(file, `'${given}';\n${await readFile(file, 'utf8')}`);
      }
    }
    const compiled = compileApp({
      api,
      appDir: app.appDir,
      outDir: app.out,
      share: false,
      shells: false,
      srcDir: app.src,
    });

    expect(compiled.refusals).toStrictEqual([]);

    return outputsOf(compiled, app.out);
  }

  function outputsGiven(given: Given): Map<string, string> {
    const outputs = compiles.get(given);
    if (outputs === undefined) throw new Error(`No compile of ${given}.`);
    return outputs;
  }

  beforeAll(async () => {
    api = openTypeScript();
    for (const given of ['nothing', 'use memo', 'use no memo'] as const) {
      compiles.set(given, await compiledWith(given));
    }
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    for (const app of apps.splice(0)) await removed(app);
  });

  it('writes the same files of each', () => {
    const plain = sortedPaths(outputsGiven('nothing'));

    expect(sortedPaths(outputsGiven('use memo'))).toStrictEqual(plain);
    expect(sortedPaths(outputsGiven('use no memo'))).toStrictEqual(plain);
  });

  it('opens each component function of each client with `use memo`, and nothing else', () => {
    const clients = clientsOf(outputsGiven('use memo'));
    const opened = clients.flatMap(([file, text]) => openedIn(file, text));

    expect(opened.filter((each) => each.next !== OPT_IN || !each.rendered)).toStrictEqual([]);
    // No other line is one: no nested function, nothing else of the module's.
    expect(clients.map(([file, text]) => [file, optInsOf(text)])).toStrictEqual(
      clients.map(([file, text]) => [file, openedIn(file, text).length]),
    );
    // An owner of each kind, its private children and the independent controls.
    expect(opened.map((each) => each.name)).toStrictEqual(
      expect.arrayContaining([
        'ClientRegion',
        'ClientRegion$2',
        'ControlledFields',
        'Control3',
        'FirstControl',
        'OwnProjectNote',
        'SecondControl',
        'TodoReadOnly',
        'TodoRow',
      ]),
    );
  });

  it('opens each client’s module with `use no memo`, after its `use client`', () => {
    const clients = clientsOf(outputsGiven('use no memo'));

    expect(clients.map(([file, text]) => [file, text.split('\n', 3).slice(1)])).toStrictEqual(
      clients.map(([file]) => [file, ["'use client';", OPT_OUT]]),
    );
    expect(clients.filter(([, text]) => text.includes(OPT_IN))).toStrictEqual([]);
  });

  it('writes the rest as it writes it of no directive', () => {
    const plain = outputsGiven('nothing');
    for (const [given, line] of [
      ['use memo', OPT_IN],
      ['use no memo', OPT_OUT],
    ] as const) {
      const outputs = [...outputsGiven(given)];
      const changed = outputs.filter(([file, text]) => {
        const written = file.endsWith('.client.tsx') ? without(text, line) : text;
        return written !== plain.get(file);
      });

      expect(changed).toStrictEqual([]);
    }
  });
});

/** A pair of controlled fields beside a local disclosure (`compiler-editor-fields.test.ts`). */
const EDITOR = [
  "import { eq } from 'drizzle-orm';",
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import { db } from '@/db';",
  "import { todos } from '@/schema';",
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

/** A local disclosure, and the counter after it (`compiler-local-disclosure.test.ts`). */
const COUNT = [
  "import { eq } from 'drizzle-orm';",
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import { db } from '@/db';",
  "import { todos } from '@/schema';",
  'export default function Count({ id }: { id: string }) {',
  '  const [count, setCount] = useReactiveState(db.todos.where(eq(todos.id, id)).estimate);',
  '  const [open, setOpen] = useReactiveState(false);',
  '  return <section><h2>Count</h2><button onClick={() => setOpen(previous => !previous)}>Details</button>',
  '    {open && <p>Details of this count.</p>}',
  '    <output>{count}</output>{/* keep */}<div><button onClick={() => setCount(previous => previous + count)}>Reset</button></div></section>;',
  '}',
].join('\n');

/** The row of a filtered keyed list, as the component's props type it. */
const ROW = '{ readonly id: string; readonly done: boolean; readonly title: string }';

/** A filtered keyed list in a private client (`compiler-filtered-list.test.ts`). */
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

/** Client regions, each of the state it reads alone (`compiler-client-regions.test.ts`). */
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

/** The components of other shapes, by the name of each one's file. */
const SHAPES = ['count', 'editor', 'filtered', 'panel', 'summary'] as const;

describe('the React Compiler’s directives of each private child the compile writes', () => {
  let api: API;
  const apps: Application[] = [];
  const clients = new Map<Given, ReadonlyMap<string, string>>();

  async function compiledWith(given: 'nothing' | 'use memo'): Promise<Map<string, string>> {
    const prefix = given === 'nothing' ? '' : `'${given}';\n`;
    const row = await source('components/todo-row.reactive.tsx');
    const summary = variant(
      row,
      "<Link href={projectHref(projectId, filter, id)}>{title || '無題'}</Link>",
      "<span>{title || '無題'}</span>",
    );
    const app = await application({
      'count.reactive.tsx': `${prefix}${COUNT}`,
      'editor.reactive.tsx': `${prefix}${EDITOR}`,
      'filtered.reactive.tsx': `${prefix}${FILTERED}`,
      'panel.reactive.tsx': `${prefix}${PANEL}`,
      'summary.reactive.tsx': `${prefix}${summary}`,
    });
    apps.push(app);
    const compiled = compileApp({
      api,
      appDir: app.appDir,
      outDir: app.out,
      share: false,
      shells: false,
      srcDir: app.src,
    });

    expect(compiled.refusals).toStrictEqual([]);

    const written = outputsOf(compiled, app.out);
    return new Map(SHAPES.map((name) => [name, written.get(`${name}.client.tsx`) ?? '']));
  }

  beforeAll(async () => {
    api = openTypeScript();
    clients.set('nothing', await compiledWith('nothing'));
    clients.set('use memo', await compiledWith('use memo'));
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    for (const app of apps.splice(0)) await removed(app);
  });

  it('opens each of them with `use memo`, and writes the rest as of no directive', () => {
    const plain = clients.get('nothing') ?? new Map<string, string>();
    const memo = [...(clients.get('use memo') ?? new Map<string, string>())];
    const opened = memo.flatMap(([file, text]) => openedIn(file, text));

    expect(opened.filter((each) => each.next !== OPT_IN || !each.rendered)).toStrictEqual([]);
    expect(memo.map(([file, text]) => [file, optInsOf(text)])).toStrictEqual(
      memo.map(([file, text]) => [file, openedIn(file, text).length]),
    );
    expect(memo.filter(([file, text]) => without(text, OPT_IN) !== plain.get(file))).toStrictEqual(
      [],
    );

    // A generic plan's private units, of the count, the panel and the summary, and today's children.
    const units = [
      ['Count', 'ClientRegion', 'ClientRegion$2'],
      ['Editor', 'EditorFields'],
      ['FilterControls', 'FilterControls$2'],
      ['Panel', 'ClientRegion', 'ClientRegion$2'],
      ['TodoRow', 'ClientRegion', 'ClientRegion$2'],
    ];

    expect(opened.map((each) => each.name)).toStrictEqual(units.flat());
  });
});

/** A component of the no-authority application with `directive` at the top of its body. */
function bodied(file: string, directive: string): string {
  const text = NO_AUTHORITY_FILES[file] ?? '';
  const opening = text.indexOf('{\n', text.indexOf('export default'));
  return `${text.slice(0, opening + 2)}  '${directive}';\n${text.slice(opening + 2)}`;
}

/** What a compile of the no-authority application wrote at `file`, a path in its outputs. */
function outputAt(compiled: Compiled, app: Application, file: string): string {
  const text = compiled.outputs.get(path.join(app.out, file));
  if (text === undefined) throw new Error(`No output ${file}.`);
  return text;
}

describe('the React Compiler’s directives of a component', () => {
  let api: API;
  const apps: Application[] = [];

  async function compiledOf(files: Readonly<Record<string, string>>): Promise<{
    readonly app: Application;
    readonly compiled: Compiled;
  }> {
    const app = await noAuthorityApp(PACKAGE, { ...NO_AUTHORITY_FILES, ...files });
    apps.push(app);
    const compiled = compileApp({
      api,
      appDir: app.appDir,
      authority: false,
      outDir: app.out,
      srcDir: app.src,
    });

    expect(compiled.refusals).toStrictEqual([]);

    return { app, compiled };
  }

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    for (const app of apps.splice(0)) await removed(app);
  });

  it('carries one at the top of the body as one at the top of the file, of neither side', async () => {
    const plain = await compiledOf({});
    const given = await compiledOf({
      'components/counter.reactive.tsx': bodied('components/counter.reactive.tsx', 'use memo'),
      'components/titled.reactive.tsx': bodied('components/titled.reactive.tsx', 'use no memo'),
    });
    const of = (file: string): string => outputAt(given.compiled, given.app, file);

    expect(of('components/counter.client.tsx')).toContain(
      ") {\n  'use memo';\n  const [count, setCount]",
    );
    expect(of('components/titled.client.tsx')).toMatch(
      /^\/\/ Generated[^\n]*\n'use client';\n'use no memo';\n/u,
    );
    // Neither side runs it: each root is as it is of no directive.
    expect(of('components/counter.root.tsx')).toBe(
      outputAt(plain.compiled, plain.app, 'components/counter.root.tsx'),
    );
    expect(of('components/titled.root.tsx')).toBe(
      outputAt(plain.compiled, plain.app, 'components/titled.root.tsx'),
    );
  });

  it.for([
    ['use memo', 'use no memo'],
    ['use no memo', 'use memo'],
  ] as const)(
    'takes `use no memo` of %s at the top of the file and %s in the body',
    async ([file, body]) => {
      const { app, compiled } = await compiledOf({
        'components/counter.reactive.tsx': `'${file}';\n${bodied('components/counter.reactive.tsx', body)}`,
      });
      const client = outputAt(compiled, app, 'components/counter.client.tsx');

      expect(client).toContain(`'use client';\n${OPT_OUT}\n`);
      expect(client).not.toContain(OPT_IN);
    },
  );

  it('keeps native hooks in their original module with its own directives', async () => {
    const hook = NO_AUTHORITY_FILES['hooks/use-title.ts'] ?? '';
    const { app, compiled } = await compiledOf({
      'hooks/use-title.ts': `'use client';\n${OPT_OUT}\n'use strict';\n${hook}`,
    });

    expect(compiled.outputs.has(path.join(app.out, 'hooks/use-title.ts'))).toBe(false);
    expect(outputAt(compiled, app, 'components/titled.client.tsx')).toContain(
      "from '@/hooks/use-title'",
    );
  });
});
