import path from 'node:path';

import { NO_AUTHORITY_CLIENT, NO_AUTHORITY_SERVER } from '../compiler/no-authority-runtime.ts';
import { DEFAULT_OUT, DEFAULT_SRC } from '../next/compile-on-build.ts';
import { LOADER, type LoaderOptions } from '../next/config.ts';
import { outputsToSkip } from '../no-authority/output-dirs.ts';
import { type RspackSelection, selectionOf, selectionPlugin, type Side } from './property-build.ts';

/**
 * Rspack's integration of a build that runs no authority (`./rspack`): of rshono's `rspack` hook, or
 * of a configuration of Rspack's own, a rule that hands the package's loader each `*.reactive.tsx`
 * (`loader.cjs`), which answers an import of a component's source with its root's, as Next.js's
 * loader does. No other step of Rspack's compiles the application, so the rule tells the loader to
 * compile it before it answers, of a build as of `rspack dev` (`devProjectDir`): the first import
 * compiles — skipped where nothing the compile reads changed — and the others share it, by
 * one process at a time, in each of a framework's compilers; and in a watch, the loader tells Rspack
 * each file the compile read (`addDependency`), whose change runs it again, a refusal's too — each
 * place a relative import it found no module of would be written among them. A refusal is the
 * loader's error, the message of the compile's. Of no App Router unless named (`devApp`): a
 * framework of Rspack's has none, and a directory of its own named `app` would be read as the
 * router's. The bundler's own output is left out of what the compile reads (`devSkip`), by the
 * directory each compiler writes under, so the compilers of one framework, each told of its own
 * output, compile alike. Of rshono's production build — its hook says which compiler a
 * configuration is of (`isServer`) and that it builds (`isDev: false`) — the rule also selects each
 * root's clients' props where it checked the build (`property-build.ts`): it gives each compiler the selection's plugin, and keeps the runtime in the server's
 * bundle (`externals`), which is given the build's id. Of `rshono dev`, and of a configuration of
 * Rspack's own, of no such hook, it defines nothing: each root hands its clients its props whole.
 */

export interface ReactiveStateRspackOptions {
  /** The application's root: the configuration's `context`, or the directory Rspack runs in. */
  readonly projectDir?: string | undefined;
  /** Where its components are, from the root: `src` unless said. */
  readonly src?: string | undefined;
  /** Where the compile writes, from the root: `.reactive` unless said. */
  readonly out?: string | undefined;
  /** Its App Router's `app` directory, from the root: none unless said. */
  readonly app?: string | false | undefined;
  /** Its TypeScript configuration, from the root: `tsconfig.json`, or `jsconfig.json`, unless said. */
  readonly tsconfigPath?: string | undefined;
  /**
   * The directories, from the root, the framework's other compilers or commands write into, which
   * the compile leaves out beside the configuration's own output: each compiler told of all of them
   * compiles as the others do — rshono's `dev` and `build` at once, `['.rshono', 'dist']`.
   */
  readonly skip?: readonly string[] | undefined;
}

/** What the integration reads and writes of a configuration of Rspack's. */
interface RspackConfigShape {
  context?: string | undefined;
  output?: { readonly path?: string | undefined } | undefined;
  module?: { rules?: unknown[] | undefined } | undefined;
  plugins?: unknown[] | undefined;
  externals?: unknown;
}

/** What rshono's `rspack` hook says of the configuration it is given. */
export interface RshonoBuild {
  /** Whether the configuration is of the server's compiler, or of the browser's. */
  readonly isServer?: boolean | undefined;
  /** Whether it is of `rshono dev`, or of `rshono build`. */
  readonly isDev?: boolean | undefined;
}

/** Each request of the runtime the server's bundle holds, as the rule's `externals` keeps it in. */
const RUNTIME_REQUESTS: ReadonlySet<string> = new Set([NO_AUTHORITY_CLIENT, NO_AUTHORITY_SERVER]);

/**
 * The rule of `externals` that keeps the runtime in the server's bundle, ahead of the configuration's
 * own: `false` stops Rspack's checking of the others, of the runtime's requests alone.
 */
