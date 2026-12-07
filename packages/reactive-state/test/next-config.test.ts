import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { NextConfig } from 'next';
import { afterEach, assert, describe, expect, it, vi } from 'vitest';

import { GENERATED } from '../src/compiler/app-route.ts';
import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { SHARED_CHILD } from '../src/compiler/shared-child.ts';
import {
  LOADER,
  loaderOptionsOf,
  REACTIVE_SOURCES,
  withReactiveState,
} from '../src/next/config.ts';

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

/** What the loader makes of `file`, under the options `withReactiveState` sets. */
function load(file: string, options: Readonly<Record<string, string>> = {}): string {
  return loader.call({
    getOptions: () => ({ out: '.reactive', root: ROOT, src: 'src', ...options }),
    resourcePath: file,
  });
}

function loadConfigured(file: string, config: NextConfig): string {
  const rule = config.turbopack?.rules?.[REACTIVE_SOURCES];
  assert(rule !== undefined);
  const options = loaderOptionsOf(rule);
  assert(options !== undefined);
  return load(file, options);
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

  it('accepts a prefetch configuration before any cache output exists', () => {
    expect(
      withReactiveState({ cacheComponents: false }, { prefetch: 'minutes', root: ROOT }),
    ).toMatchObject({ cacheComponents: false });
  });

  it('loads the requested root with unused cached output and an older manifest', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'reactive-state-cache-config-'));
    try {
      const srcDir = path.join(root, 'src');
      const appDir = path.join(srcDir, 'app');
      const outDir = path.join(root, '.reactive');
      const entry = path.join(outDir, 'components/status.root.tsx');
      const status = 'src/components/status.reactive.tsx';
      const exported = 'export { default } from "../../.reactive/components/status.root.tsx";\n';
      const page = path.join(appDir, 'status', '[name]');
      const component = path.join(srcDir, 'components');
      mkdirSync(page, { recursive: true });
      mkdirSync(component);
      writeFileSync(
        path.join(page, 'page.tsx'),
        [
          "import Status from '@/components/status.reactive';",
          'export default async function Page({ params }: { params: Promise<{ name: string }> }) {',
          '  const { name } = await params;',
          '  return <Status name={name} />;',
          '}',
        ].join('\n'),
      );
      writeFileSync(
        path.join(component, 'status.reactive.tsx'),
        [
          "import Badge from '@/components/badge.reactive';",
          'export default function Status({ name }: { readonly name: string }) {',
          '  return <p>{name} is ready <Badge /></p>;',
          '}',
        ].join('\n'),
      );
      writeFileSync(
        path.join(component, 'badge.reactive.tsx'),
        'export default function Badge() { return <span>Online</span>; }\n',
      );
      writeFileSync(
        path.join(root, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { jsx: 'react-jsx', paths: { '@/*': ['./src/*'] } } }),
      );
      const options = { appDir, outDir, prefetch: 'minutes', srcDir };
      // The shared compile writes the cached shared child, which Next.js builds with the option on.
      const config = { cacheComponents: true };
      const shared = compileApp(options);

      expect(shared.refusals).toStrictEqual([]);
      expect(shared.manifest?.routes).toMatchObject([{ route: '/status/[name]', shared: true }]);
      expect(shared.outputs.get(entry)).not.toContain('use cache');
      expect(shared.outputs.get(path.join(outDir, 'components/badge.root.tsx'))).toContain(
        "'use cache: private'",
      );

      writeOutputs(shared.outputs, outDir);

      const wrapped = withReactiveState(config, { prefetch: 'minutes', root });

      expect(loadConfigured(status, wrapped)).toBe(exported);

      const privateRoot = compileApp({ ...options, share: false });

      expect(privateRoot.refusals).toStrictEqual([]);
      expect(privateRoot.outputs.get(entry)).toContain("'use cache: private'");

      writeOutputs(privateRoot.outputs, outDir);
      writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(shared.manifest));

      expect(loadConfigured(status, withReactiveState(config, { root }))).toBe(exported);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('checks a cached shared child even without a configured prefetch', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'reactive-state-cache-config-'));
    try {
      const out = path.join(root, '.reactive');
      mkdirSync(out);
      writeFileSync(
        path.join(out, `${SHARED_CHILD}.tsx`),
        `${GENERATED}\nexport default async function SharedChild() { 'use cache'; return null; }\n`,
      );
      const legacy = { cacheComponents: false, experimental: { useCache: true } };

      expect(() => withReactiveState({ cacheComponents: false }, { root })).toThrow(
        'generated a cached shared child',
      );
      expect(withReactiveState({ cacheComponents: false }, { root, share: false })).toMatchObject({
        cacheComponents: false,
      });
      expect(withReactiveState(legacy, { root })).toMatchObject(legacy);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('loads a custom output directory with a handwritten shared-child module', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'reactive-state-cache-config-'));
    try {
      const out = path.join('src', 'generated');
      const directory = path.join(root, out);
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        path.join(directory, `${SHARED_CHILD}.tsx`),
        'export default function SharedChild() { return null; }\n',
      );

      expect(withReactiveState({ cacheComponents: false }, { root, out })).toMatchObject({
        cacheComponents: false,
      });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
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
