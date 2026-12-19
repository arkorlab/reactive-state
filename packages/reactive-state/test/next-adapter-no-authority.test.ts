import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { NextAdapter, NextConfig } from 'next';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { readPropertyBuild } from '../src/compiler/property-build-record.ts';
import { createReactiveAdapter } from '../src/next/adapter.ts';
import {
  loaderOptions,
  loaderOptionsOf,
  REACTIVE_SOURCES,
  reactiveRule,
} from '../src/next/config.ts';
import { PROPERTY_BUILD_DEFINE } from '../src/next/property-build.ts';
import { type Application, removed } from './fixtures/application.ts';
import { noAuthorityApp } from './support/no-authority-app.ts';
import { SELECTION_FILES } from './support/no-authority-selection-app.ts';

/**
 * The adapter, of an application that runs no authority (`authority: false` of `withReactiveState`):
 * it compiles it, as a bundler's plugin does, and builds nothing of the authority's — no rewrite, no
 * Cache Components required — and of a production build, checks what the roots may hand their
 * clients against the config Next.js builds by, once the platform's adapter changed it: the build
 * the compile recorded is defined in the server's bundle where nothing resolves otherwise what the
 * compile read, and nowhere else.
 */

// A compile of its own in each test, which a loaded machine runs past five seconds.
vi.setConfig({ testTimeout: 120_000 });

const PACKAGE = fileURLToPath(new URL('../', import.meta.url));
const BUILD = 'phase-production-build';
const DEV = 'phase-development-server';

const apps: Application[] = [];

/** An application of the selection's files, which the suite removes after it. */
async function made(): Promise<Application> {
  const app = await noAuthorityApp(PACKAGE, SELECTION_FILES);
  apps.push(app);
  return app;
}

/** The config `withReactiveState` makes of `app`, of `more`. */
function configOf(app: Application, more: NextConfig = {}): NextConfig {
  const loader = loaderOptions({ authority: false, root: app.root });
  return {
    ...more,
    turbopack: { ...more.turbopack, rules: { [REACTIVE_SOURCES]: reactiveRule(loader) } },
  };
}

/** What `adapter` makes of `config` of `app`, in `phase`, of Next.js run in `projectDir`. */
async function modified(
  app: Application,
  config: NextConfig,
  phase: string,
  { adapter = createReactiveAdapter(), projectDir = app.root } = {},
): Promise<NextConfig> {
  const context = { nextVersion: '16.5.0', phase, projectDir };
  const built = await adapter.modifyConfig?.(config as never, context as never);
  return built as NextConfig;
}

/** The options of the package's loader in `config`, if any. */
function optionsOf(config: NextConfig): unknown {
  const rule = config.turbopack?.rules?.[REACTIVE_SOURCES];
  return rule === undefined ? undefined : loaderOptionsOf(rule);
}

/** The build the server's bundle of `config` defines. */
function defined(config: NextConfig): string | undefined {
  return config.compiler?.defineServer?.[PROPERTY_BUILD_DEFINE] as string | undefined;
}

