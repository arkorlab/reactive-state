import { readdir, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  build,
  createBuilder,
  createLogger,
  createServer,
  type InlineConfig,
  type Plugin,
  preview,
} from 'vite';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { readPropertyBuild } from '../src/compiler/property-build-record.ts';
import { reactiveState } from '../src/vite/plugin.ts';
import { PENDING } from '../src/vite/property-build.ts';
import { type Application, removed } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';
import { SELECTION_FILES } from './support/no-authority-selection-app.ts';

/**
 * The selection of props of Vite's plugin: a production build
 * whose plugins load each file the compile read as it read it, and resolve each import it followed
 * as it resolved it, gives its server's bundle the build's id, so each root hands its clients what
 * they read; a build of another plugin that changes such a file, of an import resolved otherwise,
 * or of a define that reads what a module holds keeps the stand-in, which no build is, and each root
 * hands its props whole — as `vite dev` does.
 */

// A compile and a build of their own in each test, which a loaded machine runs past five seconds.
vi.setConfig({ testTimeout: 120_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));

/** The runtime's reading of the build, which the plugin hands the server's bundle. */
const RUNTIME = fileURLToPath(new URL('../src/next/property-build.ts', import.meta.url));

/** The plugin's module, which a configuration file imports. */
const PLUGIN = fileURLToPath(new URL('../src/vite/plugin.ts', import.meta.url));

/** An entry of the application's server: its page, of each root that reads part of its props. */
const ENTRY = "export { default as Page } from './src/app/page';\n";

/** A Client Component of the same export as the one the overview renders, which reads it whole. */
const OTHER_CARD = [
  "'use client';",
  '',
  'export function LiveCard({ document }: { document: unknown }) {',
  '  return <pre>{JSON.stringify(document)}</pre>;',
  '}',
  '',
].join('\n');

/** What a build of the server adds to the plugin's own configuration. */
interface More {
  /** The directory Rolldown names the server's output from (`rolldownOptions.cwd`): Vite's unless said. */
  readonly serverCwd?: string;
  readonly plugins?: readonly Plugin[];
  readonly alias?: Readonly<Record<string, string>>;
  readonly define?: Readonly<Record<string, string>>;
  /** Where the server's environment writes its bundle, of its output's own option: its `outDir` unless said. */
  readonly serverDir?: string;
  /** Whether Vite names a module by the path it was reached by, a link's, not its real one. */
  readonly preserveSymlinks?: boolean;
}

/** The configuration of a build of `app`'s server, as `more` says: `@` of its sources. */
function configOf(app: Application, more: More = {}): InlineConfig {
  return {
    build: {
      emptyOutDir: true,
      minify: false,
      outDir: 'dist',
      rolldownOptions: { external: [/^react(?:-dom)?(?:\/|$)/u] },
      ssr: 'entry.ts',
    },
    configFile: false,
    ...(more.define !== undefined && { define: more.define }),
    logLevel: 'silent',
    plugins: [reactiveState({ app: false }), ...(more.plugins ?? [])],
    resolve: {
      alias: [...aliasesOf(more.alias), { find: '@', replacement: app.src }],
      ...(more.preserveSymlinks !== undefined && { preserveSymlinks: more.preserveSymlinks }),
    },
    root: app.root,
  };
}

/** `alias` as Vite's list of them, ahead of the application's own. */
function aliasesOf(
  alias: Readonly<Record<string, string>> = {},
): { find: string; replacement: string }[] {
  return Object.entries(alias).map(([find, replacement]) => ({ find, replacement }));
}

/** Each file of code under `directory`, as one text. */
async function bundleOf(directory: string): Promise<string> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && /\.[cm]?js$/u.test(entry.name));
  const texts = await Promise.all(
    files.map(async (entry) => readFile(path.join(entry.parentPath, entry.name), 'utf8')),
  );
  return texts.join('\n');
}

/** An entry of the browser's bundle: the clients the server's roots hand their props. */
const CLIENT_ENTRY = [
  "export { LiveCard } from './src/components/live-card';",
  "export { default as Rows } from './.reactive/components/rows.client';",
  '',
].join('\n');

/**
 * The environments of Vite's builder of `app`, as an application of RSC has them — its server's
 * and its browser's, each of its entry, which it writes — as `more` says.
 */
