import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { NextConfig } from 'next';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GENERATED } from '../src/compiler/app-route.ts';
import { LOADER, REACTIVE_SOURCES, withReactiveState } from '../src/next/config.ts';

/**
 * How an application connects to reactive state: `withReactiveState` in its `next.config.ts`, whose
 * Turbopack loader hands an import of a component's source the root entry the compile wrote.
 */

/** The loader, as Turbopack's loader runner requires it. */
const loader = createRequire(import.meta.url)('../src/next/loader.cjs') as (this: {
  readonly resourcePath: string;
  readonly getOptions: () => Readonly<Record<string, string>>;
}) => string;

const ROOT = path.resolve('/apps/project-todo');

/** `config` with the flags Next.js still takes in `experimental`, though it types them no more. */
function given(
  config: NextConfig,
  flags: Readonly<Record<string, boolean | undefined>>,
): NextConfig {
  return { ...config, experimental: flags };
}

/** What the loader makes of `file`, under the options `withReactiveState` sets. */
function load(file: string, options: Readonly<Record<string, string>> = {}): string {
  return loader.call({
    getOptions: () => ({ out: '.reactive', root: ROOT, src: 'src', ...options }),
    resourcePath: file,
  });
}

describe('withReactiveState', () => {
  it('adds the loader for every `.reactive.tsx` source of the application, and this package', () => {
    const config = withReactiveState({ cacheComponents: true }, { root: ROOT });

    expect(config).toStrictEqual({
      cacheComponents: true,
      transpilePackages: ['@arkorlab/reactive-state'],
      turbopack: {
        rules: {
          [REACTIVE_SOURCES]: {
            as: '*.tsx',
            condition: { not: 'foreign' },
            loaders: [{ loader: LOADER, options: { out: '.reactive', root: ROOT, src: 'src' } }],
          },
        },
      },
    });
    expect(path.isAbsolute(LOADER)).toBe(true);
    expect(existsSync(LOADER)).toBe(true);
  });

  it('keeps every other rule and option, and the packages already compiled, once', () => {
    const svg = { as: '*.js', loaders: ['@svgr/webpack'] };
    const original: NextConfig = {
      transpilePackages: ['@arkorlab/reactive-state', 'other'],
      turbopack: { resolveAlias: { underscore: 'lodash' }, rules: { '*.svg': svg } },
    };

    const config = withReactiveState(original, { out: 'generated', root: ROOT, src: 'app-src' });

    expect(config.transpilePackages).toStrictEqual(['@arkorlab/reactive-state', 'other']);
    expect(config.turbopack?.resolveAlias).toStrictEqual({ underscore: 'lodash' });
    expect(config.turbopack?.rules?.['*.svg']).toBe(svg);
    expect(config.turbopack?.rules?.[REACTIVE_SOURCES]).toMatchObject({
      loaders: [{ options: { out: 'generated', root: ROOT, src: 'app-src' } }],
    });
    expect(original.turbopack?.rules).toStrictEqual({ '*.svg': svg });
  });

  it('tells the loader where the application turned sharing off, and nothing where it did not', () => {
    const off = withReactiveState({ cacheComponents: true }, { root: ROOT, share: false });
    const on = withReactiveState({ cacheComponents: true }, { root: ROOT, share: true });

    expect(off.turbopack?.rules?.[REACTIVE_SOURCES]).toMatchObject({
      loaders: [{ options: { share: 'off' } }],
    });
    expect(on.turbopack?.rules?.[REACTIVE_SOURCES]).toStrictEqual({
      as: '*.tsx',
      condition: { not: 'foreign' },
      loaders: [{ loader: LOADER, options: { out: '.reactive', root: ROOT, src: 'src' } }],
    });
  });

  it('takes the directory `next` runs in for the application’s root unless told another', () => {
    const rule = withReactiveState().turbopack?.rules?.[REACTIVE_SOURCES];

    expect(rule).toMatchObject({ loaders: [{ options: { root: process.cwd() } }] });
  });

  it('refuses a config of page extensions other than Next.js’s own, which the compile reads an app directory by, and takes them in any order', () => {
    expect(() => withReactiveState({ pageExtensions: ['page.tsx', 'page.ts'] })).toThrow(
      'The config withReactiveState is given sets `pageExtensions` to ["page.tsx","page.ts"]',
    );
    expect(() => withReactiveState({ pageExtensions: ['mdx', 'tsx', 'ts', 'jsx', 'js'] })).toThrow(
      'a page of another would be a route it never registers, whose reactive root renders without the guards of the route middleware around it',
    );
    expect(withReactiveState({ pageExtensions: ['js', 'jsx', 'ts', 'tsx'] })).toMatchObject({
      pageExtensions: ['js', 'jsx', 'ts', 'tsx'],
    });
  });

  it('refuses a config with a rule of its own for the same sources', () => {
    expect(() =>
      withReactiveState({ turbopack: { rules: { [REACTIVE_SOURCES]: { loaders: ['x'] } } } }),
    ).toThrow(/already has a rule/u);
  });
});

