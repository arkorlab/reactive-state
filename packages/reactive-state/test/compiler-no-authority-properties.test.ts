import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Compiled, compileApp, writeOutputs } from '../src/compiler/index.ts';
import { pathsLiteral } from '../src/compiler/object-literals.ts';
import { PROPERTY_BUILD_FILE, readPropertyBuild } from '../src/compiler/property-build-record.ts';
import { type Application, removed, typeCheck } from './fixtures/application.ts';
import { NO_AUTHORITY_FILES, noAuthorityApp } from './support/no-authority-app.ts';
import { SELECTION_FILES } from './support/no-authority-selection-app.ts';

/**
 * What a build that runs no authority writes of what its Client Components read of their props, of
 * The property analysis: each root that hands a client less than whole props names its build and the
 * paths each client reads (`RootReads`) — its own client's, through `renderPart`, and each Client
 * Component's its server part renders, through `renderTree` of a root of no state — and the record
 * of the build (`property-build.json`) holds what the framework's build must check before it says
 * so: the files the analysis read and the requests it resolved. A build that could not prove the
 * bundle resolves them as the compile does — of no `app` directory from the CLI, of a Babel
 * configuration — writes none, and neither does one whose clients read every prop whole.
 */

// A compile and a type check of their own each, which a loaded machine runs past five seconds.
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));

const apps: Application[] = [];

/** An application of `files`, which the suite removes after it. */
async function made(files: Readonly<Record<string, string>>): Promise<Application> {
  const app = await noAuthorityApp(PACKAGE, files);
  apps.push(app);
  return app;
}

/** The build of no authority of `app`, of its `app` directory unless told it is of none. */
function compiledOf(app: Application, placed = true): Compiled {
  const appDir = placed ? app.appDir : undefined;
  return compileApp({ appDir, authority: false, outDir: app.out, srcDir: app.src });
}

/** The text `compiled` writes of `file`, from its outputs' directory. */
function outputOf(compiled: Compiled, app: Application, file: string): string | undefined {
  return compiled.outputs.get(path.join(app.out, file));
}

/** Removes each application a suite made. */
async function removedAll(): Promise<void> {
  for (const each of apps.splice(0)) {
    await removed(each);
  }
}

describe('a build of no authority whose clients read part of their props', () => {
  let app: Application;
  let compiled: Compiled;

  beforeAll(async () => {
    app = await made(SELECTION_FILES);
    compiled = compiledOf(app);
    writeOutputs(compiled.outputs, app.out);
  });

  afterAll(removedAll);

  it('names its build and what the client reads in the root, of each item of a list', () => {
    expect(compiled.refusals).toStrictEqual([]);

    const root = outputOf(compiled, app, 'components/rows.root.tsx');

    expect(root).toContain(
      "import { clientPart, renderPart, type RootReads } from '@arkorlab/reactive-state/no-authority';",
    );
    expect(root).toContain(
      `const reads: RootReads = { build: "${compiled.buildId}", props: { "rows": [[null,"owner","name"],[null,"title"],[null,"id"]] } };`,
    );
    expect(root).toContain(
      '  return renderPart(Client, "components/rows", evaluate(props), reads);',
    );
  });

  it('hands what a server part of no state answers to `renderTree`, of what its clients read', () => {
    const root = outputOf(compiled, app, 'components/overview.root.tsx');

    expect(root).toContain(
      [
        "import { renderTree, type RootReads } from '@arkorlab/reactive-state/no-authority';",
        "import { LiveCard } from '@/components/live-card';",
        "import { readDocument } from '@/lib/rows';",
        '',
        'async function evaluate({ id }: { id: string }) {',
        '  const document = await readDocument(id);',
        '  return <LiveCard document={document} />;',
        '}',
        '',
        `const reads: RootReads = { build: "${compiled.buildId}", elements: [[LiveCard, { "document": [["entries",null,"name"],["title"]] }]] };`,
        '',
        'export default async function Overview(props: { id: string }) {',
        '  return renderTree(await evaluate(props), reads);',
        '}',
      ].join('\n'),
    );
  });

  it('records the build, and what its bundle must resolve as the compile did, last', async () => {
    const files = [...compiled.outputs.keys()];

    expect(files.at(-1)).toBe(path.join(app.out, PROPERTY_BUILD_FILE));
    await expect(readFile(path.join(app.out, PROPERTY_BUILD_FILE), 'utf8')).resolves.toBe(
      outputOf(compiled, app, PROPERTY_BUILD_FILE),
    );
    expect(readPropertyBuild(app.out)).toStrictEqual({
      buildId: compiled.buildId,
      config: '../tsconfig.json',
      generatedBy: '@arkorlab/reactive-state',
      propertyImports: {
        files: [
          '.reactive/components/overview.root.tsx',
          '.reactive/components/rows.client.tsx',
          '.reactive/components/rows.root.tsx',
          '.reactive/components/tagged.client.tsx',
          '.reactive/components/tagged.root.tsx',
          'src/components/live-card.tsx',
          'src/components/rows.reactive.tsx',
          'src/components/tagged.reactive.tsx',
        ],
        requests: [
          './rows.client',
          './rows.client.tsx',
          './tagged.client',
          './tagged.client.tsx',
          '@/components/live-card',
        ],
        // Each import the bundle must resolve as the compile did, by the module that imports it.
        resolutions: [
          {
            file: 'src/components/live-card.tsx',
            from: '.reactive/components/overview.root.tsx',
            request: '@/components/live-card',
          },
          {
            file: '.reactive/components/rows.client.tsx',
            from: '.reactive/components/rows.root.tsx',
            request: './rows.client',
          },
          {
            file: '.reactive/components/tagged.client.tsx',
            from: '.reactive/components/tagged.root.tsx',
            request: './tagged.client',
          },
        ],
      },
      root: '..',
      version: 2,
    });
  });

  it('writes what the application’s type check takes', () => {
    const checked = typeCheck(app);

    expect(`${checked.stdout}${checked.stderr}`).toBe('');
    expect(checked.status).toBe(0);
  });

  it('is the same build compiled again', () => {
    const again = compiledOf(app);

    expect(again.buildId).toBe(compiled.buildId);
    expect([...again.outputs]).toStrictEqual([...compiled.outputs]);
  });
});

