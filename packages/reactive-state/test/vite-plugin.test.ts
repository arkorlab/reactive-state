import { existsSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build, createServer, type Plugin, type ViteDevServer } from 'vite';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { reactiveState, type ReactiveStateViteOptions } from '../src/vite/plugin.ts';
import { type Application, removed } from './fixtures/application.ts';
import { noAuthorityApp, WATCH_FILES } from './support/no-authority-app.ts';

/**
 * Vite's plugin of a build that runs no authority (`./vite`), of vinext's applications and of
 * another framework on Vite: a build compiles the application before Vite reads what it writes, and
 * is refused where the compile refuses; `vite dev` compiles as the server starts and again on each
 * change of a file the compile read, or of one added to the sources, and a refusal is the error of
 * an import of a component's source until the change that repairs it. An import of a component's
 * source is its root's, and nothing is defined: each root hands its clients its props whole.
 */

// A compile and a build of their own in each test, which a loaded machine runs past five seconds.
vi.setConfig({ testTimeout: 120_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));
const COUNTER = 'components/counter.reactive.tsx';

/** What `vi.waitFor` waits for a compile on a change Vite's watcher reports. */
const WATCHED = { interval: 100, timeout: 60_000 } as const;

/** What `changed` waits for the watcher's report of a change, before it writes the file again. */
const SAVED = { interval: 500, timeout: 60_000 } as const;

/** An entry of the application's server, of its counter and of what the build defines. */
const ENTRY = [
  `export { default as Counter } from './src/${COUNTER.replace('.tsx', '')}';`,
  'export const defined = typeof __REACTIVE_STATE_PROPERTY_BUILD__;',
  '',
].join('\n');

/** The plugin's options of a framework of no App Router. */
const NO_APP_ROUTER: ReactiveStateViteOptions = { app: false };

/**
 * Builds the server of `app` as Vite builds an environment's, into `outDir`, through the plugin as
 * `given` says: of no App Router unless said.
 */