function keptRuntime(data: { readonly request?: string | undefined }): false | undefined {
  return data.request !== undefined && RUNTIME_REQUESTS.has(data.request) ? false : undefined;
}

/** The rules of `externals`, a configuration's, as a list: none of none. */
function externalsOf(externals: unknown): readonly unknown[] {
  if (externals === undefined) return [];
  return Array.isArray(externals) ? externals : [externals];
}

/** A configuration once the rule is added: one of a module's rules, whatever else it holds. */
type WithRule<Config> = Config & { module: { rules: unknown[] } };

/** The options the rule gives the loader, of the application `options` and `config` name. */
function loaderOf(options: ReactiveStateRspackOptions, config: RspackConfigShape): LoaderOptions {
  const root = path.resolve(options.projectDir ?? config.context ?? process.cwd());
  const src = options.src ?? DEFAULT_SRC;
  const out = options.out ?? DEFAULT_OUT;
  const app = options.app ?? false;
  const reads = [path.resolve(root, src), ...(app === false ? [] : [path.resolve(root, app)])];
  // Rspack's own output where the configuration names none: `dist` in the directory it runs in.
  const output = config.output?.path ?? path.join(process.cwd(), 'dist');
  const skipped = new Set(outputsToSkip(root, [output], reads));
  if (options.skip !== undefined) {
    for (const directory of options.skip) skipped.add(directory);
  }
  return {
    authority: 'off',
    devApp: app,
    devProjectDir: root,
    // Rspack watches a file wherever it is: each the compile read, the configuration it extends too.
    devRoot: path.parse(root).root,
    devSkip: [...skipped].toSorted((left, right) => left.localeCompare(right)),
    ...(options.tsconfigPath !== undefined && { devTsconfigPath: options.tsconfigPath }),
    out,
    root,
    src,
  };
}

/**
 * What adds the rule to a configuration of Rspack's, after its own rules, as `options` says: the
 * function rshono's `rspack` hook takes, which answers the configuration it is given.
 */
export function reactiveState(
  options: ReactiveStateRspackOptions = {},
): <Config extends RspackConfigShape>(config: Config, build?: RshonoBuild) => WithRule<Config> {
  // The selection of the build whose configurations the hook hands one after the other: rshono's
  // browser's, then its server's.
  let selection: RspackSelection | undefined;
  return <Config extends RspackConfigShape>(
    config: Config,
    build?: RshonoBuild,
  ): WithRule<Config> => {
    const loader = loaderOf(options, config);
    const rule = {
      // Ahead of the configuration's own loaders: what they read is the root's re-export.
      enforce: 'pre',
      // An application's own sources alone, as Next.js's rule takes them (`not: 'foreign'`).
      exclude: /[\\/]node_modules[\\/]/u,
      test: /\.reactive\.tsx$/u,
      use: [{ loader: LOADER, options: loader }],
    };
    const rules = [...(config.module?.rules ?? []), rule];
    config.module = { ...config.module, rules };
    if (build?.isDev !== false || typeof build.isServer !== 'boolean') {
      return config as WithRule<Config>;
    }
    const side: Side = build.isServer ? 'server' : 'client';
    if (side === 'client' && selection?.configured.has('client') === true) {
      if (selection.configured.has('server')) selection = selectionOf();
      // Another browser's compiler of the same build, whose run the selection would not watch.
      else
        selection.fixed.push(
          "two browser's compilers were given the rule, of which it watches one",
        );
    } else if (side === 'client') selection = selectionOf();
    else if (selection === undefined || selection.configured.has('server')) {
      // A server's compiler of no browser's: the browser's bundle goes unwatched.
      selection = selectionOf(["the server's compiler was given the rule of no browser's"]);
    }
    selection.configured.add(side);
    config.plugins = [...(config.plugins ?? []), selectionPlugin(selection, side, loader)];
    if (side === 'server') config.externals = [keptRuntime, ...externalsOf(config.externals)];
    return config as WithRule<Config>;
  };
}