describe('the record of a view that renders the client its bundle registers', () => {
  afterAll(removedAll);

  it('checks both imports from the root that selects the registered client', async () => {
    const app = await made({
      'components/card.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Card({ user }: { user: { name: string; secret: string } }) {',
        '  const [open, setOpen] = useState(false);',
        "  return <section><h2>Heading</h2><button onClick={() => setOpen(!open)}>{open ? user.name : 'Show'}</button></section>;",
        '}',
      ].join('\n'),
    });
    const compiled = compiledOf(app);

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, app.out);
    const root = outputOf(compiled, app, 'components/card.root.tsx');

    expect(root).toContain("import Registered from './card.client';");
    expect(root).toContain("import Client from './card.client.tsx';");
    expect(root).toContain(
      'const Selected = (Object.is(Registered, Client) ? View : Registered) as typeof View;',
    );
    expect(root).toContain('renderPart(Selected, "components/card", evaluate(props), reads)');

    const record = readPropertyBuild(app.out);

    expect(record?.propertyImports.requests).toStrictEqual(['./card.client', './card.client.tsx']);
    expect(record?.propertyImports.files).not.toContain('.reactive/components/card.view.tsx');
    expect(record?.propertyImports.resolutions).toStrictEqual([
      {
        file: '.reactive/components/card.client.tsx',
        from: '.reactive/components/card.root.tsx',
        request: './card.client',
      },
      {
        file: '.reactive/components/card.client.tsx',
        from: '.reactive/components/card.root.tsx',
        request: './card.client.tsx',
      },
    ]);
  });
});

describe('what a build of no authority names of what its clients read', () => {
  afterAll(removedAll);

  it('changes with a helper a client reads, and its build with it', async () => {
    const app = await made(SELECTION_FILES);
    const before = compiledOf(app);
    const card = path.join(app.src, 'components/live-card.tsx');
    const text = await readFile(card, 'utf8');
    await writeFile(card, text.replace('<h2>{document.title}</h2>', '<h2>{document.body}</h2>'));
    const after = compiledOf(app);

    expect(after.buildId).not.toBe(before.buildId);
    expect(outputOf(after, app, 'components/overview.root.tsx')).toContain(
      '[[LiveCard, { "document": [["entries",null,"name"],["body"]] }]]',
    );
  });

  it('is none where the bundle may resolve otherwise, and its record is taken away', async () => {
    const app = await made(SELECTION_FILES);
    writeOutputs(compiledOf(app).outputs, app.out);

    expect(readPropertyBuild(app.out)).toBeDefined();

    // Of no `app` directory, from the CLI: the compile cannot tell how the bundler resolves.
    const unplaced = compiledOf(app, false);

    expect(outputOf(unplaced, app, PROPERTY_BUILD_FILE)).toBeUndefined();
    expect(outputOf(unplaced, app, 'components/rows.root.tsx')).not.toContain('RootReads');

    // Of a Babel configuration, which Next.js compiles the sources with in place of its own.
    await writeFile(path.join(app.root, '.babelrc'), '{}\n');
    const babel = compiledOf(app);

    expect(outputOf(babel, app, PROPERTY_BUILD_FILE)).toBeUndefined();
    expect(outputOf(babel, app, 'components/overview.root.tsx')).not.toContain('renderTree');

    writeOutputs(babel.outputs, app.out);

    expect(readPropertyBuild(app.out)).toBeUndefined();

    await rm(path.join(app.root, '.babelrc'));
  });

  it('takes away no file of that name it did not write', async () => {
    const app = await made(NO_AUTHORITY_FILES);
    const other = path.join(app.out, PROPERTY_BUILD_FILE);
    await mkdir(app.out, { recursive: true });
    await writeFile(other, '{ "tool": "another" }\n');
    writeOutputs(compiledOf(app).outputs, app.out);

    await expect(readFile(other, 'utf8')).resolves.toBe('{ "tool": "another" }\n');
    expect(readPropertyBuild(app.out)).toBeUndefined();
  });

  it('refuses a client module using authority state before recording property reads', async () => {
    const app = await made({
      ...NO_AUTHORITY_FILES,
      'components/chooser.reactive.tsx': [
        "import { Picker } from '@/hooks/picker';",
        '',
        'export default async function Chooser({ id }: { id: string }) {',
        "  const item = await Promise.resolve({ label: 'L' + id, secret: 'S' + id });",
        '  return <Picker item={item} />;',
        '}',
        '',
      ].join('\n'),
      'hooks/picker.tsx': [
        "'use client';",
        '',
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        '',
        'export function usePick(initial: string) {',
        '  const [value, setValue] = useReactiveState(initial);',
        '  return [value, setValue] as const;',
        '}',
        '',
        'export function Picker({ item }: { item: { label: string; secret: string } }) {',
        '  const [value] = usePick(item.label);',
        '  return <p>{value}</p>;',
        '}',
        '',
      ].join('\n'),
    });
    const compiled = compiledOf(app);

    expect(compiled.refusals).toMatchObject([
      {
        fileName: 'components/chooser.reactive.tsx',
        reason: expect.stringContaining('useReactiveState'),
      },
    ]);
    expect(compiled.outputs.size).toBe(0);
    expect(outputOf(compiled, app, PROPERTY_BUILD_FILE)).toBeUndefined();
  });

  it('is none of clients that read each prop whole, which write what they wrote', async () => {
    const app = await made(NO_AUTHORITY_FILES);
    const compiled = compiledOf(app);
    const naming = [...compiled.outputs].filter(([, text]) => text.includes('RootReads'));

    expect(outputOf(compiled, app, PROPERTY_BUILD_FILE)).toBeUndefined();
    expect(naming).toStrictEqual([]);
  });
});

