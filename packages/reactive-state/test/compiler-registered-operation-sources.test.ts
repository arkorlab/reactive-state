import { realpathSync } from 'node:fs';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Compiled, compileApp, openTypeScript } from '../src/compiler/index.ts';
import { application, type Application, removed, source, variant } from './fixtures/application.ts';

/**
 * The modules of server operations the authority registers — one named `*.operations.ts`, which
 * nothing need import, and one a component imports for a type alone — are files the application
 * runs: what an operation of one writes into what a route or a shared child reads keeps the route's
 * document and the child's rendering from being every viewer's, as a write of any other file the
 * application runs does. Each row compiles the fixture's application with a module of operations
 * over it, and reads the compile's judgement of the board's route and of the board's stats, a child
 * of it.
 */

const BOARD = '/boards/[projectId]';
const PUBLIC_BOARD = 'components/public-board.reactive.tsx';
const STATS = 'components/public-board-stats.reactive.tsx';
const PUBLICATION = 'publication.ts';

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

/** A function a module exports, which no module of the application's changes as it stands. */
const LIMIT = file('export function limit(): number {', '  return 10;', '}');
/** A module of server operations nothing imports, whose operation writes a member of the function. */
const RAISE = file(
  "'use server';",
  '',
  "import { limit } from '@/lib/limit';",
  '',
  'export async function raise(by: number): Promise<void> {',
  '  (limit as unknown as { by: number }).by = by;',
  '}',
);

/** A module of server operations nothing imports, whose operation commits to the database alone. */
const ARCHIVE = file(
  "'use server';",
  '',
  "import { requireUser } from '@/auth';",
  "import { db } from '@/db';",
  '',
  'export async function archive(projectId: string): Promise<void> {',
  '  await requireUser();',
  '  await db.projects.update(projectId, { published: false });',
  '}',
);

interface Compile {
  readonly app: Application;
  readonly compiled: Compiled;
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

/** Whether the board's stats are a shared child, and why not, as the compile's manifest says it. */
function statsOf({ compiled }: Compile): {
  readonly shareable: boolean;
  readonly unshared: string | undefined;
} {
  const stats = compiled.manifest?.components['components/public-board-stats'];
  if (stats === undefined) {
    throw new Error('The compile registered no components/public-board-stats.');
  }
  return { shareable: stats.shareable, unshared: stats.unshared };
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

/** The board's stats, which also call the function `limit` of a module of the application's. */
async function limited(): Promise<string> {
  return variant(
    variant(
      await source(STATS),
      "import { db } from '@/db';",
      "import { db } from '@/db';\nimport { limit } from '@/lib/limit';",
    ),
    '<p data-testid="public-stats"',
    '<p data-limit={limit()} data-testid="public-stats"',
  );
}

describe('the modules of operations a build registers by name', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(apps.map(async (app) => removed(app)));
  });

  /** The application with `files` over its own, compiled as an application is. */
  async function compiledWith(files: Readonly<Record<string, string>>): Promise<Compile> {
    const app = await application(files);
    apps.push(app);
    const compiled = compileApp({ api, appDir: app.appDir, outDir: app.out, srcDir: app.src });

    expect(compiled.refusals).toStrictEqual([]);

    return { app, compiled };
  }

  it('counts what an operation of a module nothing imports changes of a `Map`, for a route', async () => {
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

  it('counts what an operation of a module nothing imports writes of an object, for a route', async () => {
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

  it('counts what an operation of a module a component imports for a type alone writes, for a route', async () => {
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

  it('keeps a child out of the shared ones where an operation of a module nothing imports writes what it calls', async () => {
    const compile = await compiledWith({
      'actions/limit.operations.ts': RAISE,
      'lib/limit.ts': LIMIT,
      [STATS]: await limited(),
    });

    expect(statsOf(compile)).toStrictEqual({
      shareable: false,
      unshared: `\`components/public-board-stats\` reaches \`limit\` of \`lib/limit.ts\`, which \`actions/limit.operations.ts\` writes between calls: what runs for one viewer leaves there what another's reads`,
    });
  });

  it('shares the child beside the function when nothing writes it', async () => {
    const compile = await compiledWith({ 'lib/limit.ts': LIMIT, [STATS]: await limited() });

    expect(statsOf(compile)).toStrictEqual({ shareable: true, unshared: undefined });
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

  it('judges no child of a build that shares nothing, whatever an operation writes', async () => {
    const app = await application({
      'actions/limit.operations.ts': RAISE,
      'lib/limit.ts': LIMIT,
      [STATS]: await limited(),
    });
    apps.push(app);
    const compiled = compileApp({
      api,
      appDir: app.appDir,
      outDir: app.out,
      share: false,
      srcDir: app.src,
    });

    expect(compiled.refusals).toStrictEqual([]);
    expect(compiled.manifest?.components['components/public-board-stats']).toMatchObject({
      shareable: false,
      unshared: 'the application turned sharing off (`share: false`)',
    });
  });
});
