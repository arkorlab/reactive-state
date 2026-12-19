import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { NextConfig } from 'next';

import { isGeneratedFile } from '../compiler/app-route.ts';
import { type CacheLifeConfig, cacheLifeProfiles } from '../compiler/cache-life.ts';
import { prefetchOf } from '../compiler/emit-host.ts';
import { ReactiveCompileError } from '../compiler/errors.ts';
import { PAGE_EXTENSIONS } from '../compiler/page-extensions.ts';
import { SHARED_CHILD } from '../compiler/shared-child.ts';
import type { ProjectOptions } from './compile-on-build.ts';

/**
 * How an application connects reactive state to Next.js. A page imports a component's source —
 * `@/components/project.reactive` — as it would any component's; Turbopack hands the import the
 * root entry the compile wrote for it (`<out>/components/project.root.tsx`) in place of the source,
 * through a loader of this package. Turbopack alone: a build with webpack is not supported.
 *
 * An application writes none of it: the platform's commands build through the adapter
 * (`./adapter.ts`), which compiles the components and adds what is here to the config Next.js
 * read. One that wraps its `next.config.ts` in `withReactiveState`, as an application did before
 * the adapter, keeps the rule that sets, and the adapter adds no second one.
 *
 * Read by Next.js as it loads the config — natively, or compiled to CommonJS, where `import.meta.url`
 * is rewritten — and by the adapter; never bundled.
 */

export interface ReactiveStateOptions {
  /** Where the compile writes, from the application's root: `.reactive` unless said. */
  readonly out?: string;
  /** Where the application's components are, from its root: `src` unless said. */
  readonly src?: string;
  /** The application's root: the directory `next` runs in unless said. */
  readonly root?: string;
  /** The module and the export the application's database is: `@/db#db` unless said. */
  readonly database?: string;
  /**
   * The module and the export the application reads its own signed-in session by (`SessionSource`
   * of `./next`), where it signs its users in itself: `<specifier>#<export>`. Unless said, sessions
   * are the demo's.
   */
  readonly session?: string;
  /**
   * The module and the export that applies the change of the application's own session a server
   * operation asks for with `changeSession` (`SessionChange` of `./next`): `<specifier>#<export>`.
   * It runs on the application's server, after the operation succeeded and before its page renders
   * again. Unless said, a change is logged and left unapplied.
   */
  readonly sessionChange?: string;
  /**
   * The module and the export that prepares an operation on the application's server, before its
   * Server Action calls the authority (`OperationPreparation` of `./next`): `<specifier>#<export>`.
   * It requires the application's `session` source and authorized, read-only preparation. Its
   * JSON result of up to 4 KiB travels with the call for `prepared()` of `./server`.
   */
  readonly prepareOperation?: string;
  /**
   * The private cache each root the request alone renders is rendered inside, for a link's prefetch
   * to carry it: a `cacheLife` profile of the config, or `<stale>/<revalidate>/<expire>` in seconds.
   * Unless said, no root is cached.
   */
  readonly prefetch?: string;
  /**
   * Where the roots a prefetch carries are kept: `'private'`, by the browser alone, unless said; or
   * `'remote'`, by the deployment's cache too — keyed by the reader's session, for a reload, a new
   * tab or a prefetch to be answered from the cache — of an application that names its
   * `prefetch` and its own `session`. A miss waits for the cache lookup before the authority renders.
   * For access-controlled roots, expire the affected user's kept renders on every access change
   * (`expireKeptRootsOfUser` of `./next`). Use private caching where
   * the application cannot invalidate them at once. A root of a persistent state, or of a route,
   * stays private.
   */
  readonly prefetchCache?: 'private' | 'remote';
  /**
   * `false` turns sharing off: the compile shares nothing — no route's view, no child — and every
   * root and child renders for its own session. Unless said, it shares what it shows renders alike
   * for every visitor.
   */
  readonly share?: boolean;
  /**
   * `false` runs no authority: Next.js renders each component's server part itself, and hands its
   * client part to the Client Component the compile writes. The compile is then run by its CLI with
   * `--no-authority`, or by the adapter, which builds nothing of the authority's of it — `reactive
   * dev`, which runs the authority beside Next.js, refuses it — and none of the authority's options
   * is given: `database`, `session`, `sessionChange`, `prepareOperation`, `prefetch`,
   * `prefetchCache`. Unless said, the authority renders them.
   */
  readonly authority?: boolean;
}