describe('withReactiveState, of an application built by hand', () => {
  /** This package's adapter, which a platform's command names in `NEXT_ADAPTER_PATH`. */
  const adapter = fileURLToPath(new URL('../src/next/adapter.ts', import.meta.url));
  /** Where the suite's applications are made: in this package. */
  const packageDir = fileURLToPath(new URL('../', import.meta.url));
  const made: string[] = [];

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const dir of made.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  /**
   * An application the compile wrote its output for: the cached component of the shared children
   * among it.
   */
  function compiled(): string {
    const root = mkdtempSync(path.join(packageDir, '.reactive-state-config-'));
    made.push(root);
    mkdirSync(path.join(root, '.reactive'));
    writeFileSync(path.join(root, '.reactive', 'shared-child.tsx'), `${GENERATED}\n'use cache';\n`);
    return root;
  }

  it('refuses a config that leaves Cache Components off, which the cached component every root imports is built with', () => {
    vi.stubEnv('NEXT_ADAPTER_PATH', '');
    const root = compiled();

    expect(() => withReactiveState({}, { root })).toThrow(
      'The config withReactiveState is given leaves `cacheComponents` unset',
    );
    expect(() => withReactiveState({ cacheComponents: false }, { root })).toThrow(
      'The config withReactiveState is given sets `cacheComponents: false`',
    );
    expect(() => withReactiveState({}, { out: 'generated', root })).not.toThrow();
    expect(withReactiveState({ cacheComponents: true }, { root })).toMatchObject({
      cacheComponents: true,
    });
  });

  it('takes the flags Next.js still builds `use cache` with, though they are deprecated, for Cache Components on', () => {
    vi.stubEnv('NEXT_ADAPTER_PATH', '');
    const root = compiled();

    expect(() => {
      return withReactiveState(
        { experimental: { useCache: true } satisfies Readonly<Record<string, boolean>> },
        { root },
      );
    }).not.toThrow();
    expect(() => {
      return withReactiveState(
        { experimental: { cacheComponents: true } satisfies Readonly<Record<string, boolean>> },
        { root },
      );
    }).not.toThrow();
  });

  it('takes a handwritten shared-child module of a custom output directory for the application’s own, which no compile wrote', () => {
    vi.stubEnv('NEXT_ADAPTER_PATH', '');
    const root = compiled();
    const directory = path.join(root, 'src', 'generated');
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      path.join(directory, 'shared-child.tsx'),
      'export default function SharedChild() { return null; }\n',
    );

    expect(
      withReactiveState({ cacheComponents: false }, { out: 'src/generated', root }),
    ).toMatchObject({ cacheComponents: false });
  });

  it('ignores a cached shared child a compile wrote where sharing is off, as the next compile writes none', () => {
    vi.stubEnv('NEXT_ADAPTER_PATH', '');
    const root = compiled();

    expect(() => withReactiveState({ cacheComponents: false }, { root })).toThrow(
      'The config withReactiveState is given sets `cacheComponents: false`',
    );
    expect(withReactiveState({ cacheComponents: false }, { root, share: false })).toMatchObject({
      cacheComponents: false,
    });
    expect(withReactiveState({}, { root, share: false })).not.toHaveProperty('cacheComponents');
  });

  it('reads `experimental.cacheComponents` as Next.js does, which it moves over the top-level option', () => {
    vi.stubEnv('NEXT_ADAPTER_PATH', '');
    const root = compiled();
    const off = given({ cacheComponents: true }, { cacheComponents: false });
    const on = given({ cacheComponents: false }, { cacheComponents: true });

    expect(() => withReactiveState(off, { root })).toThrow(
      'The config withReactiveState is given sets `cacheComponents: false`',
    );
    expect(withReactiveState(on, { root })).toMatchObject(on);
    // Next.js overwrites the option with what is present, even where it says nothing.
    expect(() =>
      withReactiveState(given({ cacheComponents: true }, { cacheComponents: undefined }), { root }),
    ).toThrow('The config withReactiveState is given leaves `cacheComponents` unset');
    // A directive of its own (`experimental.useCache`) is still one of the flags that builds it.
    expect(() =>
      withReactiveState(given({}, { cacheComponents: false, useCache: true }), { root }),
    ).not.toThrow();
  });

  it('leaves Cache Components to the adapter a build goes through, as this package’s turns it on', () => {
    const root = compiled();
    vi.stubEnv('NEXT_ADAPTER_PATH', adapter);

    expect(withReactiveState({}, { root })).not.toHaveProperty('cacheComponents');

    vi.stubEnv('NEXT_ADAPTER_PATH', '');

    expect(withReactiveState({ adapterPath: adapter }, { root })).toMatchObject({
      adapterPath: adapter,
    });
  });

  it('leaves Cache Components to this package’s adapter alone, by whichever path to it, and refuses as for none where the adapter is another', () => {
    const root = compiled();
    const unset = 'The config withReactiveState is given leaves `cacheComponents` unset';
    // Another adapter — a platform's own, named where this package's would wrap it — which turns
    // Cache Components on nowhere.
    const other = path.join(root, 'platform-adapter.mjs');
    writeFileSync(other, "export default { name: 'platform' };\n");
    // This package's, by a link to it.
    const linked = path.join(root, 'linked-adapter.ts');
    symlinkSync(adapter, linked);
    vi.stubEnv('REACTIVE_STATE_PLATFORM_ADAPTER', other);

    vi.stubEnv('NEXT_ADAPTER_PATH', other);

    expect(() => withReactiveState({}, { root })).toThrow(unset);

    vi.stubEnv('NEXT_ADAPTER_PATH', path.join(root, 'gone-adapter.mjs'));

    expect(() => withReactiveState({ cacheComponents: false }, { root })).toThrow(
      'The config withReactiveState is given sets `cacheComponents: false`',
    );

    vi.stubEnv('NEXT_ADAPTER_PATH', '');

    expect(() => withReactiveState({ adapterPath: other }, { root })).toThrow(unset);
    expect(() => withReactiveState({ adapterPath: linked }, { root })).not.toThrow();

    // The config's own names the adapter, ahead of the platform's command, as Next.js reads them.
    vi.stubEnv('NEXT_ADAPTER_PATH', adapter);

    expect(() => withReactiveState({ adapterPath: other }, { root })).toThrow(unset);
  });
});

