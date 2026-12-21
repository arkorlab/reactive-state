import { statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it, vi } from 'vitest';

import { LOADER, type LoaderOptions, loaderOptionsOf, reactiveRule } from '../src/next/config.ts';
import { reactiveState } from '../src/rspack/rules.ts';
import { type Application, removed } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';

/**
 * The rule Rspack's integration adds to a configuration (`./rspack`, rshono's `rspack` hook): the
 * package's loader, of each `*.reactive.tsx`, told to compile the application before it answers —
 * of a build as of `rspack dev`, as no other step of Rspack's compiles it — of no App Router unless
 * named, and of the bundler's output left out of what the compile reads, by the directory each of a
 * framework's compilers writes under, so the two read alike.
 */

// A compile of its own in some tests, which a loaded machine runs past five seconds.
vi.setConfig({ testTimeout: 120_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));

/** The loader, as Rspack's loader runner calls it. */
const loader = createRequire(import.meta.url)('../src/next/loader.cjs') as (this: {
  readonly resourcePath: string;
  readonly getOptions: () => unknown;
  readonly addDependency: (file: string) => void;
}) => string | Promise<string>;

/** The rule the integration added to `config`, and the options it gives the loader. */
function addedOf(config: { readonly module?: { readonly rules?: readonly unknown[] } }): {
  readonly rule: { readonly enforce: unknown; readonly exclude: RegExp; readonly test: RegExp };
  readonly options: LoaderOptions;
} {
  const rules = config.module?.rules ?? [];
  const rule = rules.at(-1) as {
    readonly enforce: unknown;
    readonly exclude: RegExp;
    readonly test: RegExp;
    readonly use: readonly { readonly loader: string; readonly options: LoaderOptions }[];
  };
  const [item] = rule.use;
  if (item?.loader !== LOADER) throw new Error("The last rule is none of the integration's.");
  return { options: item.options, rule };
}

