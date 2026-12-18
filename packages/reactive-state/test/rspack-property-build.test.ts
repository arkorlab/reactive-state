import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  type Configuration,
  type MultiStats,
  rspack,
  type RspackPluginInstance,
} from '@rspack/core';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { readPropertyBuild } from '../src/compiler/property-build-record.ts';
import { PENDING } from '../src/no-authority/build-id.ts';
import { compileNoAuthorityProject } from '../src/no-authority/compile-project.ts';
import { reactiveState } from '../src/rspack/rules.ts';
import { type Application, removed } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';
import { SELECTION_FILES } from './support/no-authority-selection-app.ts';

/**
 * The selection of props of Rspack's rule, of a production
 * build of rshono's shape — a compiler of the browser's and one of the server's, each given the
 * rule by rshono's `rspack` hook with what it says of the build (`isServer`, `isDev`): where the
 * build loads each file the compile read as it read it, through the loaders that keep what a
 * client reads, and resolves each import the compile followed as it resolved it, the server's
 * bundle — the runtime bundled in it — is given the build's id, so each root hands its clients
 * what they read; another loader, an alias, a define that reads what a module holds, or a runtime
 * the bundle does not hold keeps the stand-in, which no build is, and each root hands its props
 * whole.
 */

// A compile and two compilers of their own in each test, which a loaded machine runs past five seconds.
vi.setConfig({ testTimeout: 120_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));

/** The runtime's reading of the build, of the package's own sources. */
const RUNTIME = fileURLToPath(new URL('../src/next/property-build.ts', import.meta.url));

/**
 * An entry of the application's server: its page, of each root that reads part of its props, which
 * it hands on — of an entry that exports it alone, and no library's, Rspack takes nothing it exports
 * for used, and links no import a function of none of it makes.
 */
const ENTRY = "import Page from './src/app/page';\n\nReflect.set(globalThis, 'page', Page);\n";

/** An entry of the browser's bundle: the clients the server's roots hand their props. */
const CLIENT_ENTRY = [
  "export { LiveCard } from './src/components/live-card';",
  "export { default as Rows } from './.reactive/components/rows.client';",
  '',
].join('\n');

/** A Client Component of the same export as the one the overview renders, which reads it whole. */
const OTHER_CARD = [
  "'use client';",
  '',
  'export function LiveCard({ document }: { document: unknown }) {',
  '  return <pre>{JSON.stringify(document)}</pre>;',
  '}',
  '',
].join('\n');

/** A loader that adds a comment to each module it is given. */
const CHANGING_LOADER = `module.exports = (source) => \`\${source}\\n// changed\\n\`;\n`;

/** What a build adds to the two configurations of rshono's shape. */
interface More {
  readonly alias?: Readonly<Record<string, string>>;
  /** Rules of both compilers, after the configuration's own. */
  readonly rules?: readonly unknown[];
  /** Plugins of both compilers. */
  readonly plugins?: readonly RspackPluginInstance[];
  /** The options of the builtin SWC loader in place of the configuration's own. */
  readonly swc?: Readonly<Record<string, unknown>>;
  /** The uses of the configuration's own rule in place of its SWC loader's. */
  readonly use?: unknown;
  /** The compilers the build runs, of each configuration: both unless said; `legacy`, a second browser's. */
  readonly sides?: readonly ('client' | 'legacy' | 'server')[];
  /** How many compilers run at once: as Rspack chooses unless said. */
  readonly parallelism?: number;
  /** The modules of both compilers whose imports Rspack does not parse (`module.noParse`). */
  readonly noParse?: RegExp | ((request: string) => boolean);
  /** Whether the compilers build once as they watch, in place of a run. */
  readonly watch?: boolean;
}

/** rshono's options of the builtin SWC loader, of the server's targets. */
const SWC = {
  detectSyntax: 'auto',
  jsc: { transform: { react: { development: false, runtime: 'automatic' } } },
} as const;

/**
 * Each package a module of the server's imports, as rshono's Node preset keeps it out of the bundle
 * of the server's components: of a package's name, an external; of a path or the source's alias, the
 * module itself. So the runtime is in the server's bundle by the rule's `externals` alone.
 */
