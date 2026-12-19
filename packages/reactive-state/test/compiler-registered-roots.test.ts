import { realpathSync } from 'node:fs';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  type Compiled,
  compileApp,
  type CompileOptions,
  openTypeScript,
} from '../src/compiler/index.ts';
import { moduleResolutionsOf } from '../src/compiler/module-resolutions.ts';
// This suite compiles the fixture's application of D1 (`reactiveDb` of a Drizzle schema of
// SQLite's tables), its own sources.
import { type Application, application, source, removed, variant } from './fixtures/application.ts';

/**
 * The modules a build's outputs import by a name the build was given — a `'use server'` module
 * named `*.operations.ts`, which nothing need import, or one a component imports for a type alone;
 * the database's module; the host's session source, its applier of a session change and its
 * preparation of an operation — are files the application runs: what a function of one writes into
 * what a route reads keeps the route's document from being shared, as a write of any other file
 * the application runs does. Of a build that shares alone: one that shares nothing resolves and
 * reads none of them for it.
 */

const BOARD = '/boards/[projectId]';
const PUBLIC_BOARD = 'components/public-board.reactive.tsx';
const PUBLICATION = 'publication.ts';
/** Why nothing is shared of a build whose application turned sharing off. */
const SHARING_OFF = 'the application turned sharing off (`share: false`)';