/** What the loader is given, as Turbopack hands a loader its options: JSON. */
export interface LoaderOptions {
  readonly root: string;
  readonly src: string;
  readonly out: string;
  readonly database?: string;
  readonly session?: string;
  readonly sessionChange?: string;
  readonly prepareOperation?: string;
  readonly prefetch?: string;
  readonly prefetchCache?: string;
  /** `off` where the application turned sharing off (`share: false`). */
  readonly share?: 'off';
  /** `off` where the application runs no authority (`authority: false`). */
  readonly authority?: 'off';
  /**
   * Of `next dev` through the adapter, of an application that runs no authority: the directory
   * Next.js runs in, by its absolute path, whose configuration the compile reads the JSX by. The
   * loader then compiles the application before it answers an import of a component's source, as
   * the adapter does, and tells Turbopack each file the compile read (`loader.cjs`).
   */
  readonly devProjectDir?: string;
  /** With `devProjectDir`: the configuration Next.js reads the TypeScript by, from that directory. */
  readonly devTsconfigPath?: string;
  /**
   * With `devProjectDir`: the root Turbopack reads files under (`turbopack.root`), by its absolute
   * path, outside which it fails a loader that tells it of a file: the directory Next.js runs in
   * unless said.
   */
  readonly devRoot?: string;
  /**
   * With `devProjectDir`, of Rspack's rule (`./rspack`), which gives the group of a build too, as no
   * other step of Rspack's compiles the application: its App Router's `app` directory, from the
   * root, or `false` of a framework of none — found as Next.js finds it unless said.
   */
  readonly devApp?: string | false;
  /** With `devProjectDir`, of Rspack's rule: the bundler's directories the compile leaves out. */
  readonly devSkip?: string[];
  readonly [key: string]: string | false | string[];
}

/** The rules of a config's Turbopack, by the glob each matches. */
export type TurbopackRules = NonNullable<NonNullable<NextConfig['turbopack']>['rules']>;

/** What a config holds under one glob: a rule, or a list of rules or of loaders. */
type RuleCollection = TurbopackRules[string];

/** One rule: the loaders it runs, on the files its condition holds of. */
export type TurbopackRule = Exclude<RuleCollection, readonly unknown[]>;

/** The sources the loader stands in for. */
export const REACTIVE_SOURCES = '*.reactive.tsx';

/** This package: published as its TypeScript sources, which the application's build compiles. */
const PACKAGE = '@arkorlab/reactive-state';

/** The loader, by its path: Turbopack runs it in Node. */
export const LOADER = fileURLToPath(new URL('loader.cjs', import.meta.url));

/** The loader that lets a page block on its params (`instantRule`), by its path. */
export const INSTANT_LOADER = fileURLToPath(new URL('loader-instant.cjs', import.meta.url));

/** This package's adapter (`./adapter.ts`), by its path: the one that turns Cache Components on. */
const ADAPTER = fileURLToPath(new URL('adapter.ts', import.meta.url));

/** The options only the authority reads, which an application that runs none is refused. */
const AUTHORITY_OPTIONS = [
  'database',
  'session',
  'sessionChange',
  'prepareOperation',
  'prefetch',
  'prefetchCache',
] as const;

/**
 * Refuses the first of the authority's options `options` gives, of an application that runs no
 * authority (`authority: false`): Next.js, which renders its components, reads none of them.
 */
function refuseAuthorityOptions(options: ReactiveStateOptions): void {
  if (options.authority !== false) {
    return;
  }
  const given = AUTHORITY_OPTIONS.find((option) => options[option] !== undefined);
  if (given !== undefined) {
    throw new Error(
      `\`${given}\` is an option of the authority's, and an application that runs no authority (\`authority: false\`) has none to give it: Next.js renders the components, and reads none of it. Leave it out, or run the authority.`,
    );
  }
}