describe('the Rspack integration of a build that runs no authority', () => {
  const apps: Application[] = [];

  async function made(): Promise<Application> {
    const app = await noAuthorityApp(PACKAGE);
    apps.push(app);
    return app;
  }

  afterAll(async () => {
    for (const each of apps.splice(0)) {
      await removed(each);
    }
  });

  it("adds the loader's rule after the configuration's own, of each component's source", () => {
    const root = path.join(PACKAGE, 'app-of-rspack');
    const own = { test: /\.tsx$/u };
    const config = reactiveState()({
      context: root,
      module: { rules: [own] },
      output: { path: path.join(root, 'dist', 'server') },
    });
    const { options, rule } = addedOf(config);

    expect(config.module.rules[0]).toBe(own);
    expect(rule.enforce).toBe('pre');
    expect(rule.test.test('/app/src/components/counter.reactive.tsx')).toBe(true);
    expect(rule.test.test('/app/src/components/counter.tsx')).toBe(false);
    // A dependency's component is none of the application's, as Next.js's rule leaves it.
    expect(rule.exclude.test('/app/node_modules/kit/counter.reactive.tsx')).toBe(true);
    expect(rule.exclude.test('/app/src/components/counter.reactive.tsx')).toBe(false);
    expect(options).toStrictEqual({
      authority: 'off',
      devApp: false,
      devProjectDir: root,
      devRoot: path.parse(root).root,
      devSkip: ['dist'],
      out: '.reactive',
      root,
      src: 'src',
    });
  });

  it('leaves out the directory each compiler writes under, alike of each compiler', () => {
    const root = path.join(PACKAGE, 'app-of-rspack');
    const of = (output: string): unknown => {
      const config = reactiveState()({ context: root, output: { path: path.join(root, output) } });
      return addedOf(config).options.devSkip;
    };

    expect(of('.rshono/static')).toStrictEqual(['.rshono']);
    expect(of('.rshono/server')).toStrictEqual(['.rshono']);
    // Never the sources: of an output under them, the output's own directory alone.
    expect(of('src/generated')).toStrictEqual(['src/generated']);
    // Nor what is outside the application, which the compile walks none of.
    expect(of('../elsewhere/dist')).toStrictEqual([]);
  });

  it("leaves out the directories it is told of beside its own, and Rspack's own of none named", () => {
    const root = path.join(PACKAGE, 'app-of-rspack');
    const both = ['.rshono', 'dist'];
    const of = (config: {
      readonly context?: string;
      readonly output?: { readonly path: string };
    }) => addedOf(reactiveState({ skip: both })({ ...config })).options.devSkip;

    // rshono's `dev` and `build`, each of its own output, compile alike.
    expect(
      of({ context: root, output: { path: path.join(root, '.rshono/static') } }),
    ).toStrictEqual(both);
    expect(of({ context: root, output: { path: path.join(root, 'dist/server') } })).toStrictEqual(
      both,
    );

    // Of no output named, Rspack writes `dist` in the directory it runs in.
    const here = addedOf(reactiveState()({ context: process.cwd() })).options.devSkip;

    expect(here).toStrictEqual(['dist']);
  });

  it('takes the options it is given: the sources, the outputs, the app and the configuration', () => {
    const root = path.join(PACKAGE, 'app-of-rspack');
    const { options } = addedOf(
      reactiveState({
        app: 'routes',
        out: 'generated',
        projectDir: root,
        src: 'source',
        tsconfigPath: 'tsconfig.app.json',
      })({}),
    );

    expect(options).toMatchObject({
      devApp: 'routes',
      devProjectDir: root,
      devTsconfigPath: 'tsconfig.app.json',
      out: 'generated',
      root,
      src: 'source',
    });
    expect(options.devSkip).toStrictEqual([]);
  });

  it("is the loader's options as Next.js's reading of a rule takes them, and none of another kind", () => {
    const root = path.join(PACKAGE, 'app-of-rspack');
    const { options } = addedOf(reactiveState({ app: 'routes' })({ context: root }));
    const read = (more: Readonly<Record<string, unknown>>): unknown =>
      loaderOptionsOf(reactiveRule({ ...options, ...more } as Parameters<typeof reactiveRule>[0]));

    expect(read({})).toStrictEqual(options);
    expect(read({ devApp: false, devSkip: ['dist', '.rshono'] })).toMatchObject({
      devApp: false,
      devSkip: ['dist', '.rshono'],
    });
    expect(read({ devApp: true })).toBeUndefined();
    expect(read({ devSkip: 'dist' })).toBeUndefined();
    expect(read({ devSkip: ['dist', 1] })).toBeUndefined();
  });

  it('compiles as the loader runs, of no App Router: a middleware in `src/app` is no route', async () => {
    const app = await made();
    await writeFile(
      path.join(app.appDir, 'middleware.ts'),
      'export default async function () {}\n',
    );
    const config = reactiveState()({
      context: app.root,
      output: { path: path.join(app.root, 'dist') },
    });
    const { options } = addedOf(config);
    const dependencies: string[] = [];
    const answered = await loader.call({
      addDependency: (file) => {
        dependencies.push(file);
      },
      getOptions: () => options,
      resourcePath: path.join(app.src, 'components/counter.reactive.tsx'),
    });

    expect(answered).toBe(
      'export { default } from "../../.reactive/components/counter.root.tsx";\n',
    );
    expect(dependencies).toStrictEqual(expect.arrayContaining([app.tsconfig]));
    expect(statSync(path.join(app.out, 'components/counter.root.tsx')).isFile()).toBe(true);
  });

  it('tells Rspack of the configuration a compile could not parse, whose repair runs it again', async () => {
    const app = await made();
    await writeFile(app.tsconfig, (await readFile(app.tsconfig, 'utf8')).replace('{', '{,'));
    const config = reactiveState()({
      context: app.root,
      output: { path: path.join(app.root, 'dist') },
    });
    const { options } = addedOf(config);
    const dependencies: string[] = [];
    const answered = loader.call({
      addDependency: (file) => {
        dependencies.push(file);
      },
      getOptions: () => options,
      resourcePath: path.join(app.src, 'components/counter.reactive.tsx'),
    });

    await expect(answered).rejects.toThrow(/in JSON at position/u);
    expect(dependencies).toStrictEqual(
      expect.arrayContaining([app.tsconfig, path.join(app.root, 'jsconfig.json')]),
    );
  });

  it("reads none of the bundler's output, so a build of it compiles nothing again", async () => {
    const app = await made();
    const config = reactiveState()({
      context: app.root,
      output: { path: path.join(app.root, 'dist') },
    });
    const { options } = addedOf(config);
    const context = {
      addDependency: (): void => undefined,
      getOptions: () => options,
      resourcePath: path.join(app.src, 'components/counter.reactive.tsx'),
    };
    await loader.call(context);
    const digest = path.join(app.out, '.input-digest');
    const before = statSync(digest).mtimeMs;
    await mkdir(path.join(app.root, 'dist'), { recursive: true });
    await writeFile(path.join(app.root, 'dist', 'server.js'), 'export const built = 1;\n');
    await loader.call(context);

    expect(statSync(digest).mtimeMs).toBe(before);
  });
});