describe('the loader', () => {
  it('re-exports the root entry the compile wrote for a component, from the source’s directory', () => {
    expect(load(path.join(ROOT, 'src/components/project.reactive.tsx'))).toBe(
      'export { default } from "../../.reactive/components/project.root.tsx";\n',
    );
    expect(load(path.join(ROOT, 'src/components/todo/editor.reactive.tsx'))).toBe(
      'export { default } from "../../../.reactive/components/todo/editor.root.tsx";\n',
    );
  });

  it('names an entry beside the source relatively, never as a package', () => {
    expect(load(path.join(ROOT, 'counter.reactive.tsx'), { src: '.' })).toBe(
      'export { default } from "./.reactive/counter.root.tsx";\n',
    );
    expect(load(path.join(ROOT, 'src/page.reactive.tsx'), { out: 'src/generated' })).toBe(
      'export { default } from "./generated/page.root.tsx";\n',
    );
  });

  it('reads a path from the application’s root as one', () => {
    expect(load('src/components/project.reactive.tsx')).toBe(
      'export { default } from "../../.reactive/components/project.root.tsx";\n',
    );
  });

  it('refuses a source outside the components the compile reads', () => {
    expect(() => load(path.join(ROOT, 'lib/project.reactive.tsx'))).toThrow(
      /not a component under/u,
    );
    expect(() => load(path.join(ROOT, 'src/project.tsx'))).toThrow(/not a component under/u);
  });
});