/**
 * Refuses `experimental`, the `experimental` of a config of an application that runs no authority
 * (`authority: false`), where it turns taint on (`experimental.taint`, which Next.js takes for React's
 * experimental build, whose `experimental_taintObjectReference` it refuses a tainted object by).
 * `who` says whose config it is.
 *
 * React refuses a tainted object to a Client Component by its identity, and a root of such an
 * application hands its Client Components the props and the states of its client part as copies, as
 * JSON carries them (`./no-authority`): a copy is another object, of no taint. What was tainted
 * would reach the browser, where the application relies on it not to. Handing the objects as they
 * are would hand Flight what it refuses (a record of no prototype), or what the copy leaves out or
 * writes otherwise (an `undefined` entry, `-0`), and no copy can tell which objects React holds
 * tainted — so the config is refused, where the application could not know the promise is broken.
 */
export function requireNoTaint(
  experimental: { readonly taint?: unknown } | undefined,
  who: string,
): void {
  if (experimental?.taint !== true) {
    return;
  }
  throw new Error(
    `${who} sets \`experimental.taint\`, and an application that runs no authority (\`authority: false\`) hands its Client Components the props and the states of each component as copies, as JSON carries them: React refuses a tainted object (\`experimental_taintObjectReference\`) by its identity, which a copy has none of, so what was tainted would reach the browser. Leave \`experimental.taint\` off of this application, and keep what must not reach the browser out of what the server part of a component hands its client.`,
  );
}

/**
 * The loader's options for `options`, the application's root resolved; refused where it runs no
 * authority and gives an option of the authority's (`refuseAuthorityOptions`).
 */
export function loaderOptions(options: ReactiveStateOptions = {}): LoaderOptions {
  refuseAuthorityOptions(options);
  const { database, prefetch, prefetchCache, prepareOperation, session, sessionChange } = options;
  return {
    out: options.out ?? '.reactive',
    root: path.resolve(options.root ?? process.cwd()),
    src: options.src ?? 'src',
    ...(database !== undefined && { database }),
    ...(session !== undefined && { session }),
    ...(sessionChange !== undefined && { sessionChange }),
    ...(prepareOperation !== undefined && { prepareOperation }),
    ...(prefetch !== undefined && { prefetch }),
    ...(prefetchCache !== undefined && { prefetchCache }),
    ...(options.share === false && { share: 'off' as const }),
    ...(options.authority === false && { authority: 'off' as const }),
  };
}

/** The rule that hands an import of a `.reactive.tsx` source its root entry, as `loader` says. */
export function reactiveRule(loader: LoaderOptions): TurbopackRule {
  return {
    as: '*.tsx',
    // An application's own sources alone: a dependency's are no compile's of the application.
    condition: { not: 'foreign' },
    loaders: [{ loader: LOADER, options: loader }],
  };
}

/** Whether `loader` is this package's loader, by whichever path to it. */
function isOurLoader(loader: string): boolean {
  if (loader === LOADER) {
    return true;
  }
  try {
    return realpathSync(loader) === realpathSync(LOADER);
  } catch {
    return false;
  }
}

/** Whether `value` is a list of text alone. */
function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((each) => typeof each === 'string');
}

function isLoaderOptions(value: unknown): value is LoaderOptions {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { authority, database, out, root, share, src } = value as Partial<Record<string, unknown>>;
  const { prefetch, prefetchCache, prepareOperation, session, sessionChange } = value as Partial<
    Record<string, unknown>
  >;
  const { devApp, devProjectDir, devRoot, devSkip, devTsconfigPath } = value as Partial<
    Record<string, unknown>
  >;
  const named = [database, prefetch, prefetchCache, prepareOperation, session, sessionChange];
  return (
    typeof out === 'string' &&
    typeof root === 'string' &&
    typeof src === 'string' &&
    [...named, devProjectDir, devTsconfigPath, devRoot].every(
      (each) => each === undefined || typeof each === 'string',
    ) &&
    (devApp === undefined || devApp === false || typeof devApp === 'string') &&
    (devSkip === undefined || isStrings(devSkip)) &&
    (share === undefined || share === 'off') &&
    (authority === undefined || authority === 'off')
  );
}

