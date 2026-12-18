import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Plugin, ResolvedConfig } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';

import { sha256 } from '../src/next/compile-digest-record.ts';
import { inert, KEEPS_READS, PENDING, selectionOf } from '../src/vite/property-build.ts';

/**
 * What Vite's plugin watches of a production build before it gives the server's bundle the build's
 * id (`src/vite/property-build.ts`): a define's value that reads nothing, each other plugin's hook
 * wrapped as it was — its filter, its order, its `this` — and told of each file the compile read
 * that it changes, the runtime's reading of the build written the stand-in, and the bundle given
 * the id in its place, but a file a compressed copy of is beside.
 */

/** The runtime's reading of the build, by its real path, as Vite names the module. */
const RUNTIME = fileURLToPath(new URL('../src/next/property-build.ts', import.meta.url));

/** The context of a hook of the server's environment of a build that writes its bundle. */
const WRITTEN = {
  environment: { config: { build: { write: true }, consumer: 'server' }, name: 'ssr' },
} as const;

/** The context of a hook of the server's environment of a scan, which writes no bundle. */
const SCAN = {
  environment: { config: { build: { write: false }, consumer: 'server' }, name: 'ssr' },
} as const;

/** The context of a hook of the browser's environment of a build that writes its bundle. */
const BROWSER = {
  environment: { config: { build: { write: true }, consumer: 'client' }, name: 'client' },
} as const;

/** A resolved configuration of a production build of `plugins`, under `root`. */
function configOf(
  root: string,
  plugins: readonly Plugin[],
  more: Readonly<Record<string, unknown>> = {},
): ResolvedConfig {
  return {
    build: { watch: null },
    builder: {},
    command: 'build',
    define: {},
    environments: {},
    plugins,
    root,
    ...more,
  } as unknown as ResolvedConfig;
}

/** What a compile answers a plugin, of one file it read and the build `buildId`. */
function propertiesOf(
  file: string,
  buildId: string,
): NonNullable<Parameters<NonNullable<ReturnType<typeof selectionOf>>['compiled']>[0]> {
  return {
    buildId,
    config: path.join(path.dirname(file), 'tsconfig.json'),
    define: '__REACTIVE_STATE_PROPERTY_BUILD__',
    // What the compile read of the file: what each test writes it before it compiles.
    digests: { [file]: sha256(readFileSync(file, 'utf8')) },
    files: [file],
    requests: [],
    resolutions: [],
    runtime: [],
  };
}

/** A plugin of the name `name` that changes each module it is handed. */
function changingAs(name: string): Plugin {
  return { name, transform: (code: string) => `${code}// changed\n` };
}

/** A plugin of the name `name` that loads `file` as `code`. */
function loadingAs(name: string, file: string, code: string): Plugin {
  return { load: (id: string) => (id === file ? code : undefined), name };
}

/** What a configuration adds of `options`, Rolldown's transform of each module. */
function transforming(options: unknown): Readonly<Record<string, unknown>> {
  return { build: { rolldownOptions: { transform: options }, watch: null } };
}