async function environmentsOf(
  app: Application,
  more: More = {},
): Promise<NonNullable<InlineConfig['environments']>> {
  await writeFile(path.join(app.root, 'entry.ts'), ENTRY);
  const client = path.join(app.root, 'client.ts');
  await writeFile(client, CLIENT_ENTRY);
  // Of its absolute path, of no `cwd` of Rolldown's: it names an output's `dir` from the directory
  // Vite runs in, unless its `cwd` is named.
  const absolute = more.serverDir === undefined ? undefined : path.join(app.root, more.serverDir);
  const dir = more.serverCwd === undefined ? absolute : more.serverDir;
  const output = {
    ...(more.serverCwd !== undefined && { cwd: more.serverCwd }),
    ...(dir !== undefined && { output: { dir } }),
  };
  return {
    client: { build: { outDir: 'dist/client', rolldownOptions: { input: client } } },
    ssr: { build: { outDir: 'dist/server', rolldownOptions: output, ssr: 'entry.ts' } },
  };
}

/**
 * Builds `app` through the plugin as `more` says, as Vite's builder builds an application of RSC:
 * its server's environment, then its browser's. Its server's bundle, and the build's id.
 */
async function built(
  app: Application,
  more: More = {},
): Promise<{ readonly bundle: string; readonly buildId: string }> {
  const builder = await createBuilder({
    ...configOf(app, more),
    builder: {},
    environments: await environmentsOf(app, more),
  });
  await builder.buildApp();
  const buildId = readPropertyBuild(app.out)?.buildId ?? '';
  return {
    buildId,
    bundle: await bundleOf(path.join(app.root, more.serverDir ?? 'dist/server')),
  };
}

/** A plugin that adds a comment to each module whose id ends with `suffix`. */
function changing(suffix: string, environment?: string): Plugin {
  return {
    ...(environment !== undefined && {
      applyToEnvironment: (each: { readonly name: string }) => each.name === environment,
    }),
    name: 'test:changing',
    transform: (code, id) => (id.endsWith(suffix) ? `${code}\n// changed\n` : undefined),
  };
}

/** What a framework's own build saw of the server's bundle as it rendered its static pages. */
interface FrameworkBuild {
  readonly bundle: string;
  readonly buildId: string;
  /** The server's bundle as it was when the framework rendered of it. */
  readonly rendered: string;
}

/** A server of the same plugins a framework starts as its build ends: Vite's preview, or a dev server. */
type FrameworkServer = 'dev' | 'preview';

/** Starts and closes a server `kind` of `plugin` in `app`'s root, as a framework's build may. */
async function servedOnce(app: Application, plugin: Plugin, kind: FrameworkServer): Promise<void> {
  const shared: InlineConfig = {
    configFile: false,
    logLevel: 'silent',
    plugins: [plugin],
    root: app.root,
  };
  const server =
    kind === 'preview'
      ? await preview({ ...shared, preview: { port: 0 } })
      : await createServer({
          ...shared,
          appType: 'custom',
          server: { middlewareMode: true, ws: false },
        });
  await server.close();
}

/**
 * Builds `app` as Waku builds an application: a plugin of the framework's own builds each
 * environment in its `buildApp`, as plugin-rsc does, then renders its static pages of the server's
 * bundle as it is then, and starts a server of the same plugins to render them through (`kind`, a
 * preview unless said), which it closes — then, of `again`, builds that environment anew.
 */
async function builtAsFramework(
  app: Application,
  again?: string,
  kind: FrameworkServer = 'preview',
): Promise<FrameworkBuild> {
  const plugin = reactiveState({ app: false });
  let rendered = '';
  const framework: Plugin = {
    buildApp: {
      async handler(builder) {
        for (const environment of Object.values(builder.environments)) {
          await builder.build(environment);
        }
        rendered = await bundleOf(path.join(app.root, 'dist/server'));
        await servedOnce(app, plugin, kind);
        const late = again === undefined ? undefined : builder.environments[again];
        if (late !== undefined) await builder.build(late);
      },
    },
    name: 'test:framework',
  };
  const builder = await createBuilder({
    ...configOf(app),
    builder: {},
    environments: await environmentsOf(app),
    plugins: [plugin, framework],
  });
  await builder.buildApp();
  return {
    buildId: readPropertyBuild(app.out)?.buildId ?? '',
    bundle: await bundleOf(path.join(app.root, 'dist/server')),
    rendered,
  };
}