function externalPackages(
  { request }: { readonly request?: string | undefined },
  callback: (error?: Error, result?: string) => void,
): void {
  const external = request !== undefined && !/^(?:\.|\/|@\/|builtin:)/u.test(request);
  callback(undefined, external ? `commonjs ${request}` : undefined);
}

/** A run of `child`, a child compiler, by `run`. */
async function ranChild(child: {
  run(callback: (error: Error | null) => void): void;
}): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    child.run((error) => {
      if (error === null) resolve();
      else reject(error);
    });
  });
}

/** A plugin that makes a child compiler as each compilation ends, of `only`'s alone if said, and runs it. */
function childRunner(only?: string): RspackPluginInstance {
  return {
    apply(compiler) {
      if (only !== undefined && compiler.options.name !== only) return;
      compiler.hooks.thisCompilation.tap('test:runner', (compilation) => {
        compilation.hooks.processAssets.tapPromise({ name: 'test:runner', stage: 0 }, async () => {
          await ranChild(compilation.createChildCompiler('test-child', {}, []));
        });
      });
    },
  };
}

/** Whether `request`, a module's whole, is of the live card through SWC's loader: not its file alone. */
function loadedCard(request: string): boolean {
  return request.startsWith('builtin:swc-loader') && request.endsWith('live-card.tsx');
}

/** The configuration of one compiler of `app`'s build, as rshono writes it, as `more` says. */
function configOf(
  app: Application,
  side: 'client' | 'legacy' | 'server',
  more: More,
): Configuration {
  const server = side === 'server';
  return {
    context: app.root,
    devtool: false,
    entry: { main: path.join(app.root, server ? 'entry.ts' : 'client.ts') },
    infrastructureLogging: { level: 'none' },
    mode: 'production',
    module: {
      rules: [
        {
          test: /\.[cm]?[jt]sx?$/u,
          type: 'javascript/auto',
          use: (more.use ?? [{ loader: 'builtin:swc-loader', options: more.swc ?? SWC }]) as never,
        },
        ...((more.rules ?? []) as NonNullable<Configuration['module']>['rules'] & unknown[]),
      ],
      ...(more.noParse !== undefined && { noParse: more.noParse }),
    },
    name: side,
    optimization: { minimize: false },
    output: { clean: true, path: path.join(app.root, 'dist', side) },
    plugins: [...(more.plugins ?? [])],
    resolve: {
      alias: { ...more.alias, '@': app.src },
      extensions: ['.tsx', '.ts', '.jsx', '.js'],
    },
    target: server ? 'node' : 'web',
    ...(server && { externals: [externalPackages] }),
  };
}