/** The loaders a config lists under one glob: those of each rule, and those listed bare. */
function loadersIn(collection: RuleCollection): readonly unknown[] {
  const items: readonly unknown[] = Array.isArray(collection) ? collection : [collection];
  return items.flatMap((item): readonly unknown[] => {
    if (typeof item === 'object' && item !== null && 'loaders' in item) {
      return Array.isArray(item.loaders) ? item.loaders : [];
    }
    return [item];
  });
}

/**
 * The options of this package's loader in `collection` — what a config holds under
 * `REACTIVE_SOURCES` — where `withReactiveState` set it; none where no loader there is this
 * package's.
 */
export function loaderOptionsOf(collection: RuleCollection): LoaderOptions | undefined {
  for (const loader of loadersIn(collection)) {
    if (typeof loader === 'object' && loader !== null && 'loader' in loader) {
      const { loader: file, options } = loader as {
        readonly loader: unknown;
        readonly options?: unknown;
      };
      if (typeof file === 'string' && isOurLoader(file) && isLoaderOptions(options)) {
        return options;
      }
    }
  }
  return undefined;
}

/** What the compile is given of `loader`, the options of this package's rule. */
export function projectOfLoader(loader: LoaderOptions): ProjectOptions {
  const { authority, database, out, root, share, src } = loader;
  const { prefetch, prefetchCache, prepareOperation, session, sessionChange } = loader;
  return {
    ...(authority === 'off' && { authority: false }),
    out,
    projectDir: root,
    src,
    ...(database !== undefined && { database }),
    ...(session !== undefined && { session }),
    ...(sessionChange !== undefined && { sessionChange }),
    ...(prepareOperation !== undefined && { prepareOperation }),
    ...(prefetch !== undefined && { prefetch }),
    ...(prefetchCache !== undefined && { prefetchCache }),
    ...(share === 'off' && { share: false }),
  };
}

/** `packages` with this package among them, once. */
export function withPackage(packages: readonly string[] | undefined): string[] {
  return [...new Set([...(packages ?? []), PACKAGE])];
}

/**
 * Refuses the `pageExtensions` of `configFile` where they are other than Next.js's own, in any
 * order — `tsx`, `ts`, `jsx` and `js`, the extensions the compile reads an app directory's pages,
 * layouts and the rest by: a page of another (`page.page.tsx`, `page.mdx`) would be a route the
 * compile never registers, its reactive root rendered with none of the guards of the route
 * middleware around it, and its route never delivered through that middleware. A config that says
 * none has Next.js's own.
 */
export function requirePageExtensions(
  given: readonly string[] | undefined,
  configFile: string,
): void {
  if (
    given === undefined ||
    (given.length === PAGE_EXTENSIONS.length &&
      PAGE_EXTENSIONS.every((extension) => given.includes(extension)))
  ) {
    return;
  }
  throw new Error(
    `${configFile} sets \`pageExtensions\` to ${JSON.stringify(given)}, and @arkorlab/reactive-state reads an app directory's pages and layouts by Next.js's own, ${JSON.stringify(PAGE_EXTENSIONS)}: a page of another would be a route it never registers, whose reactive root renders without the guards of the route middleware around it. Remove the option, and name the pages by those.`,
  );
}

/**
 * Whether a build of `nextConfig` goes through this package's adapter — the one the config names
 * (`adapterPath`), or else a platform's command does (`NEXT_ADAPTER_PATH`), as Next.js reads them —
 * which has the last word on Cache Components: it turns them on where the config leaves them unset,
 * and refuses them turned off. By whichever path to it, resolved from the application's `root` as
 * a module is: any other adapter turns nothing on — a platform's own among them, which this
 * package's wraps where a platform's command builds through it (`REACTIVE_STATE_PLATFORM_ADAPTER`)
 * — and neither does one there is not, so the config is held to what it says itself.
 */