async function built(
  app: Application,
  given: ReactiveStateViteOptions = NO_APP_ROUTER,
  outDir = 'dist',
): Promise<string> {
  await writeFile(path.join(app.root, 'entry.ts'), ENTRY);
  await build({
    build: {
      emptyOutDir: true,
      outDir,
      rolldownOptions: { external: [/^react/u, /^@arkorlab\//u] },
      ssr: 'entry.ts',
    },
    configFile: false,
    logLevel: 'silent',
    plugins: [reactiveState(given)],
    root: app.root,
  });
  const output = path.join(app.root, outDir);
  const file = (await readdir(output)).find((each) => /\.m?js$/u.test(each));
  return readFile(path.join(output, file ?? 'entry.js'), 'utf8');
}

/**
 * A server of `vite dev` of `app`, through the plugin as `given` says, once Vite's watcher reads the
 * sources: a change made before it read them is none it reports.
 */
async function served(
  app: Application,
  given: ReactiveStateViteOptions,
  plugin: Plugin = reactiveState(given),
): Promise<ViteDevServer> {
  const server = await createServer({
    appType: 'custom',
    configFile: false,
    logLevel: 'silent',
    plugins: [plugin],
    root: app.root,
    server: { middlewareMode: true, ws: false },
  });
  const directories = ['', 'components', 'hooks', 'lib'].map((each) => path.join(app.src, each));
  await vi.waitFor(() => {
    expect(Object.keys(server.watcher.getWatched())).toStrictEqual(
      expect.arrayContaining(directories),
    );
  }, WATCHED);
  return server;
}

/** What the server's environment of the server answers of the counter's source of `app`. */
async function transformed(server: ViteDevServer, app: Application): Promise<string> {
  const result = await server.environments.ssr.transformRequest(path.join(app.src, COUNTER));
  return result?.code ?? '';
}

/** Each file the compile wrote of the counter, as one text. */
async function counterOutputs(app: Application): Promise<string> {
  const written = await Promise.all(
    ['root', 'client', 'view'].map(async (kind) => {
      const file = path.join(app.out, `components/counter.${kind}.tsx`);
      return existsSync(file) ? readFile(file, 'utf8') : '';
    }),
  );
  return written.join('\n');
}

/**
 * Changes `file`, which was there as `server` started, to `text`, as an editor saves it: written
 * again until the watcher reports the change, as a watch just attached may report nothing of the
 * first write, however long one waits, and does of the next.
 */
async function changed(server: ViteDevServer, file: string, text: string): Promise<void> {
  const reported = new Set<string>();
  const listener = (each: string): void => {
    reported.add(each);
  };
  server.watcher.on('change', listener);
  try {
    await vi.waitFor(async () => {
      // Not once it is reported: the watcher drops a change that follows another by under 50 ms.
      if (!reported.has(file)) await writeFile(file, text);

      expect(reported).toContain(file);
    }, SAVED);
  } finally {
    server.watcher.off('change', listener);
  }
}

/** The source of a component of no import, which a test adds to the sources. */
const FRESH = 'export default function Fresh() {\n  return <p>fresh</p>;\n}\n';

/**
 * Adds `file`, a component of no import, to the sources `server`'s watcher watches, as an editor
 * saves a new file, once the watcher watches its directory: its listing of a directory comes before
 * its watch of it, so a file of no component is written there anew until the watcher reports it.
 * The file is written in `staging` and moved into place whole, so that the compile its creation
 * starts reads it as written.
 */
async function added(server: ViteDevServer, file: string, staging: string): Promise<void> {
  const reported = new Set<string>();
  const listener = (each: string): void => {
    reported.add(each);
  };
  server.watcher.on('add', listener);
  const probe = path.join(path.dirname(file), 'probe.txt');
  try {
    await vi.waitFor(async () => {
      await rm(probe, { force: true });
      await writeFile(probe, '');

      expect(reported).toContain(probe);
    }, WATCHED);
  } finally {
    server.watcher.off('add', listener);
  }
  const staged = path.join(staging, path.basename(file));
  await writeFile(staged, FRESH);
  await rename(staged, file);
}

describe('the Vite plugin of a build that runs no authority', () => {
  const apps: Application[] = [];

  async function made(): Promise<Application> {
    const app = await noAuthorityApp(PACKAGE, WATCH_FILES);
    apps.push(app);
    return app;
  }

  afterAll(async () => {
    for (const each of apps.splice(0)) {
      await removed(each);
    }
  });

  it("compiles before the build reads what it writes, and builds the component's root", async () => {
    const app = await made();
    const bundle = await built(app);

    expect(existsSync(path.join(app.out, 'components/counter.root.tsx'))).toBe(true);
    expect(bundle).toContain('"components/counter"');
    expect(bundle).toContain('@arkorlab/reactive-state/no-authority');
  });

  it('defines no build of the roots: each hands its clients its props whole', async () => {
    const app = await made();
    const bundle = await built(app);

    expect(bundle).toContain('typeof __REACTIVE_STATE_PROPERTY_BUILD__');
  });

  it("refuses the build where the compile refuses, by the compile's message", async () => {
    const app = await made();
    const hook = path.join(app.src, 'hooks/use-title.ts');
    await writeFile(hook, `${await readFile(hook, 'utf8')}\nexport * from './format';\n`);

    await expect(built(app)).rejects.toThrow(
      /components\/titled\.reactive\.tsx:\d+:\d+: This call has an ambiguous re-export/u,
    );
  });

  it("reads none of Vite's output, so a build of nothing changed compiles nothing", async () => {
    const app = await made();
    await built(app);
    const digest = path.join(app.out, '.input-digest');
    const before = statSync(digest).mtimeMs;
    await built(app);

    expect(statSync(digest).mtimeMs).toBe(before);
  });

  it("reads the App Router's `app` it finds, Vite's output in it aside: a cached build refuses a middleware added", async () => {
    const app = await made();
    // The App Router in Vite's root, where Next.js finds it of no `app` named, and Vite's output in it.
    await rename(app.appDir, path.join(app.root, 'app'));
    await built(app, {}, 'app/dist');
    await writeFile(
      path.join(app.root, 'app/middleware.ts'),
      'export default async function () {}\n',
    );

    await expect(built(app, {}, 'app/dist')).rejects.toThrow(
      /app\/middleware\.ts:1:1: A route middleware/u,
    );
  });

  it("answers an import of a component's source with its root's, in `vite dev`", async () => {
    const app = await made();
    const server = await served(app, { app: false });
    try {
      await expect(transformed(server, app)).resolves.toContain(
        '.reactive/components/counter.root.tsx',
      );
    } finally {
      await server.close();
    }
  });

  it('compiles again, in `vite dev`, what a change of a source changes', async () => {
    const app = await made();
    const server = await served(app, { app: false });
    try {
      const source = path.join(app.src, COUNTER);
      await changed(
        server,
        source,
        (await readFile(source, 'utf8')).replace('<h2>{label}</h2>', '<h3>{label}</h3>'),
      );

      await vi.waitFor(async () => {
        await expect(counterOutputs(app)).resolves.toContain('<h3>');
      }, WATCHED);
    } finally {
      await server.close();
    }
  });

  it('answers a refusal as the error of the import, until the module it found none of is written', async () => {
    const app = await made();
    const server = await served(app, { app: false });
    try {
      const hook = path.join(app.src, 'hooks/use-title.ts');
      await changed(server, hook, `${await readFile(hook, 'utf8')}\nexport * from './format';\n`);

      await vi.waitFor(async () => {
        await expect(transformed(server, app)).rejects.toThrow(/ambiguous re-export/u);
      }, WATCHED);

      await writeFile(path.join(app.src, 'hooks/format.ts'), 'export const format = 1;\n');

      await vi.waitFor(async () => {
        await expect(transformed(server, app)).resolves.toContain('counter.root.tsx');
      }, WATCHED);
    } finally {
      await server.close();
    }
  });

  it("watches where a refusal's repair may write outside Vite's root, of a compile after the first", async () => {
    const app = await made();
    const outside = await mkdtemp(path.join(PACKAGE, '.reactive-state-outside-'));
    const server = await served(app, { app: false });
    try {
      const hook = path.join(app.src, 'hooks/use-title.ts');
      const specifier = path.relative(path.dirname(hook), path.join(outside, 'format'));
      await changed(
        server,
        hook,
        `${await readFile(hook, 'utf8')}\nexport * from '${specifier}';\n`,
      );

      await vi.waitFor(async () => {
        await expect(transformed(server, app)).rejects.toThrow(/ambiguous re-export/u);
      }, WATCHED);

      // The refusal's compile told Vite's watcher of where the module would be: once it watches
      // there, a creation is one it reports.
      await vi.waitFor(() => {
        expect(Object.keys(server.watcher.getWatched())).toContain(outside);
      }, WATCHED);
      // Saved again on each wait, as an editor saves it: a watch of the directory still starting
      // reports the next save, if not the first.
      await vi.waitFor(async () => {
        await writeFile(path.join(outside, 'format.ts'), 'export const format = 1;\n');

        await expect(transformed(server, app)).resolves.toContain('counter.root.tsx');
      }, WATCHED);
    } finally {
      await server.close();
      await rm(outside, { force: true, recursive: true });
    }
  });

  it('compiles again once a configuration that did not parse is repaired, in `vite dev`', async () => {
    const app = await made();
    const server = await served(app, { app: false });
    try {
      const text = await readFile(app.tsconfig, 'utf8');
      await changed(server, app.tsconfig, text.replace('{', '{,'));

      await vi.waitFor(async () => {
        await expect(transformed(server, app)).rejects.toThrow(/in JSON at position/u);
      }, WATCHED);

      await changed(server, app.tsconfig, text);

      await vi.waitFor(async () => {
        await expect(transformed(server, app)).resolves.toContain('counter.root.tsx');
      }, WATCHED);
    } finally {
      await server.close();
    }
  });

  it('compiles once a configuration that did not parse as `vite dev` started is repaired', async () => {
    const app = await made();
    const text = await readFile(app.tsconfig, 'utf8');
    await writeFile(app.tsconfig, text.replace('{', '{,'));
    const server = await served(app, { app: false });
    try {
      await expect(transformed(server, app)).rejects.toThrow(/in JSON at position/u);

      await changed(server, app.tsconfig, text);

      await vi.waitFor(async () => {
        await expect(transformed(server, app)).resolves.toContain('counter.root.tsx');
      }, WATCHED);
    } finally {
      await server.close();
    }
  });

  it('builds again, of `vite build --watch`, once a configuration that did not parse is repaired', async () => {
    const app = await made();
    const text = await readFile(app.tsconfig, 'utf8');
    await writeFile(app.tsconfig, text.replace('{', '{,'));
    await writeFile(path.join(app.root, 'entry.ts'), ENTRY);
    const watcher = (await build({
      build: {
        outDir: 'dist',
        rolldownOptions: { external: [/^react/u, /^@arkorlab\//u] },
        ssr: 'entry.ts',
        watch: {},
      },
      configFile: false,
      logLevel: 'silent',
      plugins: [reactiveState({ app: false })],
      root: app.root,
    })) as {
      readonly close: () => Promise<void>;
      readonly on: (name: 'event', listener: (event: { readonly code: string }) => void) => void;
    };
    const codes: string[] = [];
    watcher.on('event', ({ code }) => {
      codes.push(code);
    });
    try {
      await vi.waitFor(() => {
        expect(codes).toContain('ERROR');
      }, WATCHED);

      await writeFile(app.tsconfig, text);

      await vi.waitFor(() => {
        expect(existsSync(path.join(app.out, 'components/counter.root.tsx'))).toBe(true);
      }, WATCHED);
    } finally {
      await watcher.close();
    }
  });

  it('keeps a refusal on the overlay: the browser updates nothing of the change that made it', async () => {
    const app = await made();
    const plugin = reactiveState({ app: false });
    const server = await served(app, { app: false }, plugin);
    const hotUpdate = plugin.hotUpdate as (this: unknown) => unknown;
    const of = (name: string): unknown => hotUpdate.call({ environment: { name } });
    try {
      expect(of('client')).toBeUndefined();

      const hook = path.join(app.src, 'hooks/use-title.ts');
      await changed(server, hook, `${await readFile(hook, 'utf8')}\nexport * from './format';\n`);
      await vi.waitFor(async () => {
        await expect(transformed(server, app)).rejects.toThrow(/ambiguous re-export/u);
      }, WATCHED);

      expect(of('client')).toStrictEqual([]);
      expect(of('ssr')).toBeUndefined();
    } finally {
      await server.close();
    }
  });

  it("answers the source's text of `?raw`, and none of a dependency's component", async () => {
    const app = await made();
    const server = await served(app, { app: false });
    try {
      const raw = await server.environments.ssr.transformRequest(
        `${path.join(app.src, COUNTER)}?raw`,
      );

      expect(raw?.code).toContain('useState');
      expect(raw?.code).not.toContain('counter.root.tsx');
    } finally {
      await server.close();
    }
  });

  it('builds again, of `vite build --watch`, on a change of what the compile read', async () => {
    const app = await made();
    await writeFile(path.join(app.root, 'entry.ts'), ENTRY);
    const watcher = (await build({
      build: {
        outDir: 'dist',
        rolldownOptions: { external: [/^react/u, /^@arkorlab\//u] },
        ssr: 'entry.ts',
        watch: {},
      },
      configFile: false,
      logLevel: 'silent',
      plugins: [reactiveState({ app: false })],
      root: app.root,
    })) as {
      readonly close: () => Promise<void>;
      readonly on: (name: 'event', listener: (event: { readonly code: string }) => void) => void;
    };
    const ended: string[] = [];
    watcher.on('event', ({ code }) => {
      if (code === 'END') ended.push(code);
    });
    try {
      // Once the first build ended, a change of a file it watches is one it builds again of.
      await vi.waitFor(() => {
        expect(ended.length).toBeGreaterThan(0);
      }, WATCHED);
      // The badge's source only another component's source imports: no module the build reads.
      const badge = path.join(app.src, 'components/badge.reactive.tsx');
      await writeFile(badge, (await readFile(badge, 'utf8')).replace('badge', 'marker'));

      await vi.waitFor(async () => {
        await expect(
          readFile(path.join(app.out, 'components/badge.root.tsx'), 'utf8'),
        ).resolves.toContain('marker');
      }, WATCHED);
    } finally {
      await watcher.close();
    }
  });

  it('compiles a component added to the sources, in `vite dev`, though nothing imports it yet', async () => {
    const app = await made();
    const server = await served(app, { app: false });
    try {
      await added(server, path.join(app.src, 'components/fresh.reactive.tsx'), app.root);

      await vi.waitFor(() => {
        expect(existsSync(path.join(app.out, 'components/fresh.root.tsx'))).toBe(true);
      }, WATCHED);
    } finally {
      await server.close();
    }
  });

  it("compiles a component added to sources outside Vite's root, in `vite dev`", async () => {
    const app = await made();
    // Vite's root beside the sources, as a monorepo's application takes its components from a
    // package of its own.
    const site = path.join(app.root, 'site');
    await mkdir(site);
    const server = await createServer({
      appType: 'custom',
      configFile: false,
      logLevel: 'silent',
      plugins: [reactiveState({ app: false, src: '../src', tsconfigPath: '../tsconfig.json' })],
      root: site,
      server: { middlewareMode: true, ws: false },
    });
    try {
      // The first compile told Vite's watcher of the sources, outside its root.
      await added(server, path.join(app.src, 'components/fresh.reactive.tsx'), app.root);

      await vi.waitFor(() => {
        expect(existsSync(path.join(site, '.reactive/components/fresh.root.tsx'))).toBe(true);
      }, WATCHED);
    } finally {
      await server.close();
    }
  });
});