/** The names of `plugins`, the rule's own among them. */
function namesOf(plugins: readonly unknown[]): unknown[] {
  return plugins.map((plugin) => (plugin as { readonly name?: unknown }).name);
}

describe("the selection Rspack's rule adds of rshono's production build", () => {
  const root = path.join(PACKAGE, 'app-of-rspack');
  const runtime = '@arkorlab/reactive-state/no-authority';

  /** What the rule gives a configuration of its own `externals` and `plugins`, as `build` says. */
  function given(
    build: Parameters<ReturnType<typeof reactiveState>>[1],
    externals?: unknown,
  ): { readonly plugins: readonly unknown[]; readonly externals: unknown } {
    const own = { name: 'own', apply: (): void => undefined };
    const config = reactiveState()(
      { context: root, externals, plugins: [own], output: { path: path.join(root, 'dist') } },
      build,
    );
    return { externals: config.externals, plugins: config.plugins };
  }

  it("gives each compiler of a production build the selection's plugin after its own", () => {
    expect(namesOf(given({ isDev: false, isServer: false }).plugins)).toStrictEqual([
      'own',
      'reactive-state',
    ]);
    expect(namesOf(given({ isDev: false, isServer: true }).plugins)).toStrictEqual([
      'own',
      'reactive-state',
    ]);
  });

  it("adds nothing but the loader's rule of a development build, or of no hook", () => {
    const own = [/^react$/u];
    for (const build of [undefined, { isDev: true, isServer: true }, { isDev: false }]) {
      const { externals, plugins } = given(build, own);

      expect(namesOf(plugins)).toStrictEqual(['own']);
      expect(externals).toBe(own);
    }
  });

  it("keeps the runtime in the server's bundle, ahead of the configuration's own externals", () => {
    const own = /^react$/u;
    const { externals } = given({ isDev: false, isServer: true }, own);
    const [kept, ...others] = externals as [(data: { request?: string }) => unknown, ...unknown[]];

    expect(others).toStrictEqual([own]);
    // One parameter: of a function of one, Rspack takes what it answers as it answers.
    expect(kept).toHaveLength(1);
    expect(kept({ request: runtime })).toBe(false);
    expect(kept({ request: `${runtime}/client` })).toBe(false);
    expect(kept({ request: '@arkorlab/reactive-state/react' })).toBeUndefined();
    expect(kept({ request: 'react' })).toBeUndefined();
    expect(kept({})).toBeUndefined();
    // The browser's configuration keeps its own: its bundle holds what it imports already.
    expect(given({ isDev: false, isServer: false }, own).externals).toBe(own);
  });

  it("takes each list of the server's externals as it is, and none of none", () => {
    const own = [/^react$/u, { pg: 'commonjs pg' }];
    const listed = given({ isDev: false, isServer: true }, own).externals as unknown[];

    expect(listed.slice(1)).toStrictEqual(own);
    expect(given({ isDev: false, isServer: true }).externals).toHaveLength(1);
  });
});