function throughOwnAdapter(nextConfig: NextConfig, root: string): boolean {
  const named = nextConfig.adapterPath ?? process.env['NEXT_ADAPTER_PATH'] ?? '';
  if (named === '') {
    return false;
  }
  try {
    const resolved = createRequire(path.join(root, 'package.json')).resolve(named);
    return realpathSync(resolved) === realpathSync(ADAPTER);
  } catch {
    return false;
  }
}

/**
 * Whether Cache Components is on in `nextConfig` as Next.js reads it: `experimental.cacheComponents`
 * it still takes though it is deprecated, which it moves to the top level over the option there
 * where it is present (`warnOptionHasBeenMovedOutOfExperimental`), whatever it says.
 */
function cacheComponentsOf(nextConfig: NextConfig): unknown {
  // Read as it is, for what it makes of the build: its deprecation is the application's.
  const experimental = nextConfig.experimental as Readonly<Record<string, unknown>> | undefined;
  return experimental !== undefined && 'cacheComponents' in experimental
    ? experimental['cacheComponents']
    : nextConfig.cacheComponents;
}

/**
 * Whether Next.js builds `'use cache'` of `nextConfig`: Cache Components on (`cacheComponentsOf`),
 * or `experimental.useCache`, the directive alone, which it still takes though it is deprecated.
 */
function buildsUseCache(nextConfig: NextConfig): boolean {
  const experimental = nextConfig.experimental as Readonly<Record<string, unknown>> | undefined;
  return cacheComponentsOf(nextConfig) === true || experimental?.['useCache'] === true;
}

/**
 * Refuses `nextConfig` where it leaves Cache Components off — unset, or `false` — and Next.js would
 * build the compile's cached component of the shared children (`'use cache'`), which every root's
 * entry imports, without it: where the compile has written that component into `loader.out` — a
 * file that opens as the compile's do (`isGeneratedFile`), not a module of the application's own
 * of that name — and no build goes through this package's adapter (`throughOwnAdapter`). Where
 * sharing is off (`share: false`) the compile writes none, and removes the one a build before it
 * wrote, once this config is loaded: what stands there is no one to build. Nothing here turns it
 * on: that changes how every page of the application renders, which is the application's to say.
 */
function requireCacheComponents(nextConfig: NextConfig, loader: LoaderOptions): void {
  const cached = path.resolve(loader.root, loader.out, `${SHARED_CHILD}.tsx`);
  if (
    loader.share === 'off' ||
    buildsUseCache(nextConfig) ||
    !isGeneratedFile(cached) ||
    throughOwnAdapter(nextConfig, loader.root)
  ) {
    return;
  }
  const said =
    cacheComponentsOf(nextConfig) === false
      ? 'sets `cacheComponents: false`'
      : 'leaves `cacheComponents` unset';
  throw new Error(
    `The config withReactiveState is given ${said}, and @arkorlab/reactive-state renders a shared child through a cached component (\`'use cache'\`, ${cached}) that every root's entry imports, which Next.js builds with Cache Components on alone. Say \`cacheComponents: true\` in it, or build through @arkorlab/reactive-state's adapter, which turns it on where the config leaves it unset.`,
  );
}

/**
 * `nextConfig`, with the Turbopack rule that hands an import of a `.reactive.tsx` source its root
 * entry, and with this package among those it compiles. Every rule `nextConfig` has is kept; one of
 * its own for the same sources is refused, as the two could not both apply, and so are page
 * extensions other than Next.js's own (`requirePageExtensions`), Cache Components left off
 * where the compile's output needs it on (`requireCacheComponents`), and, of an application that
 * runs no authority, taint turned on (`requireNoTaint`).
 */
