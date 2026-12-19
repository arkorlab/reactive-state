import path from 'node:path';

import type { NextAdapter, NextConfig } from 'next';

import { compileNoAuthorityProject } from '../no-authority/compile-project.ts';
import {
  type LoaderOptions,
  REACTIVE_SOURCES,
  reactiveRule,
  requireNoTaint,
  type TurbopackRules,
  withPackage,
} from './config.ts';
import type { PropertyBuild } from './property-build-config.ts';

/**
 * What the adapter does of an application that runs no authority (`authority: false`), which Next.js
 * renders alone: it builds and runs no authority — no route of its, no rewrite, no gate, no Cache
 * Components required — and only checks what the roots may hand their clients. It compiles the
 * application as a bundler's plugin does (`compileNoAuthorityProject`), in each phase that compiles,
 * so the record of what the roots read is the bundle's own (`property-build.json`); and, of a
 * production build, makes of that record what the adapter checks against the config Next.js builds
 * by, once the platform's adapter changed it (`definePropertyBuild`): where the bundle resolves what
 * the compile read as the compile did, the server's bundle defines the build, and each root hands its
 * clients no more of a prop than they read. A record of another configuration than the one Next.js
 * reads the sources by is none, and so is one of a configuration named by an absolute path, which
 * Next.js joins onto its directory.
 */

/** Of the build the adapter compiles, what it is told. */
export interface NoAuthorityBuild {
  /** Whether the phase compiles: a build's or `next dev`'s. */
  readonly compiling: boolean;
  /** Whether the phase is a production build's, whose server's bundle may define the build. */
  readonly building: boolean;
  /** The options of the package's loader, which `withReactiveState` set. */
  readonly loader: LoaderOptions;
  /** The directory Next.js runs in, which may be another than the loader's root. */
  readonly projectDir: string;
  /**
   * The configuration Next.js reads the TypeScript by, from the directory it runs in:
   * `tsconfig.json` unless said.
   */
  readonly tsconfigPath: string | undefined;
}

/**
 * Compiles the application `build` says, where its phase compiles — its sources and outputs where
 * the loader's root says, its JSX by the configuration Next.js reads, as of a build of the authority
 * — and answers what a production build checks of what its roots read; none of another phase, or of
 * a build whose roots read every prop whole.
 */
export async function noAuthorityBuild(
  build: NoAuthorityBuild,
): Promise<PropertyBuild | undefined> {
  if (!build.compiling) return undefined;
  const { loader, projectDir, tsconfigPath } = build;
  // Next.js joins it onto its directory, an absolute one too (`load-jsconfig`): of one, which file
  // its build reads is none the compile can say it read, and none is defined.
  const absolute = tsconfigPath !== undefined && path.isAbsolute(tsconfigPath);
  const options = { out: loader.out, projectDir: loader.root, src: loader.src };
  const { properties } = await compileNoAuthorityProject(options, { projectDir, tsconfigPath });
  const tsconfig = path.resolve(projectDir, tsconfigPath ?? 'tsconfig.json');
  // Of the configuration Next.js reads the sources by alone: another resolves what it names else.
  if (absolute || !build.building || properties?.config !== tsconfig) return undefined;
  const relative = (file: string): string =>
    path.relative(projectDir, file).split(path.sep).join('/');
  return {
    buildId: properties.buildId,
    imports: {
      files: properties.files.map((file) => relative(file)),
      requests: properties.requests,
    },
    loader,
    projectDir,
    runtime: properties.runtime,
    tsconfigPath: tsconfig,
  };
}

/**
 * The rules `next dev` reads, of `rules` whose loader `withReactiveState` set as `loader` says: the
 * loader told of the directory Next.js runs in and of its configuration (`devProjectDir`), so that it
 * compiles the application before it answers an import of a component's source, as the adapter's
 * compile does, and tells Turbopack each file the compile read under the root Turbopack reads
 * (`devRoot`, `turbopack.root`, which Next.js fills in), whose change runs it again. A
 * production build's rules are none of it: its loader answers at once, as before.
 */
export function developmentRules(
  rules: TurbopackRules | undefined,
  loader: LoaderOptions,
  next: {
    readonly projectDir: string;
    readonly tsconfigPath: string | undefined;
    readonly root: string | undefined;
  },
): TurbopackRules {
  const told: LoaderOptions = {
    ...loader,
    devProjectDir: next.projectDir,
    ...(next.tsconfigPath !== undefined && { devTsconfigPath: next.tsconfigPath }),
    ...(next.root !== undefined && { devRoot: next.root }),
  };
  return { ...rules, [REACTIVE_SOURCES]: reactiveRule(told) };
}

/** The config `modifyConfig` is handed, as Next.js declares it. */
type BuildConfig = Parameters<NonNullable<NextAdapter['modifyConfig']>>[0];

/** Of the build `noAuthorityConfig` makes a config for, what it is told besides `NoAuthorityBuild`. */
export interface NoAuthorityConfigBuild extends Omit<NoAuthorityBuild, 'tsconfigPath'> {
  /** The loader's options of a rule the application gave itself, if any (`configuredLoader`). */
  readonly configured: LoaderOptions | undefined;
  /** Whether the phase is `next dev`'s, whose loader compiles again as a component's source changes. */
  readonly developing: boolean;
  /** The rules of the config's Turbopack. */
  readonly rules: TurbopackRules | undefined;
}

/**
 * `config`, of an application that runs no authority, `build` says: refused where it turns taint on
 * (`requireNoTaint`, before the compile), compiled (`noAuthorityBuild`), the loader's rule of
 * development told what the compile read, and this package added to those Next.js compiles; with
 * what a production build checks of what its roots read, if anything. The platform's adapter, which
 * the config is handed on to, may turn taint on after: the adapter checks what it returns.
 */
export async function noAuthorityConfig(
  config: BuildConfig,
  build: NoAuthorityConfigBuild,
): Promise<{ readonly config: BuildConfig; readonly properties?: PropertyBuild }> {
  // The config as it is handed here, whichever wrapper set it: a copy of a part's props carries no
  // taint.
  requireNoTaint(config.experimental, config.configFileName);
  // Nothing of the authority's: what the roots may hand their clients, of a production build.
  const { configured, developing, rules, ...told } = build;
  const tsconfigPath = (config.typescript as NextConfig['typescript'])?.tsconfigPath;
  const properties = await noAuthorityBuild({ ...told, tsconfigPath });
  // Of `next dev`, the loader compiles again as Turbopack reloads a component whose sources changed.
  if (configured !== undefined && developing) {
    const root = (config.turbopack as NextConfig['turbopack'])?.root;
    const next = { projectDir: build.projectDir, root, tsconfigPath };
    config.turbopack = { ...config.turbopack, rules: developmentRules(rules, configured, next) };
  }
  config.transpilePackages = withPackage(config.transpilePackages);
  return { config, ...(properties !== undefined && { properties }) };
}