describe('the paths a root writes of what a client reads', () => {
  it('write `__proto__` as a key the object holds, not its prototype', () => {
    const paths = JSON.parse('{"__proto__": [["a"]], "b": [[null]]}') as Record<
      string,
      (string | null)[][]
    >;

    expect(pathsLiteral(paths)).toBe('{ ["__proto__"]: [["a"]], "b": [[null]] }');
  });
});

/** What the probe rendered of a root, with the build defined and with none. */
interface Rendering {
  readonly whole: string;
  readonly selected: string;
}

/** What `rendered` holds of `name`. */
function of(rendered: ReadonlyMap<string, Rendering>, name: string): Rendering {
  const rendering = rendered.get(name);
  if (rendering === undefined) throw new Error(`The probe rendered no ${name}.`);
  return rendering;
}

describe('the roots of a build of no authority whose clients read part of their props', () => {
  let app: Application;

  /** What the probe renders of each root in `mode`, by its name. */
  function probed(mode: 'flight' | 'html'): ReadonlyMap<string, Rendering> {
    const probe = fileURLToPath(import.meta.resolve('./support/no-authority-selection.mjs'));
    const conditions = mode === 'flight' ? ['--conditions=react-server'] : [];
    const printed = execFileSync(process.execPath, [...conditions, probe, mode], {
      cwd: app.root,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'production' },
      timeout: 60_000,
    });
    return new Map(Object.entries(JSON.parse(printed) as Record<string, Rendering>));
  }

  beforeAll(async () => {
    app = await made(SELECTION_FILES);
    writeOutputs(compiledOf(app).outputs, app.out);
  });

  afterAll(removedAll);

  it('hand Flight less of each root where the build is defined', () => {
    const rendered = probed('flight');
    const larger = [...rendered].filter(
      ([, { selected, whole }]) => selected.length >= whole.length,
    );

    expect([...rendered.keys()]).toStrictEqual(['overview', 'rows', 'tagged']);
    expect(larger).toStrictEqual([]);
  });

  it('hand a client no more of a list’s items than it reads', () => {
    const rows = of(probed('flight'), 'rows');

    expect(rows.whole).toContain('which no client reads');
    expect(rows.whole).toContain('owner0@example.com');
    expect(rows.selected).not.toContain('which no client reads');
    expect(rows.selected).not.toContain('owner0@example.com');
    expect(rows.selected).toContain('{"id":"r0","owner":{"name":"Owner 0"},"title":"Row 0"}');
  });

  it('hand a Client Component the server part renders no more than it reads', () => {
    const overview = of(probed('flight'), 'overview');

    expect(overview.whole).toContain('The body of one');
    expect(overview.selected).not.toContain('The body of one');
    expect(overview.selected).not.toContain('one secret');
    // Of the keys the server part made, in its order: an object is copied, not put in order.
    expect(overview.selected).toContain(
      '{"document":{"entries":[{"name":"one entry"}],"title":"Document one"}}',
    );
  });

  it('render the same HTML either way, each client reading what it is handed', () => {
    const rendered = probed('html');
    const differing = [...rendered].filter(
      ([, { selected, whole }]) => selected !== whole || selected === '',
    );

    expect(differing).toStrictEqual([]);
    expect(of(rendered, 'rows').selected).toContain('Owner 19');
    expect(of(rendered, 'overview').selected).toContain('one entry');
  });
});