export function withReactiveState(
  nextConfig: NextConfig = {},
  options: ReactiveStateOptions = {},
): NextConfig {
  requirePageExtensions(nextConfig.pageExtensions, 'The config withReactiveState is given');
  const rules = nextConfig.turbopack?.rules ?? {};
  if (Object.hasOwn(rules, REACTIVE_SOURCES)) {
    throw new Error(
      `turbopack.rules already has a rule for ${REACTIVE_SOURCES}, which withReactiveState sets: remove it.`,
    );
  }
  const loader = loaderOptions(options);
  if (loader.authority === 'off') {
    requireNoTaint(nextConfig.experimental, 'The config withReactiveState is given');
  }
  requireCacheComponents(nextConfig, loader);
  requirePrefetchLife(loader.prefetch, nextConfig, 'withReactiveState');
  return {
    ...nextConfig,
    transpilePackages: withPackage(nextConfig.transpilePackages),
    turbopack: {
      ...nextConfig.turbopack,
      rules: { ...rules, [REACTIVE_SOURCES]: reactiveRule(loader) },
    },
  };
}

/**
 * Refuses a `prefetch` that names no lifetime a link's prefetch carries a render by, of the
 * config's `cacheLife` profiles as Next.js reads them (`cacheLifeProfiles`, `prefetchOf`), as `who`
 * reads the config: as the application wrote it (`withReactiveState`), or as Next.js filled it in
 * (the adapter), alike. A render of each root would else fail, or never be carried.
 */
export function requirePrefetchLife(
  prefetch: string | undefined,
  config: CacheLifeConfig,
  who: string,
): void {
  if (prefetch === undefined) {
    return;
  }
  try {
    prefetchOf(prefetch, cacheLifeProfiles(config));
  } catch (error) {
    if (error instanceof ReactiveCompileError) {
      throw new TypeError(`${who}: ${error.reason}`, { cause: error });
    }
    throw error;
  }
}

/** What a regular expression reads as syntax of its own, each to be escaped. */
const REGEXP_SYNTAX = /[$()*+.?[\\\]^{|}]/gu;

/**
 * The rule that lets each of `pages` — files from the application's root, `/`-separated — block on
 * its params as Cache Components prerenders it: a page that awaits its params outside any
 * `<Suspense>` to render a root of them, which the build refuses unless the page says it may
 * (`export const instant = false`). Its loader says so for a page that says nothing of it, and
 * leaves alone one that exports `instant` itself. Held to those very files by their path, under
 * whatever glob their file name has.
 */
export function instantRule(pages: readonly string[]): TurbopackRule {
  const alternatives = pages.map((page) => page.replaceAll(REGEXP_SYNTAX, String.raw`\$&`));
  return {
    condition: {
      all: [
        { not: 'foreign' },
        // Turbopack matches a path from the project, anywhere in it: anchored at its end and at a
        // directory's start, this is each page and nothing beside it. Each path is escaped whole.
        // eslint-disable-next-line security/detect-non-literal-regexp -- see above
        { path: new RegExp(`(?:^|/)(?:${alternatives.join('|')})$`, 'u') },
      ],
    },
    loaders: [INSTANT_LOADER],
  };
}

/** A loader a rule runs: by its path or its package, with its options or without. */
type LoaderItem = NonNullable<TurbopackRule['loaders']>[number];

/** Whether a listed `item` is a loader rather than a rule of its own. */
function isLoaderItem(item: LoaderItem | TurbopackRule): item is LoaderItem {
  return typeof item === 'string' || !('loaders' in item || 'type' in item || 'condition' in item);
}

/**
 * `rules` with `rule` under `glob`, after whatever the application has there: Turbopack runs every
 * rule that matches a file, in order.
 */
export function withRule(
  rules: TurbopackRules | undefined,
  glob: string,
  rule: TurbopackRule,
): TurbopackRules {
  const own = rules?.[glob];
  if (own === undefined) {
    return { ...rules, [glob]: rule };
  }
  if (!Array.isArray(own)) {
    return { ...rules, [glob]: [own, rule] };
  }
  // A list of loaders alone is one rule that runs them; a list with rules in it, each as it is.
  const loaders = own.filter(isLoaderItem);
  return {
    ...rules,
    [glob]: loaders.length === own.length ? [{ loaders }, rule] : [...own, rule],
  };
}