/** The runtime's comparison of a root's build with `id`, as Rspack writes it of a define. */
function comparedWith(id: string): string {
  return `${JSON.stringify(id)} === build`;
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

/**
 * Builds `app` through the rule as rshono builds an application, as `more` says: the browser's
 * compiler and the server's, each configuration given the rule with what rshono's hook says of it.
 * Its server's bundle, and the build's id.
 */
async function built(
  app: Application,
  more: More = {},
): Promise<{ readonly bundle: string; readonly buildId: string }> {
  await writeFile(path.join(app.root, 'entry.ts'), ENTRY);
  await writeFile(path.join(app.root, 'client.ts'), CLIENT_ENTRY);
  // The outputs the browser's entry names, as an earlier build left them.
  await compileNoAuthorityProject({ app: false, projectDir: app.root, skip: ['dist'] });
  const rule = reactiveState({ projectDir: app.root, skip: ['dist'] });
  const sides = more.sides ?? ['client', 'server'];
  const configs = sides.map((side) =>
    rule(configOf(app, side, more), { isDev: false, isServer: side === 'server' }),
  );
  const compiler = rspack(
    Object.assign(configs, more.parallelism === undefined ? {} : { parallelism: more.parallelism }),
  );
  const stats = await new Promise<MultiStats>((resolve, reject) => {
    const ended = (error: Error | null, result: MultiStats | undefined): void => {
      compiler.close(() => {
        if (error !== null || result === undefined) reject(error ?? new Error('No stats.'));
        else resolve(result);
      });
    };
    if (more.watch === true) {
      const watching = compiler.watch({ aggregateTimeout: 0 }, (error, result) => {
        watching.close(() => {
          ended(error, result);
        });
      });
    } else compiler.run(ended);
  });
  if (stats.hasErrors()) throw new Error(stats.toString('errors-only'));
  return {
    buildId: readPropertyBuild(app.out)?.buildId ?? '',
    bundle: await bundleOf(path.join(app.root, 'dist/server')),
  };
}

describe("the selection of props of Rspack's rule", () => {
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

  it("gives a production build it checked the build's id, the runtime bundled in it", async () => {
    const app = await made();
    const { bundle, buildId } = await built(app);

    expect(buildId).toMatch(/^b_[\da-f]{20}$/u);
    // The runtime compares a root's build with the build's id, and no longer with the stand-in.
    expect(bundle).toContain(comparedWith(buildId));
    expect(bundle).not.toContain(PENDING);
    // No read of the global stays: the name stays only as the text of the runtime's constant.
    expect(bundle).not.toMatch(/(?<!')__REACTIVE_STATE_PROPERTY_BUILD__(?!')/u);
  });

  it('keeps its selection where a loader changes a file the compile did not read', async () => {
    const app = await made();
    const loader = path.join(app.root, 'changing-loader.cjs');
    await writeFile(loader, CHANGING_LOADER);
    const rules = [{ test: /lib[\\/]rows\.ts$/u, use: [{ loader }] }];
    const { bundle, buildId } = await built(app, { rules });

    expect(bundle).toContain(comparedWith(buildId));
  });

  it('hands props whole where a loader it does not know runs on a file the compile read', async () => {
    const app = await made();
    const loader = path.join(app.root, 'changing-loader.cjs');
    await writeFile(loader, CHANGING_LOADER);
    const rules = [{ test: /components[\\/]live-card\.tsx$/u, use: [{ loader }] }];
    const { bundle } = await built(app, { rules });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('hands props whole where a loader it does not know runs on the runtime', async () => {
    const app = await made();
    const loader = path.join(app.root, 'changing-loader.cjs');
    await writeFile(loader, CHANGING_LOADER);
    const rules = [{ test: (file: string) => file === RUNTIME, use: [{ loader }] }];
    const { bundle } = await built(app, { rules });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('hands props whole where an import the compile followed resolves to another module', async () => {
    const app = await made();
    const other = path.join(app.src, 'components/other-card.tsx');
    await writeFile(other, OTHER_CARD);
    const { bundle } = await built(app, { alias: { '@/components/live-card$': other } });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('hands props whole of a define whose value reads what a module holds', async () => {
    const app = await made();
    const plugins = [new rspack.DefinePlugin({ RELEASE: 'window.location.hash' })];
    const { bundle } = await built(app, { plugins });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('hands props whole of a define another plugin adds as it is applied, of a function', async () => {
    const app = await made();
    const adding: RspackPluginInstance = {
      apply(compiler) {
        new compiler.rspack.DefinePlugin({ release: () => 'read' }).apply(compiler);
      },
    };
    const { bundle } = await built(app, { plugins: [adding] });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it("hands props whole where another define gives the runtime's global a value", async () => {
    const app = await made();
    const plugins = [
      new rspack.DefinePlugin({ __REACTIVE_STATE_PROPERTY_BUILD__: '"b_00000000000000000000"' }),
    ];
    const { bundle, buildId } = await built(app, { plugins });

    expect(bundle).not.toContain(comparedWith(buildId));
  });

  it('hands props whole of a module Rspack provides, or keeps of no file', async () => {
    const app = await made();
    const provided = await built(app, {
      plugins: [new rspack.ProvidePlugin({ helper: path.join(app.src, 'lib/rows.ts') })],
    });

    expect(provided.bundle).toContain(comparedWith(PENDING));

    const virtual = await built(await made(), {
      plugins: [new rspack.experiments.VirtualModulesPlugin({ 'virtual.ts': 'export {};' })],
    });

    expect(virtual.bundle).toContain(comparedWith(PENDING));
  });

  it('hands props whole where a plugin ignores an import the compile followed', async () => {
    const app = await made();
    const plugins = [new rspack.IgnorePlugin({ resourceRegExp: /\/live-card$/u })];
    const { bundle } = await built(app, { plugins });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('hands props whole where a plugin reads modules’ files itself', async () => {
    const app = await made();
    const reading: RspackPluginInstance = {
      apply(compiler) {
        compiler.hooks.compilation.tap('test:reading', (compilation) => {
          const hooks = compiler.rspack.NormalModule.getCompilationHooks(compilation);
          hooks.readResource.for('memory').tapAsync('test:reading', (_context, callback) => {
            callback(null, Buffer.from('export {};'));
          });
        });
      },
    };
    const { bundle } = await built(app, { plugins: [reading] });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it("hands props whole of a rule's uses of each module, whose options Rspack keeps of one", async () => {
    const app = await made();
    const other = path.join(app.src, 'components/other-card.tsx');
    await writeFile(other, OTHER_CARD);
    // SWC's own paths, of the overview's root alone: its import of the card is the other card's.
    const paths = { '@/components/live-card': ['./src/components/other-card.tsx'] };
    const elsewhere = { ...SWC, jsc: { ...SWC.jsc, baseUrl: app.root, paths } };
    const use = ({ resource }: { readonly resource: string }): unknown[] => {
      const options = resource.endsWith('overview.root.tsx') ? elsewhere : SWC;
      return [{ loader: 'builtin:swc-loader', options }];
    };
    const { bundle } = await built(app, { use });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('hands props whole of two loaders of one ident, of which Rspack keeps one', async () => {
    const app = await made();
    const optimizer = { globals: { vars: { X: 'y' } } };
    const changing = { ...SWC, jsc: { transform: { ...SWC.jsc.transform, optimizer } } };
    const use = [{ ident: 'swc', loader: 'builtin:swc-loader', options: changing }];
    // A later rule of no module, of the same ident: the table holds its options alone.
    const rules = [
      { test: /\.none$/u, use: [{ ident: 'swc', loader: 'builtin:swc-loader', options: SWC }] },
    ];
    const { bundle } = await built(app, { rules, use });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('hands props whole where a plugin builds modules apart, of a child compiler', async () => {
    const app = await made();
    const child: RspackPluginInstance = {
      apply(compiler) {
        compiler.hooks.make.tap('test:child', (compilation) => {
          compilation.createChildCompiler('test-child', {}, []);
        });
      },
    };
    const { bundle } = await built(app, { plugins: [child] });

    expect(bundle).toContain(comparedWith(PENDING));

    // Of a plugin before the rule's, as its own compilation starts.
    const early: RspackPluginInstance = {
      apply(compiler) {
        compiler.hooks.thisCompilation.tap('test:early', (compilation) => {
          compilation.createChildCompiler('test-early', {}, []);
        });
      },
    };
    const before = await built(await made(), { plugins: [early] });

    expect(before.bundle).toContain(comparedWith(PENDING));
  });

  it("keeps what refused the selection of a child compiler's run, which runs its hooks", async () => {
    const app = await made();
    const { bundle } = await built(app, { plugins: [childRunner()] });

    expect(bundle).toContain(comparedWith(PENDING));

    // Of the server's alone, beside an alias the run's own hooks would take for checked.
    const other = await made();
    const card = path.join(other.src, 'components/other-card.tsx');
    await writeFile(card, OTHER_CARD);
    const aliased = await built(other, {
      alias: { '@/components/live-card$': card },
      plugins: [childRunner('server')],
    });

    expect(aliased.bundle).toContain(comparedWith(PENDING));
  });

  it("selects nothing of two browser's compilers, of which it would watch one", async () => {
    const app = await made();
    const { bundle, buildId } = await built(app, { sides: ['client', 'legacy', 'server'] });

    expect(bundle).toContain(comparedWith(PENDING));
    expect(bundle).not.toContain(comparedWith(buildId));
  });

  it('hands props whole where Rspack parses no import of a file the compile read', async () => {
    const app = await made();
    const { bundle } = await built(app, { noParse: /live-card\.tsx$/u });

    expect(bundle).toContain(comparedWith(PENDING));

    // Of the module's whole request, its loaders too, as Rspack reads the condition.
    const loaded = await built(await made(), { noParse: loadedCard });

    expect(loaded.bundle).toContain(comparedWith(PENDING));

    // Of a pattern of `y`, which Rspack reads anywhere in the text, as of none.
    const sticky = await built(await made(), { noParse: /live-card\.tsx$/uy });

    expect(sticky.bundle).toContain(comparedWith(PENDING));
  });

  it('selects nothing of a build that watches, as of a development build', async () => {
    const app = await made();
    const { bundle, buildId } = await built(app, { watch: true });

    expect(bundle).toContain(comparedWith(PENDING));
    expect(bundle).not.toContain(comparedWith(buildId));
  });

  it("hands props whole of SWC's options that change what a module reads", async () => {
    const app = await made();
    const swc = {
      ...SWC,
      jsc: { transform: { ...SWC.jsc.transform, optimizer: { globals: { vars: { X: 'y' } } } } },
    };
    const { bundle } = await built(app, { swc });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('hands props whole where the runtime stays out of the server’s bundle', async () => {
    const app = await made();
    const runtime = '@arkorlab/reactive-state/no-authority';
    const plugins = [new rspack.ExternalsPlugin('commonjs', [runtime])];
    const { bundle, buildId } = await built(app, { plugins });

    expect(bundle).toContain(`require("${runtime}")`);
    expect(bundle).not.toContain(comparedWith(buildId));
  });

  it('hands props whole where a file the compile read changes as the build runs', async () => {
    const app = await made();
    const card = path.join(app.src, 'components/live-card.tsx');
    // Once the server's modules are built, so that no loader compiles the application again: of
    // a change before, the compile's next build moves the id, which refuses the selection too.
    const changing: RspackPluginInstance = {
      apply(compiler) {
        if (compiler.options.name !== 'server') return;
        compiler.hooks.afterCompile.tapPromise('test:changing', async () => {
          const text = await readFile(card, 'utf8');
          await writeFile(card, text.replace('document.title', 'JSON.stringify(document)'));
        });
      },
    };
    const { bundle } = await built(app, { plugins: [changing] });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('checks each module of a project whose path holds a `#`, which Rspack writes otherwise', async () => {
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

    expect(plain.bundle).toContain(comparedWith(plain.buildId));

    const loader = path.join(app.root, 'changing-loader.cjs');
    await writeFile(loader, CHANGING_LOADER);
    const rules = [{ test: /components[\\/]live-card\.tsx$/u, use: [{ loader }] }];
    const { bundle } = await built(app, { rules });

    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('gives no id to a file of the server’s output the build did not write', async () => {
    const app = await made();
    const loader = path.join(app.root, 'changing-loader.cjs');
    await writeFile(loader, CHANGING_LOADER);
    const rules = [{ test: /components[\\/]live-card\.tsx$/u, use: [{ loader }] }];
    await built(app, { rules });
    // A build of the same id that writes nothing: the bundle on disk is the refused one's.
    const unwritten: RspackPluginInstance = {
      apply(compiler) {
        if (compiler.options.name === 'server') compiler.hooks.shouldEmit.tap('test', () => false);
      },
    };
    const { bundle } = await built(app, { plugins: [unwritten] });

    expect(bundle).toContain('// changed');
    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('hands props whole where React is made external as another module', async () => {
    const app = await made();
    const plugins = [new rspack.ExternalsPlugin('commonjs', { react: 'commonjs preact/compat' })];
    const { bundle } = await built(app, { plugins });

    expect(bundle).toContain('require("preact/compat")');
    expect(bundle).toContain(comparedWith(PENDING));
  });

  it('gives the id however many compilers run at once, of the one that ends last', async () => {
    const app = await made();
    const { bundle, buildId } = await built(app, { parallelism: 1 });

    expect(bundle).toContain(comparedWith(buildId));
  });

  it('selects nothing of a server’s compiler alone, whose browser’s bundle it never sees', async () => {
    const app = await made();
    const { bundle } = await built(app, { sides: ['server'] });

    expect(bundle).toContain(comparedWith(PENDING));
  });
});