describe('the adapter, of an application that runs no authority', () => {
  afterAll(async () => {
    for (const each of apps.splice(0)) {
      await removed(each);
    }
  });

  it('compiles it, adds nothing of the authority’s, and defines the build it checked', async () => {
    const app = await made();
    const built = await modified(app, configOf(app), BUILD);
    const record = readPropertyBuild(app.out);

    expect(record?.buildId).toMatch(/^b_/u);
    expect(defined(built)).toBe(record?.buildId);
    expect(built.transpilePackages).toStrictEqual(['@arkorlab/reactive-state']);
    expect(built.turbopack?.rules).toStrictEqual(configOf(app).turbopack?.rules);
    expect(built).not.toHaveProperty('rewrites');
    expect(built).not.toHaveProperty('cacheComponents');
  });

  it('defines none in development, where it compiles all the same', async () => {
    const app = await made();
    const built = await modified(app, configOf(app), DEV);

    expect(readPropertyBuild(app.out)).toBeDefined();
    expect(defined(built)).toBeUndefined();
  });

  it('tells the loader of development the directory Next.js runs in, and of a build none', async () => {
    const app = await made();
    const loader = loaderOptions({ authority: false, root: app.root });
    // The loader compiles as the adapter does: of the directory Next.js runs in, and its config.
    const developed = await modified(app, configOf(app), DEV);

    expect(optionsOf(developed)).toStrictEqual({ ...loader, devProjectDir: app.root });

    const tsconfigPath = 'tsconfig.json';
    const named = await modified(app, configOf(app, { typescript: { tsconfigPath } }), DEV);

    expect(optionsOf(named)).toStrictEqual({
      ...loader,
      devProjectDir: app.root,
      devTsconfigPath: tsconfigPath,
    });

    // The root Turbopack reads, which Next.js fills in, bounds what the loader tells it of.
    const rooted = await modified(app, configOf(app, { turbopack: { root: app.root } }), DEV);

    expect(optionsOf(rooted)).toStrictEqual({
      ...loader,
      devProjectDir: app.root,
      devRoot: app.root,
    });

    // A production build's loader answers at once: its rule is the one `withReactiveState` set.
    const built = await modified(app, configOf(app), BUILD);

    expect(optionsOf(built)).toStrictEqual(loader);
  });

  it('defines none where the platform’s adapter aliases what the compile read', async () => {
    const app = await made();
    const platform: NextAdapter = {
      modifyConfig: (config) => {
        return {
          ...config,
          turbopack: { ...config.turbopack, resolveAlias: { '@/components/live-card': './x.tsx' } },
        };
      },
      name: 'platform',
    };
    const built = await modified(app, configOf(app), BUILD, {
      adapter: createReactiveAdapter(platform),
    });

    expect(readPropertyBuild(app.out)).toBeDefined();
    expect(defined(built)).not.toBe(readPropertyBuild(app.out)?.buildId);
  });

  it('defines none where the sources are compiled otherwise than the compile reads them', async () => {
    const app = await made();
    const built = await modified(app, configOf(app, { compiler: { emotion: true } }), BUILD);

    expect(defined(built)).not.toBe(readPropertyBuild(app.out)?.buildId);

    // Of a Babel configuration, the compile proves nothing, and records nothing.
    await writeFile(path.join(app.root, '.babelrc'), '{}\n');
    const babel = await modified(app, configOf(app), BUILD);

    expect(readPropertyBuild(app.out)).toBeUndefined();
    expect(defined(babel)).toBeUndefined();
  });

  it('compiles by the configuration of the directory Next.js runs in, and checks by it', async () => {
    const app = await made();
    // Next.js runs in a directory of its own, whose configuration it reads the sources by: the
    // compile reads the JSX by it too, as of a build of the authority — and proves nothing of it
    // where it is not the one each source resolves its imports by, so none is defined.
    const next = path.join(app.root, 'web');
    await mkdir(next);
    await writeFile(
      path.join(next, 'tsconfig.json'),
      `${JSON.stringify({ extends: '../tsconfig.json' })}\n`,
    );
    const built = await modified(app, configOf(app), BUILD, { projectDir: next });

    expect(existsSync(path.join(app.out, 'components/rows.root.tsx'))).toBe(true);
    expect(readPropertyBuild(app.out)).toBeUndefined();
    expect(defined(built)).toBeUndefined();
  });

  it('reads the `app` directory of the directory Next.js runs in, and refuses what it holds', async () => {
    const app = await made();
    // Next.js serves the `app` of its own directory: a route middleware there would run nowhere.
    const next = path.join(app.root, 'web');
    await mkdir(path.join(next, 'app'), { recursive: true });
    await writeFile(
      path.join(next, 'tsconfig.json'),
      `${JSON.stringify({ extends: '../tsconfig.json' })}\n`,
    );
    await writeFile(
      path.join(next, 'app', 'middleware.ts'),
      'export default async function () {}\n',
    );
    const refused = modified(app, configOf(app), BUILD, { projectDir: next });

    await expect(refused).rejects.toThrow(/web\/app\/middleware\.ts:1:1: A route middleware/u);
  });

  it('checks a record of the configuration Next.js reads of another directory', async () => {
    const app = await made();
    // Next.js runs in a directory beside the sources, and reads their configuration by its path.
    const next = `${app.root}-web`;
    apps.push({ ...app, root: next });
    await mkdir(next);
    const tsconfigPath = path.relative(next, app.tsconfig);
    const config = configOf(app, { typescript: { tsconfigPath } });
    const built = await modified(app, config, BUILD, { projectDir: next });
    const record = readPropertyBuild(app.out);

    expect(record && path.resolve(app.out, record.config)).toBe(app.tsconfig);
    expect(defined(built)).toBe(record?.buildId);
  });

  it('defines none of a configuration named by an absolute path', async () => {
    const app = await made();
    // Next.js joins `tsconfigPath` onto its directory, an absolute one too (`load-jsconfig`): which
    // file it reads then is none the compile can say it read.
    const config = configOf(app, { typescript: { tsconfigPath: app.tsconfig } });
    const built = await modified(app, config, BUILD);

    expect(defined(built)).toBeUndefined();
  });
});