/** A source file of `lines`. */
function file(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

/** A `Map` a module holds, and what the board's module of authorization reads of it. */
const HITS = file('export const hits = new Map<string, number>();');
const SEEN = file(
  "import { hits } from '@/state/hits';",
  'export function seen(id: string) {',
  '  return hits.get(id);',
  '}',
);
/** A module of server operations nothing imports, whose operation changes the `Map`. */
const HIT = file(
  "'use server';",
  '',
  "import { hits } from '@/state/hits';",
  '',
  'export async function hit(id: string): Promise<void> {',
  '  hits.set(id, 1);',
  '}',
);

/** An object a module holds, and what the board's module of authorization reads of it. */
const SERVICES = file('export const services: { label?: string } = {};');
const LABEL = file(
  "import { services } from '@/state/services';",
  'export function label() {',
  '  return services.label;',
  '}',
);
/** A module of server operations nothing imports, whose operation writes a member of the object. */
const RELABEL = file(
  "'use server';",
  '',
  "import { services } from '@/state/services';",
  '',
  'export async function relabel(label: string): Promise<void> {',
  '  services.label = label;',
  '}',
);

/** A module's object, and a layout around the board's page that reads it. */
const BOX = file("export const box = { viewer: '' };");
const READING_LAYOUT = file(
  "import type { ReactNode } from 'react';",
  "import { box } from '@/viewer-box';",
  '',
  'export default function Layout({ children }: { children: ReactNode }) {',
  '  return <section data-viewer={box.viewer}>{children}</section>;',
  '}',
);
const READ_BY_LAYOUT = { 'app/boards/layout.tsx': READING_LAYOUT, 'viewer-box.ts': BOX };

/** A module of the host's whose function `name` writes the object, `value` each call. */
function writing(name: string, value = 'request'): string {
  return file(
    "import { box } from '@/viewer-box';",
    '',
    `export async function ${name}(): Promise<null> {`,
    `  box.viewer = '${value}';`,
    '  return null;',
    '}',
  );
}

/** A module of server operations nothing imports, whose operation commits to the database alone. */
const ARCHIVE = file(
  "'use server';",
  '',
  "import { eq } from 'drizzle-orm';",
  '',
  "import { requireUser } from '@/auth';",
  "import { orm } from '@/db';",
  "import { projects } from '@/schema';",
  '',
  'export async function archive(projectId: string): Promise<void> {',
  '  await requireUser();',
  '  await orm.update(projects).set({ published: false }).where(eq(projects.id, projectId));',
  '}',
);

/** What the host tells a compile of a case, beside its directories. */
type Host = Pick<
  CompileOptions,
  'database' | 'prepareOperation' | 'session' | 'sessionChange' | 'share'
>;

/** The three modules a host names, each of a function that writes what the layout reads. */
const HOSTED: Readonly<Record<string, string>> = {
  'host/prepare.ts': writing('prepareOperation'),
  'host/session-change.ts': writing('applySessionChange'),
  'host/session.ts': writing('session'),
};
const HOST: Host = {
  prepareOperation: '@/host/prepare#prepareOperation',
  session: '@/host/session#session',
  sessionChange: '@/host/session-change#applySessionChange',
};

interface Compile {
  readonly app: Application;
  readonly compiled: Compiled;
}

/** Where a case compiles the application otherwise than at its own directories, from its root. */
interface Placed {
  /** The source directory, the app directory inside it: a little application beside the fixture's. */
  readonly src?: string;
  /** The output directory. */
  readonly out?: string;
}

/** Whether the board's document is shared, and why not, as the compile's manifest says it. */
function boardOf({ compiled }: Compile): {
  readonly private: string | undefined;
  readonly shared: boolean;
} {
  const route = compiled.manifest?.routes.find((each) => each.route === BOARD);
  if (route === undefined || !('shared' in route)) {
    throw new Error(`The compile registered no ${BOARD} route of a root.`);
  }
  return { private: route.private, shared: route.shared };
}

/** The files of the application's a compile read, each by its path in the source directory. */
function readOf({ app, compiled }: Compile): readonly string[] {
  const src = realpathSync(app.src);
  return [...compiled.reads.keys()].map((each) => path.relative(src, each));
}

/** Why the board is not shared where `writer` writes `name` of `holder` between calls. */
function written(name: string, holder: string, writer: string): string {
  return `reads \`${name}\` of \`${holder}\`, which \`${writer}\` writes between calls: what one request leaves there, another's reads`;
}

describe('the modules a build registers by name', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(apps.map(async (app) => removed(app)));
  });

  /** The application with `files` over its own, compiled as `host` tells, no route judged more. */
  async function compiledWith(
    files: Readonly<Record<string, string>>,
    host: Host = {},
    placed: Placed = {},
  ): Promise<Compile> {
    const app = await application(files);
    apps.push(app);
    const srcDir = path.join(app.root, placed.src ?? 'src');
    const compiled = compileApp({
      api,
      appDir: path.join(srcDir, 'app'),
      outDir: path.join(app.root, placed.out ?? '.reactive'),
      shells: false,
      srcDir,
      ...host,
    });

    expect(compiled.refusals).toStrictEqual([]);

    return { app, compiled };
  }

  it('counts what an operation of a module nothing imports changes of a `Map`', async () => {
    const compile = await compiledWith({
      'actions/hit.operations.ts': HIT,
      [PUBLICATION]: `${await source(PUBLICATION)}\n${SEEN}`,
      'state/hits.ts': HITS,
    });

    expect(boardOf(compile)).toStrictEqual({
      private: written('hits', 'state/hits.ts', 'actions/hit.operations.ts'),
      shared: false,
    });
  });

  it('counts what an operation of a module nothing imports writes of an object', async () => {
    const compile = await compiledWith({
      'actions/boot.operations.ts': RELABEL,
      [PUBLICATION]: `${await source(PUBLICATION)}\n${LABEL}`,
      'state/services.ts': SERVICES,
    });

    expect(boardOf(compile)).toStrictEqual({
      private: written('services', 'state/services.ts', 'actions/boot.operations.ts'),
      shared: false,
    });
  });

  it('counts what an operation of a module a component imports for a type alone writes', async () => {
    const typed = variant(
      variant(
        await source(PUBLIC_BOARD),
        "import { requirePublishedProject } from '@/publication';",
        "import { requirePublishedProject } from '@/publication';\nimport type { Hit } from '@/actions/hit';",
      ),
      '  projectId: string;\n}) {',
      '  projectId: string;\n  hit?: Hit;\n}) {',
    );
    const compile = await compiledWith({
      // Registered as its importer's, of no name the authority registers a module by, and of no
      // import that is left as the application runs.
      'actions/hit.ts': `${HIT}\nexport type Hit = { id: string };\n`,
      [PUBLIC_BOARD]: typed,
      [PUBLICATION]: `${await source(PUBLICATION)}\n${SEEN}`,
      'state/hits.ts': HITS,
    });

    expect(compile.compiled.manifest?.operations).toHaveProperty(['actions/hit']);
    expect(boardOf(compile)).toStrictEqual({
      private: written('hits', 'state/hits.ts', 'actions/hit.ts'),
      shared: false,
    });
  });

  it.each([
    { host: {}, module: 'host/session.ts', named: '@/host/session#session', option: 'session' },
    {
      host: {},
      module: 'host/session-change.ts',
      named: '@/host/session-change#applySessionChange',
      option: 'sessionChange',
    },
    // A preparation is named with the application's own session source, which here is a package's:
    // no file of the application's, so nothing of it is read.
    {
      host: { session: '@acme/sign-in#session' },
      module: 'host/prepare.ts',
      named: '@/host/prepare#prepareOperation',
      option: 'prepareOperation',
    },
    // By its path from the outputs, as `<out>/request-session.ts` exports it again: no path from
    // the source directory, nor from the application's root.
    {
      host: {},
      module: 'host/session.ts',
      named: '../../src/host/session#session',
      option: 'session',
      out: 'built/.reactive',
    },
  ] as const)(
    'counts what a function of the host’s module writes: $option of $named',
    async ({ host, module, named, option, ...placed }) => {
      const files = { ...READ_BY_LAYOUT, ...HOSTED };
      const compile = await compiledWith(files, { [option]: named, ...host }, placed);

      expect(boardOf(compile)).toStrictEqual({
        private: written('box', 'viewer-box.ts', module),
        shared: false,
      });
      // Read, and so in the build's id, though nothing of the application's imports it.
      expect(readOf(compile)).toContain(module);
    },
  );

  it('counts what a function of the database’s module writes, which nothing imports', async () => {
    const compile = await compiledWith(
      {
        'lean/app/boards/[projectId]/page.tsx': file(
          "import Board from '@/lean/board.reactive';",
          '',
          'export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {',
          '  const { projectId } = await params;',
          '  return <Board projectId={projectId} />;',
          '}',
        ),
        'lean/board.reactive.tsx': file(
          "import { box } from '@/lean/viewer-box';",
          '',
          'export default function Board({ projectId }: { projectId: string }) {',
          '  return <p data-viewer={box.viewer}>{projectId}</p>;',
          '}',
        ),
        'lean/db.ts': file(
          "import { reactiveDb } from '@arkorlab/reactive-state/db';",
          '',
          "import * as schema from '@/lean/schema';",
          "import { box } from '@/lean/viewer-box';",
          '',
          'export const { db, orm } = await reactiveDb(schema);',
          '',
          'export function opened(viewer: string): void {',
          '  box.viewer = viewer;',
          '}',
        ),
        'lean/schema.ts': file(
          "import { sqliteTable, text } from 'drizzle-orm/sqlite-core';",
          '',
          "export const notes = sqliteTable('notes', { id: text().primaryKey(), body: text().notNull() });",
        ),
        'lean/viewer-box.ts': BOX,
      },
      { database: '@/lean/db#db' },
      { src: 'src/lean' },
    );

    expect(boardOf(compile)).toStrictEqual({
      private: written('box', 'viewer-box.ts', 'db.ts'),
      shared: false,
    });
  });

  it('leaves a `use server` module nothing registers and nothing imports unread', async () => {
    const compile = await compiledWith({
      // Of no name the authority registers a module by.
      'actions/hit.ts': HIT,
      [PUBLICATION]: `${await source(PUBLICATION)}\n${SEEN}`,
      'state/hits.ts': HITS,
    });

    expect(boardOf(compile)).toStrictEqual({ private: undefined, shared: true });
    expect(readOf(compile)).not.toContain('actions/hit.ts');
  });

  it('shares beside a registered operation that commits to the database alone', async () => {
    const compile = await compiledWith({ 'actions/archive.operations.ts': ARCHIVE });

    expect(compile.compiled.manifest?.operations).toHaveProperty(['actions/archive.operations']);
    expect(boardOf(compile)).toStrictEqual({ private: undefined, shared: true });
  });

  it('shares beside a registered operation that writes what no route reads', async () => {
    const compile = await compiledWith({
      'actions/hit.operations.ts': HIT,
      'state/hits.ts': HITS,
    });

    expect(compile.compiled.manifest?.operations).toHaveProperty(['actions/hit.operations']);
    expect(boardOf(compile)).toStrictEqual({ private: undefined, shared: true });
  });

  it('shares beside a host’s module that writes nothing, and one no file of the application’s', async () => {
    const quiet = file('export async function session(): Promise<null> {', '  return null;', '}');
    const own = await compiledWith(
      { ...READ_BY_LAYOUT, 'host/session.ts': quiet },
      { session: '@/host/session#session' },
    );
    const packaged = await compiledWith(READ_BY_LAYOUT, {
      prepareOperation: '@/host/missing#prepareOperation',
      session: '@acme/sign-in#session',
    });

    expect(boardOf(own)).toStrictEqual({ private: undefined, shared: true });
    expect(boardOf(packaged)).toStrictEqual({ private: undefined, shared: true });
  });

  it('reads no document a host’s option names as a script', async () => {
    const compile = await compiledWith(
      { ...READ_BY_LAYOUT, 'host/session.json': '{ "session": null }\n' },
      { session: '@/host/session.json#session' },
    );

    expect(boardOf(compile)).toStrictEqual({ private: undefined, shared: true });
    expect(readOf(compile)).not.toContain('host/session.json');
  });

  it('resolves and reads none of them for a build that shares nothing', async () => {
    const files = {
      ...READ_BY_LAYOUT,
      ...HOSTED,
      'actions/hit.operations.ts': HIT,
      'state/hits.ts': HITS,
    };
    const unshared = await compiledWith(files, { ...HOST, share: false });
    const other = await compiledWith(
      { ...files, 'host/session.ts': writing('session', 'another') },
      { ...HOST, share: false },
    );
    const resolved = moduleResolutionsOf(unshared.compiled.reads).map((each) => each.specifier);

    expect(boardOf(unshared)).toStrictEqual({ private: SHARING_OFF, shared: false });
    // No module the host names is resolved or read, nor in the build's id: of another text, the
    // same build.
    expect(resolved.filter((each) => each.startsWith('@/host/'))).toStrictEqual([]);
    expect(readOf(unshared).filter((each) => each.startsWith('host/'))).toStrictEqual([]);
    expect(other.compiled.buildId).toBe(unshared.compiled.buildId);
  });
});