describe("the selection of props of Vite's plugin", () => {
  const apps: Application[] = [];

  async function made(): Promise<Application> {
    const app = await noAuthorityApp(PACKAGE, SELECTION_FILES);
    apps.push(app);
    return app;
  }

  afterAll(async () => {
    for (const each of apps.splice(0)) {
      await removed(each);
    }
  });

  it('hands its transform the files of code alone: no virtual module, query or stylesheet', () => {
    const { transform } = reactiveState({ app: false });
    const { id } = (transform as { filter: { id: { exclude: RegExp[]; include: RegExp } } }).filter;
    const taken = (each: string): boolean =>
      id.include.test(each) && id.exclude.every((pattern) => !pattern.test(each));

    expect(
      ['/app/src/card.tsx', '/app/lib/rows.mts', RUNTIME].map((each) => taken(each)),
    ).toStrictEqual([true, true, true]);
    expect(
      ['\0virtual:client.js', '/app/src/card.tsx?raw', '/app/src/card.css'].map((each) =>
        taken(each),
      ),
    ).toStrictEqual([false, false, false]);
  });

  it("gives a production build it checked the build's id, of defines that read nothing", async () => {
    const app = await made();
    const { bundle, buildId } = await built(app, { define: { RELEASE: JSON.stringify('1') } });

    expect(buildId).toMatch(/^b_[\da-f]{20}$/u);
    // The runtime compares a root's build with the build's id, and no longer with the stand-in.
    expect(bundle).toContain(`${JSON.stringify(buildId)} === build`);
    expect(bundle).not.toContain(PENDING);
    expect(bundle).not.toContain('typeof __REACTIVE_STATE_PROPERTY_BUILD__');
  });

  it('keeps its selection where another plugin changes a file the compile did not read', async () => {
    const app = await made();
    const { bundle, buildId } = await built(app, { plugins: [changing('/lib/rows.ts')] });

    expect(bundle).toContain(`${JSON.stringify(buildId)} === build`);
  });

  it('hands props whole where another plugin changes a file the compile read', async () => {
    const app = await made();
    const { bundle } = await built(app, { plugins: [changing('/components/live-card.tsx')] });

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('checks each file of a project whose path holds a `#`, as of any other', async () => {
    const first = await noAuthorityApp(PACKAGE, SELECTION_FILES);
    const root = `${first.root}#x`;
    await rename(first.root, root);
    const app: Application = {
      appDir: path.join(root, 'src/app'),
      out: path.join(root, '.reactive'),
      root,
      src: path.join(root, 'src'),
      tsconfig: path.join(root, 'tsconfig.json'),
    };
    apps.push(app);
    const plain = await built(app);

    expect(plain.bundle).toContain(`${JSON.stringify(plain.buildId)} === build`);

    const { bundle } = await built(app, { plugins: [changing('/components/live-card.tsx')] });

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('checks each file of a project reached by a link, of the names Vite keeps of the link', async () => {
    const real = await made();
    const root = `${real.root}-link`;
    await symlink(real.root, root, 'dir');
    const app: Application = {
      appDir: path.join(root, 'src/app'),
      out: path.join(root, '.reactive'),
      root,
      src: path.join(root, 'src'),
      tsconfig: path.join(root, 'tsconfig.json'),
    };
    // The link alone is removed of it, before the application it names.
    apps.unshift(app);
    const plugins = [changing('/components/live-card.tsx')];
    const { bundle } = await built(app, { plugins, preserveSymlinks: true });

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('hands props whole where an import the compile followed resolves to another module', async () => {
    const app = await made();
    const other = path.join(app.src, 'components/other-card.tsx');
    await writeFile(other, OTHER_CARD);
    const { bundle } = await built(app, { alias: { '@/components/live-card': other } });

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('selects of an environment variable defined of a member of `globalThis`', async () => {
    const app = await made();
    // Vite gathers it into the object it defines `import.meta.env` as.
    const { bundle, buildId } = await built(app, {
      define: { 'import.meta.env.MODE_FROM_HOST': 'globalThis.RUNTIME_MODE' },
    });

    expect(bundle).toContain(`${JSON.stringify(buildId)} === build`);
  });

  it('hands props whole of a define whose value reads what a module holds', async () => {
    const app = await made();
    const { bundle } = await built(app, { define: { RELEASE: 'window.location.hash' } });

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('checks every environment of the builder, the browser’s built after the server’s', async () => {
    const app = await made();
    // A plugin of the browser's environment alone, which changes what the browser runs of a client.
    const { bundle } = await built(app, {
      plugins: [changing('/components/live-card.tsx', 'client')],
    });

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('hands props whole of a hook a plugin sets once the package watched its plugins', async () => {
    const app = await made();
    // A plugin that sets its transform once every configuration is resolved: after the package's.
    const late: Plugin = {
      configResolved: {
        handler() {
          Object.assign(late, { transform: changing('/components/live-card.tsx').transform });
        },
        order: 'post',
      },
      name: 'test:late-hook',
    };
    const { bundle } = await built(app, { plugins: [late] });

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('hands props whole where a plugin’s `options` puts another plugin in the place of one', async () => {
    const app = await made();
    const given: Plugin = { name: 'test:given', transform: () => null };
    // A plugin of the same name, which changes a client, in the place of the one Vite handed.
    const swapping: Plugin = {
      name: 'test:swapping',
      options(options) {
        const plugins = (options.plugins as Plugin[]).map((each) => {
          if (each.name !== 'test:given') return each;
          return { ...each, transform: changing('/components/live-card.tsx').transform };
        });
        return { ...options, plugins };
      },
    };
    const { bundle } = await built(app, { plugins: [swapping, given] });

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('selects of each build of one plugin, and leaves the files of the last as they are', async () => {
    const app = await made();
    await writeFile(path.join(app.root, 'entry.ts'), ENTRY);
    const client = path.join(app.root, 'client.ts');
    await writeFile(client, CLIENT_ENTRY);
    // One plugin of two builds, as a process that builds an application twice hands it.
    const plugin = reactiveState({ app: false });
    const buildInto = async (directory: string): Promise<void> => {
      const builder = await createBuilder({
        ...configOf(app),
        builder: {},
        environments: {
          client: {
            build: { outDir: `${directory}/client`, rolldownOptions: { input: client } },
          },
          ssr: { build: { outDir: `${directory}/server`, ssr: 'entry.ts' } },
        },
        plugins: [plugin],
      });
      await builder.buildApp();
    };
    await buildInto('dist');
    await buildInto('again');
    const buildId = readPropertyBuild(app.out)?.buildId ?? '';

    await expect(bundleOf(path.join(app.root, 'dist/server'))).resolves.toContain(
      `${JSON.stringify(buildId)} === build`,
    );
    await expect(bundleOf(path.join(app.root, 'again/server'))).resolves.toContain(
      `${JSON.stringify(buildId)} === build`,
    );
  });

  it('gives the id to no bundle where a later hook builds an environment after the check', async () => {
    const app = await made();
    await writeFile(path.join(app.root, 'entry.ts'), ENTRY);
    const client = path.join(app.root, 'client.ts');
    await writeFile(client, CLIENT_ENTRY);
    // The framework's builder builds the server's environment; a plugin after the package's builds
    // the browser's, of a transform that changes a client the server's roots select for.
    const later: Plugin = {
      buildApp: {
        async handler(builder) {
          const browser = builder.environments['client'];
          if (browser !== undefined) await builder.build(browser);
        },
        order: 'post',
      },
      name: 'test:later-build',
    };
    const builder = await createBuilder({
      ...configOf(app, { plugins: [changing('/components/live-card.tsx', 'client'), later] }),
      builder: {
        async buildApp(each) {
          const server = each.environments['ssr'];
          if (server !== undefined) await each.build(server);
        },
      },
      environments: {
        client: { build: { outDir: 'dist/client', rolldownOptions: { input: client } } },
        ssr: { build: { outDir: 'dist/server', ssr: 'entry.ts' } },
      },
    });
    await builder.buildApp();
    const bundle = await bundleOf(path.join(app.root, 'dist/server'));

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('gives the id before a framework renders of the server’s bundle, and keeps it past its preview', async () => {
    const app = await made();
    const { bundle, buildId, rendered } = await builtAsFramework(app);

    expect(rendered).toContain(`${JSON.stringify(buildId)} === build`);
    expect(bundle).toContain(`${JSON.stringify(buildId)} === build`);
  });

  it('takes the id back of an environment built after the preview a framework started', async () => {
    const app = await made();
    const { bundle } = await builtAsFramework(app, 'client');

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('keeps the id past a dev server a framework started, of no build after it', async () => {
    const app = await made();
    const { bundle, buildId } = await builtAsFramework(app, undefined, 'dev');

    expect(bundle).toContain(`${JSON.stringify(buildId)} === build`);
  });

  it('takes the id back of an environment built after a dev server a framework started', async () => {
    const app = await made();
    const { bundle } = await builtAsFramework(app, 'client', 'dev');

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('says nothing of a build it gave the id, of a builder whose environments its own hook builds', async () => {
    const app = await made();
    const said: string[] = [];
    // The plugin says why a build hands props whole in one line of Vite's logger's `info`.
    const logger = createLogger('silent');
    logger.info = (message): void => {
      said.push(message);
    };
    const builder = await createBuilder({
      ...configOf(app),
      builder: {},
      customLogger: logger,
      environments: await environmentsOf(app),
    });
    await builder.buildApp();

    expect(said.filter((message) => message.includes('[reactive-state]'))).toStrictEqual([]);
  });

  it('takes the id back of an environment a later hook builds after the plugin’s own built each', async () => {
    const app = await made();
    const later: Plugin = {
      buildApp: {
        async handler(builder) {
          const browser = builder.environments['client'];
          if (browser !== undefined) await builder.build(browser);
        },
        order: 'post',
      },
      name: 'test:later-build',
    };
    const builder = await createBuilder({
      ...configOf(app, { plugins: [later] }),
      builder: {},
      environments: await environmentsOf(app),
    });
    await builder.buildApp();
    const bundle = await bundleOf(path.join(app.root, 'dist/server'));

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('gives the id to no bundle of a build whose last environment failed', async () => {
    const app = await made();
    const failing: Plugin = {
      applyToEnvironment: (each) => each.name === 'client',
      generateBundle() {
        throw new Error('the browser’s build failed');
      },
      name: 'test:failing',
    };
    const ordered: Plugin = {
      buildApp: {
        async handler(builder) {
          const { client, ssr } = builder.environments;
          if (ssr !== undefined) await builder.build(ssr);
          if (client !== undefined) await builder.build(client);
        },
      },
      name: 'test:server-first',
    };
    const builder = await createBuilder({
      ...configOf(app, { plugins: [failing, ordered] }),
      builder: {},
      environments: await environmentsOf(app),
    });

    await expect(builder.buildApp()).rejects.toThrow('the browser’s build failed');
    await expect(bundleOf(path.join(app.root, 'dist/server'))).resolves.toContain(
      `${JSON.stringify(PENDING)} === build`,
    );
  });

  it('hands props whole where Waku’s `allow-server` changes a client the compile read in the browser’s build', async () => {
    const app = await made();
    const waku = {
      ...changing('/components/live-card.tsx', 'client'),
      name: 'waku:vite-plugins:allow-server',
    };
    const { bundle } = await built(app, { plugins: [waku] });

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('hands props whole where a build of the browser’s, beside the server’s, changes a client after the server’s ended', async () => {
    const app = await made();
    // The server's build ends first; the browser's, built at once beside it, changes a client the
    // server's roots select for only then.
    const ended = Promise.withResolvers<undefined>();
    const signal: Plugin = {
      applyToEnvironment: (each) => each.name === 'ssr',
      closeBundle: () => {
        ended.resolve(undefined);
      },
      name: 'test:server-ended',
    };
    const late: Plugin = {
      applyToEnvironment: (each) => each.name === 'client',
      name: 'test:late-change',
      async transform(code, id) {
        if (!id.endsWith('/components/live-card.tsx')) return null;
        await ended.promise;
        return `${code}\n// changed\n`;
      },
    };
    const parallel: Plugin = {
      buildApp: {
        async handler(builder) {
          const { client, ssr } = builder.environments;
          if (client !== undefined && ssr !== undefined) {
            await Promise.all([builder.build(ssr), builder.build(client)]);
          }
        },
      },
      name: 'test:parallel-build',
    };
    const builder = await createBuilder({
      ...configOf(app, { plugins: [signal, late, parallel] }),
      builder: {},
      environments: await environmentsOf(app),
    });
    await builder.buildApp();
    const bundle = await bundleOf(path.join(app.root, 'dist/server'));

    expect(bundle).toContain(`${JSON.stringify(PENDING)} === build`);
  });

  it('keeps its selection where Waku’s `allow-server` makes a client module the compile read its exports', async () => {
    const app = await made();
    const waku = {
      ...changing('/components/live-card.tsx', 'ssr'),
      name: 'waku:vite-plugins:allow-server',
    };
    const { bundle, buildId } = await built(app, { plugins: [waku] });

    expect(bundle).toContain(`${JSON.stringify(buildId)} === build`);
  });

  it('gives the build’s id to the bundle where its output writes it, whatever its `outDir`', async () => {
    const app = await made();
    const { bundle, buildId } = await built(app, { serverDir: 'dist/elsewhere' });

    expect(bundle).toContain(`${JSON.stringify(buildId)} === build`);
  });

  it('gives the id to the bundle of an output named of Rolldown’s own `cwd`', async () => {
    const app = await made();
    const { bundle, buildId } = await built(app, {
      serverCwd: app.root,
      serverDir: 'dist/relative',
    });

    expect(bundle).toContain(`${JSON.stringify(buildId)} === build`);
  });

  it('selects of a configuration file’s build, each environment resolved of its own', async () => {
    const app = await made();
    await writeFile(path.join(app.root, 'entry.ts'), ENTRY);
    await writeFile(path.join(app.root, 'client.ts'), CLIENT_ENTRY);
    const config = path.join(app.root, 'vite.config.mjs');
    await writeFile(
      config,
      [
        `import { reactiveState } from ${JSON.stringify(PLUGIN)};`,
        '',
        'export default {',
        String.raw`  build: { emptyOutDir: true, minify: false, rolldownOptions: { external: [/^react(?:-dom)?(?:\/|$)/u] } },`,
        '  builder: {},',
        '  environments: {',
        "    client: { build: { outDir: 'dist/client', rolldownOptions: { input: 'client.ts' } } },",
        "    ssr: { build: { outDir: 'dist/server', ssr: 'entry.ts' } },",
        '  },',
        "  logLevel: 'silent',",
        '  plugins: [reactiveState({ app: false })],',
        `  resolve: { alias: [{ find: '@', replacement: ${JSON.stringify(app.src)} }] },`,
        '};',
        '',
      ].join('\n'),
    );
    // Of Vite's default, each environment resolves the file anew, its plugins made anew.
    const builder = await createBuilder({
      configFile: config,
      configLoader: 'native',
      root: app.root,
    });
    await builder.buildApp();
    const buildId = readPropertyBuild(app.out)?.buildId ?? '';
    const bundle = await bundleOf(path.join(app.root, 'dist/server'));

    expect(builder.config.builder?.sharedConfigBuild).toBe(false);
    expect(bundle).toContain(`${JSON.stringify(buildId)} === build`);
  });

  it('selects nothing of a build of one environment, whose browser’s bundle it never sees', async () => {
    const app = await made();
    await writeFile(path.join(app.root, 'entry.ts'), ENTRY);
    await build(configOf(app));
    const bundle = await bundleOf(path.join(app.root, 'dist'));

    // The runtime is as the package wrote it: it reads a global no build defines.
    expect(bundle).toContain('typeof __REACTIVE_STATE_PROPERTY_BUILD__');
    expect(bundle).not.toContain(PENDING);
  });

  it('gives `vite dev` nothing of the build: the runtime reads no build', async () => {
    const app = await made();
    const server = await createServer({
      ...configOf(app),
      appType: 'custom',
      server: { middlewareMode: true, ws: false },
    });
    try {
      const result = await server.environments.ssr.transformRequest(RUNTIME);

      expect(result?.code).toContain('typeof __REACTIVE_STATE_PROPERTY_BUILD__');
      expect(result?.code).not.toContain(PENDING);
    } finally {
      await server.close();
    }
  });
});