describe('what the Vite plugin watches of a build before it selects props', () => {
  const directories: string[] = [];

  async function made(): Promise<string> {
    const directory = await mkdtemp(path.join(tmpdir(), 'reactive-state-selection-'));
    directories.push(directory);
    return directory;
  }

  afterAll(async () => {
    for (const directory of directories.splice(0)) {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it("stands for a build's id by a text of its length that no build's id is", () => {
    expect(PENDING).toHaveLength('b_'.length + 20);
    expect(PENDING).not.toMatch(/^b_[\da-f]{20}$/u);
  });

  it('takes a define of JSON, `undefined` or a member of `globalThis`, and refuses another', () => {
    for (const value of [
      '"production"',
      '1',
      'true',
      'null',
      '{"a":1}',
      'undefined',
      'globalThis',
    ]) {
      expect(inert(value)).toBe(true);
    }

    expect(inert('globalThis.__VINEXT_NEXT_PHASE')).toBe(true);
    // Vite's own `import.meta.env`: an object of members each of which reads nothing.
    expect(inert('{"HOST": globalThis.RUNTIME_MODE, "MODE": "production", "SSR": undefined}')).toBe(
      true,
    );
    expect(inert('{"MODE": window.mode}')).toBe(false);
    expect(inert('{"MODE": globalThis.mode()}')).toBe(false);
    expect(inert('window.location')).toBe(false);
    expect(inert('props.secret')).toBe(false);
    expect(inert('globalThis["a"]')).toBe(false);
  });

  it('watches nothing of `vite dev`, of a build that watches, nor of one of no builder', async () => {
    const root = await made();

    expect(selectionOf(configOf(root, [], { command: 'serve' }))).toBeUndefined();
    expect(selectionOf(configOf(root, [], { build: { watch: {} } }))).toBeUndefined();
    // Nor of a build of one environment, of no builder of Vite's: the browser's goes unwatched.
    expect(selectionOf(configOf(root, [], { builder: undefined }))).toBeUndefined();
  });

  it('writes the runtime the stand-in where it reads the global, not where it names it', async () => {
    const root = await made();
    const selection = selectionOf(configOf(root, []));
    const code = [
      "export const PROPERTY_BUILD_DEFINE = '__REACTIVE_STATE_PROPERTY_BUILD__';",
      'export function verifiedPropertyBuild(build) {',
      "  return typeof __REACTIVE_STATE_PROPERTY_BUILD__ === 'string' && __REACTIVE_STATE_PROPERTY_BUILD__ === build;",
      '}',
    ].join('\n');

    expect(selection?.transform(code, RUNTIME)).toBe(
      [
        "export const PROPERTY_BUILD_DEFINE = '__REACTIVE_STATE_PROPERTY_BUILD__';",
        'export function verifiedPropertyBuild(build) {',
        `  return typeof ${JSON.stringify(PENDING)} === 'string' && ${JSON.stringify(PENDING)} === build;`,
        '}',
      ].join('\n'),
    );
    expect(selection?.transform(code, `${RUNTIME}?raw`)).toBeUndefined();
  });

  it("keeps a wrapped hook's filter, order and `this`, and tells of a change of a file read", async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const contexts: unknown[] = [];
    const filter = { id: /\.tsx$/u };
    const plugin: Plugin = {
      name: 'test:changing',
      transform: {
        filter,
        handler(code) {
          // eslint-disable-next-line unicorn/no-this-outside-of-class -- What Vite hands a hook as `this`, which the wrapper keeps.
          contexts.push(this);
          return `${code}// changed\n`;
        },
        order: 'pre',
      },
    };
    const selection = selectionOf(configOf(root, [plugin]));
    selection?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    const hook = plugin.transform as {
      filter: unknown;
      order: unknown;
      handler: (this: unknown, code: string, id: string) => unknown;
    };

    expect(hook.filter).toBe(filter);
    expect(hook.order).toBe('pre');
    await expect(Promise.resolve(hook.handler.call(WRITTEN, 'a\n', read))).resolves.toBe(
      'a\n// changed\n',
    );
    expect(contexts).toStrictEqual([WRITTEN]);
    expect(selection?.finish()).toBe('`test:changing` changed read.tsx');
  });

  it('tells of a load of a file read only where it loads other code than the file holds', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const asIs = loadingAs('test:as-is', read, 'export {};\n');
    const other = loadingAs('test:other', read, 'export const leaked = 1;\n');
    const call = (each: Plugin): unknown => {
      const handler = each.load as (this: unknown, id: string) => unknown;
      return handler.call(WRITTEN, read);
    };
    const kept = selectionOf(configOf(root, [asIs]));
    kept?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    call(asIs);

    // What the file holds, as the bundler would read it itself: no refusal, of no bundle here.
    expect(kept?.finish()).toBe('no server bundle holds the runtime');

    const refused = selectionOf(configOf(root, [other]));
    refused?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    call(other);

    expect(refused?.finish()).toBe('`test:other` changed read.tsx');
  });

  it("tells of no change a plugin allowed to change a file makes, nor of a scan's", async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const allowed = changingAs('vite:react-compiler');
    const other = changingAs('test:changing');
    const selection = selectionOf(configOf(root, [allowed, other]));
    selection?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    const call = (each: Plugin, context: unknown): unknown => {
      const handler = each.transform as (this: unknown, code: string, id: string) => unknown;
      return handler.call(context, 'a\n', read);
    };
    // A scan of the server's environment, then the build of it that writes its bundle.
    selection?.started(SCAN, []);
    call(other, SCAN);
    selection?.started(WRITTEN, []);
    call(allowed, WRITTEN);

    expect(KEEPS_READS.has('vite:react-compiler')).toBe(true);
    // No refusal: the build's id is given where a server's bundle holds the stand-in, of none here.
    expect(selection?.finish()).toBe('no server bundle holds the runtime');
  });

  it('watches a plugin an environment answers inside a promise of a list', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const late = changingAs('test:late');
    const plugin: Plugin = {
      applyToEnvironment: () => [Promise.resolve([late])],
      name: 'test:answering',
    };
    const selection = selectionOf(configOf(root, [plugin]));
    selection?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    const answered = (plugin.applyToEnvironment as (environment: unknown) => unknown)({});
    // Vite flattens what it is answered, a promise's too, before it takes the plugins.
    const [promised] = answered as readonly Promise<readonly Plugin[]>[];
    const [resolved] = (await promised) ?? [];
    (resolved?.transform as (this: unknown, code: string, id: string) => unknown).call(
      WRITTEN,
      'a\n',
      read,
    );

    expect(selection?.finish()).toBe('`test:late` changed read.tsx');
  });

  it('watches the plugins of each environment’s own configuration, of a build of none shared', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const selection = selectionOf(configOf(root, []));
    selection?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    // An environment's configuration, resolved anew, of plugins made anew.
    const own = changingAs('test:own');
    selection?.watched(configOf(root, [own]));
    (own.transform as (this: unknown, code: string, id: string) => unknown).call(
      WRITTEN,
      'a\n',
      read,
    );

    expect(selection?.finish()).toBe('`test:own` changed read.tsx');
  });

  it('tells of a change a hook answers of code other than a string, as Rolldown takes it', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    // A code of an object, as Rolldown's `RolldownMagicString` is, which Rolldown reads the text of.
    const plugin: Plugin = {
      name: 'test:magic',
      transform: (code: string) => ({ code: { toString: () => `${code}// changed\n` } }) as never,
    };
    const selection = selectionOf(configOf(root, [plugin]));
    selection?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    selection?.started(WRITTEN, []);
    (plugin.transform as (this: unknown, code: string, id: string) => unknown).call(
      WRITTEN,
      'a\n',
      read,
    );

    expect(selection?.finish()).toBe('`test:magic` changed read.tsx');
  });

  it('tells of a change of a hook another plugin calls as a function, of no environment', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const plugin = changingAs('test:called');
    const selection = selectionOf(configOf(root, [plugin]));
    selection?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    selection?.started(WRITTEN, []);
    const handler = plugin.transform as (this: unknown, code: string, id: string) => unknown;

    expect(handler('a\n', read)).toBe('a\n// changed\n');
    expect(selection?.finish()).toBe('`test:called` changed read.tsx');
  });

  it('refuses a hook a plugin set once it was wrapped, and a plugin Rolldown runs of none', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const plugin = changingAs('test:set');
    const set = selectionOf(configOf(root, [plugin]));
    set?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    // Set once the package wrapped it: what Vite hands Rolldown goes unwatched.
    Object.assign(plugin, { transform: (code: string) => `${code}// set\n` });
    const environment = { ...WRITTEN.environment, plugins: [plugin] };
    set?.started({ environment }, [plugin]);

    expect(set?.finish()).toBe('the `transform` of `test:set` went unwatched');

    const joined = selectionOf(configOf(root, []));
    joined?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    // A plugin Rolldown was handed that is none of the environment's, as an `options` hook adds.
    joined?.started({ environment: { ...WRITTEN.environment, plugins: [] } }, [
      { name: 'test:joined' },
    ]);

    expect(joined?.finish()).toBe('`test:joined` joined the build unwatched');
  });

  it("refuses where an environment's last build wrote nothing, which it checked of nothing", async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const selection = selectionOf(configOf(root, []));
    selection?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    selection?.started(WRITTEN, []);
    // Built again of no bundle written, whose output another tool writes: unwatched.
    selection?.started(SCAN, []);

    expect(selection?.finish()).toBe('the last build of `ssr` wrote nothing, so it went unchecked');
  });

  it('refuses an import whose resolution throws, and goes on with the build', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const selection = selectionOf(configOf(root, []));
    selection?.compiled({
      ...propertiesOf(read, `b_${'0'.repeat(20)}`),
      resolutions: [{ file: path.join(root, 'other.tsx'), from: read, request: './other' }],
    });
    // A plugin's `resolveId` that throws, as the environment resolves the import.
    const context = { ...WRITTEN, resolve: () => Promise.reject(new Error('unresolved')) };
    selection?.started(context, []);
    selection?.reached(context, read);
    await selection?.built(context);

    expect(selection?.finish()).toBe(
      '`./other` of read.tsx resolves otherwise than the compile read',
    );
  });

  it('refuses the runtime of another copy of the package, and keeps its own sources', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    // Another installed copy of the package, beside the one whose plugin runs.
    const copy = path.join(root, 'node_modules', '@arkorlab', 'reactive-state');
    await mkdir(path.join(copy, 'src', 'no-authority'), { recursive: true });
    await writeFile(path.join(copy, 'package.json'), '{ "name": "@arkorlab/reactive-state" }\n');
    const request = '@arkorlab/reactive-state/no-authority';

    /** What a build answers of the runtime `request` resolved to the module `id`. */
    async function finishedOf(id: string): Promise<string | undefined> {
      const selection = selectionOf(configOf(root, []));
      selection?.compiled({ ...propertiesOf(read, `b_${'0'.repeat(20)}`), runtime: [request] });
      const context = { ...WRITTEN, resolve: () => Promise.resolve({ id }) };
      selection?.started(context, []);
      selection?.reached(context, read);
      await selection?.built(context);
      return selection?.finish();
    }

    await expect(finishedOf(path.join(copy, 'src/no-authority/runtime.ts'))).resolves.toBe(
      `\`${request}\` of read.tsx resolves to another copy of the package, whose modules go unchecked`,
    );
    // The package's own runtime: no refusal of it, and none of the bundle but that it holds none.
    await expect(finishedOf(RUNTIME)).resolves.toBe('no server bundle holds the runtime');
  });

  it("refuses Oxc's options and Rolldown's transform of what may change what a module reads", async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const refusalOf = (more: Readonly<Record<string, unknown>>): string | undefined => {
      const selection = selectionOf(configOf(root, [], more));
      selection?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
      return selection?.finish();
    };

    expect(refusalOf({ oxc: { define: { RELEASE: 'window.release' } } })).toBe(
      'the define of `RELEASE` reads what a module holds (`oxc.define`)',
    );
    expect(refusalOf({ oxc: { plugins: { styledComponents: {} } } })).toBe(
      'Vite transforms each module of `oxc.plugins`',
    );
    expect(refusalOf({ oxc: { typescript: { rewriteImportExtensions: 'rewrite' } } })).toBe(
      "Vite rewrites each import's extension (`oxc.typescript.rewriteImportExtensions`)",
    );
    expect(refusalOf(transforming({ inject: { $: 'jquery' } }))).toBe(
      'Vite transforms each module of `build.rolldownOptions.transform.inject`',
    );
    expect(refusalOf(transforming({ define: { RELEASE: 'props.release' } }))).toBe(
      'the define of `RELEASE` reads what a module holds (`build.rolldownOptions.transform.define`)',
    );
    expect(
      refusalOf({
        environments: {
          ssr: { build: { rolldownOptions: { transform: { dropLabels: ['DEV'] } } } },
        },
      }),
    ).toBe(
      'Vite transforms each module of `environments.ssr.build.rolldownOptions.transform.dropLabels`',
    );
    // TypeScript's and JSX's, as vinext's are: no refusal, of no bundle here.
    expect(
      refusalOf({
        oxc: { jsx: { runtime: 'automatic' }, jsxRefreshInclude: /\.tsx$/u, typescript: {} },
      }),
    ).toBe('no server bundle holds the runtime');
  });

  it('wraps a hook of builds one after another once, and tells the build that watches it alone', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    let calls = 0;
    const answered = changingAs('test:answered');
    // One plugin of two builds, as a process that builds twice hands each its inline plugins.
    const plugin: Plugin = {
      applyToEnvironment: () => [answered],
      name: 'test:shared',
      transform(code: string) {
        calls += 1;
        return `${code}// changed\n`;
      },
    };
    const first = selectionOf(configOf(root, [plugin]));
    first?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    const { applyToEnvironment, transform } = plugin;
    first?.started(WRITTEN, []);

    expect(first?.finish()).toBe('no server bundle holds the runtime');

    const second = selectionOf(configOf(root, [plugin]));
    second?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
    second?.started(WRITTEN, []);
    (plugin.transform as (this: unknown, code: string, id: string) => unknown).call(
      WRITTEN,
      'a\n',
      read,
    );

    // The same wrapper, which calls the plugin once and tells the build that watches it now.
    expect(plugin.transform).toBe(transform);
    expect(plugin.applyToEnvironment).toBe(applyToEnvironment);
    expect(calls).toBe(1);
    expect(second?.finish()).toBe('`test:shared` changed read.tsx');
    // The build that finished is told of nothing more.
    expect(first?.finish()).toBe('no server bundle holds the runtime');
  });

  it('tells of a change of a file read made before the compile answered which it read', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const plugin = changingAs('test:early');
    const selection = selectionOf(configOf(root, [plugin]));
    selection?.started(WRITTEN, []);
    // Another plugin's `buildStart` loads a client (`this.load`) while the package compiles.
    (plugin.transform as (this: unknown, code: string, id: string) => unknown).call(
      WRITTEN,
      'a\n',
      read,
    );
    selection?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));

    expect(selection?.finish()).toBe('`test:early` changed read.tsx');
  });

  it("refuses a plugin's `options` that changes the plugins Rolldown runs, or its transform", async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const given = { name: 'test:given', transform: (code: string) => code };
    const refusalOf = (plugin: Plugin): string | undefined => {
      const selection = selectionOf(configOf(root, [plugin]));
      selection?.compiled(propertiesOf(read, `b_${'0'.repeat(20)}`));
      selection?.started(WRITTEN, []);
      const options = { plugins: [given], transform: { target: 'es2024' } };
      (plugin.options as (this: unknown, options: unknown) => unknown).call(WRITTEN, options);
      return selection?.finish();
    };

    // A plugin of the same name, of another transform, in the place of the one Vite handed it.
    expect(
      refusalOf({
        name: 'test:swapping',
        options: (options) => ({ ...options, plugins: [{ ...given, transform: () => 'x' }] }),
      }),
    ).toBe('the `options` of `test:swapping` changed the plugins Rolldown runs');
    expect(
      refusalOf({
        name: 'test:defining',
        options(options) {
          Object.assign(options.transform ?? {}, { define: { RELEASE: 'props.release' } });
        },
      }),
    ).toBe('the `options` of `test:defining` defines `RELEASE`, which reads what a module holds');
    expect(
      refusalOf({
        name: 'test:injecting',
        options: (options) => ({ ...options, transform: { inject: { $: 'jquery' } } }),
      }),
    ).toBe("the `options` of `test:injecting` changed Rolldown's transform");
    // A define of JSON, as Vite's own adds the configuration's: no refusal, of no bundle here.
    expect(
      refusalOf({
        name: 'test:json',
        options(options) {
          Object.assign(options.transform ?? {}, { define: { RELEASE: '"1"' } });
        },
      }),
    ).toBe('no server bundle holds the runtime');
    // An answer of the same plugins and transform: no refusal, of no bundle here.
    expect(refusalOf({ name: 'test:same', options: (options) => ({ ...options }) })).toBe(
      'no server bundle holds the runtime',
    );
  });

  it('tells of a load, and of a module the bundler reads itself, of other code than the compile read', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export const name = (user) => user.name;\n');
    const properties = propertiesOf(read, `b_${'0'.repeat(20)}`);
    // A plugin of code generation writes the file anew once the compile read it.
    await writeFile(read, 'export const name = (user) => JSON.stringify(user);\n');
    const asItIsNow = loadingAs('test:as-it-is-now', read, readFileSync(read, 'utf8'));
    const loaded = selectionOf(configOf(root, [asItIsNow]));
    loaded?.compiled(properties);
    loaded?.started(WRITTEN, []);
    (asItIsNow.load as (this: unknown, id: string) => unknown).call(WRITTEN, read);

    expect(loaded?.finish()).toBe('`test:as-it-is-now` changed read.tsx');

    // Of no plugin's load: the bundler reads the file as it is once its environment is built.
    const context = { ...WRITTEN, resolve: () => Promise.resolve(null) };
    const itself = selectionOf(configOf(root, []));
    itself?.compiled(properties);
    itself?.started(context, []);
    itself?.reached(context, read);
    await itself?.built(context);

    expect(itself?.finish()).toBe('read.tsx changed once the compile read it');
  });

  it('takes the id back from the bundle of a build an environment builds after it', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const bundle = path.join(root, 'index.js');
    const buildId = `b_${'1'.repeat(20)}`;
    // The runtime's stand-in, and a root of the same bundle that reads the build's id itself.
    const text = `const build = ${JSON.stringify(PENDING)};\nconst reads = { build: "${buildId}" };\n`;
    await writeFile(bundle, text);
    const selection = selectionOf(configOf(root, []));
    selection?.compiled(propertiesOf(read, buildId));
    selection?.started(WRITTEN, []);
    selection?.wrote(WRITTEN, [bundle]);

    expect(selection?.finish()).toBeUndefined();
    await expect(readFile(bundle, 'utf8')).resolves.not.toBe(text);

    // An environment built once the build was checked: what it runs would go unchecked.
    selection?.started(BROWSER, []);

    // The runtime's stand-in comes back, and the root keeps the id it reads.
    await expect(readFile(bundle, 'utf8')).resolves.toBe(text);
  });

  it('refuses to go on where a bundle given the id changed before it is taken back', async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const bundle = path.join(root, 'index.js');
    await writeFile(bundle, `const build = ${JSON.stringify(PENDING)};\n`);
    const selection = selectionOf(configOf(root, []));
    selection?.compiled(propertiesOf(read, `b_${'1'.repeat(20)}`));
    selection?.started(WRITTEN, []);
    selection?.wrote(WRITTEN, [bundle]);

    expect(selection?.finish()).toBeUndefined();

    // Of a bundle changed since, the id's place is not known: the build cannot keep it.
    await writeFile(bundle, `// moved\n${await readFile(bundle, 'utf8')}`);

    expect(() => selection?.started(BROWSER, [])).toThrow(
      'index.js changed once the build was checked: the id it was given cannot be taken back',
    );
  });

  it("gives the server's bundle the build's id, but a file a compressed copy of is beside", async () => {
    const root = await made();
    const read = path.join(root, 'read.tsx');
    await writeFile(read, 'export {};\n');
    const server = path.join(root, 'dist/server');
    await mkdir(path.join(server, 'chunks'), { recursive: true });
    const text = `const build = ${JSON.stringify(PENDING)};\n`;
    await writeFile(path.join(server, 'index.js'), text);
    await writeFile(path.join(server, 'chunks/page.mjs'), text);
    await writeFile(path.join(server, 'chunks/kept.js'), text);
    await writeFile(path.join(server, 'chunks/kept.js.br'), 'compressed');
    const client = path.join(root, 'dist/client');
    await mkdir(client, { recursive: true });
    await writeFile(path.join(client, 'index.js'), text);
    const buildId = `b_${'1'.repeat(20)}`;
    const selection = selectionOf(configOf(root, []));
    selection?.compiled(propertiesOf(read, buildId));
    selection?.started(WRITTEN, []);
    selection?.started(BROWSER, []);
    // Each file of code each environment wrote, wherever its output names it.
    selection?.wrote(
      WRITTEN,
      ['index.js', 'chunks/page.mjs', 'chunks/kept.js'].map((file) => path.join(server, file)),
    );
    selection?.wrote(BROWSER, [path.join(client, 'index.js')]);

    expect(selection?.finish()).toBeUndefined();
    await expect(readFile(path.join(server, 'index.js'), 'utf8')).resolves.toBe(
      `const build = ${JSON.stringify(buildId)};\n`,
    );
    await expect(readFile(path.join(server, 'chunks/page.mjs'), 'utf8')).resolves.toContain(
      buildId,
    );
    await expect(readFile(path.join(server, 'chunks/kept.js'), 'utf8')).resolves.toBe(text);
    // A client's bundle runs no root: it keeps the stand-in.
    await expect(readFile(path.join(client, 'index.js'), 'utf8')).resolves.toBe(text);
  });
});
