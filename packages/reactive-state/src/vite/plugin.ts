import { createRequire } from 'node:module';
import path from 'node:path';

import type { Plugin, ResolvedConfig, ViteDevServer } from 'vite';

import type {
  NoAuthorityProjectCompile,
  NoAuthorityProjectOptions,
} from '../no-authority/compile-project.ts';
import { outputsToSkip } from '../no-authority/output-dirs.ts';
import { compileNoAuthorityProject, DEFAULT_OUT, DEFAULT_SRC } from './compile.ts';
import { type Selection, selectionOf } from './property-build.ts';
import { standInOf } from './stand-ins.ts';
import {
  callsForCompile,
  configurationsOf,
  outsideOf,
  placesToWatch,
  sourcesOutside,
  watchedOf,
} from './watched.ts';

/**
 * Vite's plugin of a build that runs no authority (`./vite`): of vinext's application, Waku's, or
 * another framework of React Server Components on Vite, it compiles the application as Next.js's
 * adapter does (`compileNoAuthorityProject`) and answers an import of a component's source with its
 * root's, as Next.js's loader does (`loader.cjs`), in each of Vite's environments. The compile is
 * Node's own, whatever loaded the plugin (`compile.ts`): Waku reads its configuration in Vite's
 * module runner, closed once it is read.
 *
 * - A build compiles as each environment starts (`buildStart`) — the first compiles, where what the
 *   compile reads changed since it last wrote, and the others are the digest's alone — and is
 *   refused whole where the compile refuses anything, its message the compile's.
 * - `vite dev` compiles as the server starts, and again on each change Vite's watcher reports of a
 *   file the last compile read, of a place a refusal's repair may write, or of a file added to the
 *   sources or taken from them — outside Vite's root too, which its watcher is told of. What the
 *   compile writes, Vite reloads as it reloads any module.
 *   A refusal is the error of each import of a component's source — the page's — and is shown on
 *   the overlay; the change that repairs it reloads the page.
 * - Its App Router's `app` is found as Next.js finds it, in Vite's root, unless named, or `false`:
 *   the option of a framework of no App Router, whose directory of its own named `app` would be read
 *   as the router's. Vite's own output is left out of what the compile reads, by the directory each
 *   environment writes under — but the output's own where that directory holds the sources or a
 *   place of the App Router's `app`, named or found.
 * - Of a production build, it gives the server's bundle the build of the roots where it watched the
 *   build load what the compile read as it read it, so each root hands its clients what they read
 *   (`property-build.ts`): no reading of Vite's plugins can tell
 *   that none changes what the compile read. Of `vite dev`, and where anything refused it, each
 *   root hands its props whole.
 *
 * It goes ahead of the framework's plugins (`enforce: 'pre'`, listed before them): an import of a
 * component's source is the root's before any of theirs reads it.
 */

export interface ReactiveStateViteOptions {
  /** Where the components are, from Vite's root: `src` unless said. */
  readonly src?: string | undefined;
  /** Where the compile writes, from Vite's root: `.reactive` unless said. */
  readonly out?: string | undefined;
  /**
   * Its App Router's `app` directory, from Vite's root, or `false` of a framework of none: found as
   * Next.js finds it unless said.
   */
  readonly app?: string | false | undefined;
  /** Its TypeScript configuration, from Vite's root: `tsconfig.json`, or `jsconfig.json`, unless said. */
  readonly tsconfigPath?: string | undefined;
}

/** The context the package's loader reads, as a bundler's loader runner calls it. */
interface LoaderContext {
  readonly resourcePath: string;
  readonly getOptions: () => Readonly<Record<string, string>>;
}

/** The package's loader: of no development option, it answers the root's re-export at once. */
const loader = createRequire(import.meta.url)('../next/loader.cjs') as (
  this: LoaderContext,
) => string;

/** What a compile came to: what it wrote, or what refused it. */
type Outcome =
  | { readonly compile: NoAuthorityProjectCompile; readonly refusal?: undefined }
  | { readonly refusal: Error; readonly compile?: undefined };

/** The application the plugin compiles, of Vite's resolved configuration. */
interface Project {
  readonly options: NoAuthorityProjectOptions;
  /** The configuration the compile reads the JSX by, watched whatever a compile came to. */
  readonly configurations: readonly string[];
  readonly loader: Readonly<Record<string, string>>;
  readonly srcDir: string;
  readonly outDir: string;
}

/**
 * Each place, in Vite's root `root`, of the App Router's `app` directory the compile may read, of
 * the option `app`: the one it names; of none named, each place the compile finds one as Next.js
 * does (`app`, `src/app`) — so that an output of Vite's in one never takes it from what the compile
 * reads, the route middleware it refuses there too — and none of `false`.
 */
function appsOf(root: string, app: string | false | undefined): readonly string[] {
  if (app === false) return [];
  if (app !== undefined) return [path.resolve(root, app)];
  return [path.join(root, 'app'), path.join(root, 'src', 'app')];
}

/** The application `options` names in Vite's root, of the configuration `config`. */
function projectOf(options: ReactiveStateViteOptions, config: ResolvedConfig): Project {
  const { root } = config;
  const src = options.src ?? DEFAULT_SRC;
  const out = options.out ?? DEFAULT_OUT;
  const srcDir = path.resolve(root, src);
  const outputs = Object.values(config.environments).map((each) => each.build.outDir);
  const reads = [srcDir, ...appsOf(root, options.app)];
  const skip = [...outputsToSkip(root, [config.build.outDir, ...outputs], reads)];
  return {
    configurations: configurationsOf(root, options.tsconfigPath),
    loader: { authority: 'off', out, root, src },
    options: {
      projectDir: root,
      skip,
      ...(options.src !== undefined && { src }),
      ...(options.out !== undefined && { out }),
      ...(options.app !== undefined && { app: options.app }),
      ...(options.tsconfigPath !== undefined && { tsconfigPath: options.tsconfigPath }),
    },
    outDir: path.resolve(root, out),
    srcDir,
  };
}

/** What compiling `project` comes to, never rejected. */
async function outcomeOf(project: Project): Promise<Outcome> {
  try {
    return { compile: await compileNoAuthorityProject(project.options) };
  } catch (error) {
    return { refusal: error instanceof Error ? error : new Error(String(error)) };
  }
}

/** The message and the stack Vite's overlay shows of `refusal`. */
function shownOf(refusal: Error): { readonly message: string; readonly stack: string } {
  return { message: refusal.message, stack: refusal.stack ?? '' };
}

/** The plugin, of the application `options` names. */
export function reactiveState(options: ReactiveStateViteOptions = {}): Plugin {
  let project: Project | undefined;
  let latest: Promise<Outcome> | undefined;
  let watched: ReadonlySet<string> = new Set();
  let server: ViteDevServer | undefined;
  let selection: Selection | undefined;
  /** Whether an environment's build started since the selection was made. */
  let building = false;
  /** The directory Rolldown names each environment's output from, by the environment's name. */
  const cwds = new Map<string, string>();
  let logger: ResolvedConfig['logger'] | undefined;
  let refused = false;
  let running = 0;

  /** The compile of now, which an import of a component's source waits for. */
  const compiled = async (): Promise<Outcome> => {
    if (project === undefined)
      throw new Error('The plugin compiles once Vite resolved its config.');
    const started = outcomeOf(project);
    latest = started;
    running += 1;
    const outcome = await started;
    running -= 1;
    // A dev server's compile is none of a build's: a build's selection is told of its own alone.
    if (server === undefined && outcome.compile !== undefined) {
      selection?.compiled(outcome.compile.properties);
    }
    const read = watchedOf(outcome.compile ?? { refusal: outcome.refusal }, watched);
    const next = new Set(project.configurations);
    for (const file of read) next.add(file);
    watched = next;
    // What Vite's watcher, which watches its root, is not told of yet: of this compile too, as one
    // after the first may read a module there, or be refused of one its repair writes there; and
    // the sources, where the root does not hold them, a file added to which is a change too.
    const root = server?.config.root;
    const outside =
      root === undefined
        ? []
        : placesToWatch(root, [
            ...sourcesOutside(root, project.srcDir),
            ...outsideOf(root, watched),
          ]);
    if (outside.length > 0) server?.watcher.add([...outside]);
    return outcome;
  };

  /**
   * Tells the server of `outcome`: of a refusal, each import of a component's source made anew, which
   * throws it, and the refusal on the overlay; of the compile that repairs one, the page reloaded.
   */
  const told = (outcome: Outcome): void => {
    if (server === undefined) return;
    const repaired = refused && outcome.refusal === undefined;
    refused = outcome.refusal !== undefined;
    if (!refused && !repaired) return;
    for (const [name, environment] of Object.entries(server.environments)) {
      for (const module of environment.moduleGraph.idToModuleMap.values()) {
        if (standInOf(module.id) !== undefined) environment.moduleGraph.invalidateModule(module);
      }
      if (repaired || name !== 'client') environment.hot.send({ type: 'full-reload' });
    }
    if (outcome.refusal !== undefined) {
      server.environments.client.hot.send({ err: shownOf(outcome.refusal), type: 'error' });
    }
  };

  /** Whether the build was finished as its last environment wrote, before any `buildApp` after. */
  let done = false;
  /** `done`, as a build's hooks may have made it since it was last read. */
  const finishedEarly = (): boolean => done;
  /** Says once, of a build whose roots could read less than whole props, why each reads them whole. */
  const finished = (refusal: string | undefined): void => {
    done = true;
    if (refusal !== undefined) {
      logger?.info(`[reactive-state] each root hands its clients its props whole: ${refusal}.`);
    }
  };

  return {
    // Of a build not finished as its last environment wrote: once every environment is built, as
    // plugin-rsc builds its server's before its client's.
    buildApp: {
      async handler(builder) {
        if (selection === undefined || done) return;
        const environments = Object.values(builder.environments);
        // Vite builds each after the hooks where none was built by them: built first, so checked.
        if (environments.every((environment) => !environment.isBuilt)) {
          for (const environment of environments) await builder.build(environment);
          // Finished as the last wrote (`closeBundle`), once: a second finish finds no stand-in.
          if (finishedEarly()) return;
        }
        // Of an environment a later hook builds, what it runs would go unwatched: none is checked.
        if (environments.some((environment) => !environment.isBuilt)) {
          finished('an environment was not built before the build was checked');
          return;
        }
        finished(selection.finish());
      },
      order: 'post',
    },
    async buildEnd(error) {
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- Vite calls a hook with its context as `this`.
      if (error === undefined && this.environment.mode === 'build') await selection?.built(this);
    },
    async buildStart(input) {
      building = true;
      // Each build of an environment is watched anew, of what Rolldown runs; an environment built
      // once the build was checked takes the build's id back — of a build's environment alone: a
      // dev server's, of the same plugin, builds nothing of the bundle.
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- Vite calls a hook with its context as `this`.
      if (this.environment.mode === 'build') selection?.started(this, input.plugins);
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- Vite calls a hook with its context as `this`.
      cwds.set(this.environment.name, input.cwd);
      if (project === undefined || server !== undefined) return;
      const { refusal } = await compiled();
      // A build that watches (`vite build --watch`) builds again on a change of each, a refusal's
      // repair among them; another build watches nothing.
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- Vite calls a hook with its context as `this`.
      for (const file of watched) this.addWatchFile(file);
      if (refusal !== undefined) throw refusal;
    },
    // Once every environment's last build wrote its bundle (`writeBundle`), as plugin-rsc's last
    // does: before a framework's own steps in `buildApp` render of the server's bundle, as Waku
    // renders its static pages, and after any build beside it; of none that failed. An environment
    // built after takes the id back (`started`).
    closeBundle() {
      if (selection !== undefined && !done && selection.complete()) finished(selection.finish());
    },
    configResolved(config) {
      // A preview's configuration — served, of no watch, as Vite resolves only a preview's — builds
      // and transforms nothing: the build that starts one, as Waku's renders its static pages
      // through one, keeps its selection, and takes the id back of an environment built after it.
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- Vite calls a hook with its context as `this`.
      if (config.command === 'serve' && !this.meta.watchMode) return;
      project = projectOf(options, config);
      logger = config.logger;
      // A dev server's builds nothing of the build's: one a build starts keeps the build's
      // selection, which takes the id back of an environment built after it.
      if (selection !== undefined && config.command === 'serve') return;
      // Of a builder that shares no plugins, each environment's configuration is resolved anew,
      // its other plugins made anew, and this one shared (`sharedDuringBuild`): each is watched,
      // before any is built. A configuration resolved once a build started is another build's,
      // which starts a selection of its own, and leaves the files of the last as they are.
      if (selection === undefined || building) {
        selection?.close();
        selection = selectionOf(config);
        building = false;
        done = false;
      } else selection.watched(config);
    },
    async configureServer(devServer) {
      server = devServer;
      const outcome = await compiled();
      refused = outcome.refusal !== undefined;
    },
    enforce: 'pre',
    // While a refusal stands, the browser updates nothing of the change that made it, which would
    // take its overlay away: the change that repairs it reloads the page.
    hotUpdate() {
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- Vite calls a hook with its context as `this`.
      return refused && this.environment.name === 'client' ? [] : undefined;
    },
    async load(id) {
      const file = standInOf(id);
      if (project === undefined || file === undefined) return null;
      const { refusal } = await (latest ?? compiled());
      if (refusal !== undefined) throw refusal;
      const given = project.loader;
      return loader.call({ getOptions: () => given, resourcePath: file });
    },
    name: 'reactive-state',
    // One plugin of the whole build, of each environment's configuration, which finishes the build.
    sharedDuringBuild: true,
    // After every other plugin's: the runtime's reading of the build, and what each environment loads.
    transform: {
      // Of a file of code alone, as the compile reads and the runtime is: no virtual module's, no
      // query's, no stylesheet's, which Rolldown hands no hook of JavaScript.
      filter: { id: { exclude: [/^\0/u, /\?/u], include: /\.[cm]?[jt]sx?$/u } },
      handler(code, id) {
        // eslint-disable-next-line unicorn/no-this-outside-of-class -- Vite calls a hook with its context as `this`.
        if (this.environment.mode === 'build') selection?.reached(this, id);
        return selection?.transform(code, id);
      },
      order: 'post',
    },
    // Each file of code an environment wrote, wherever its output wrote it.
    writeBundle(output, bundle) {
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- Vite calls a hook with its context as `this`.
      const base = cwds.get(this.environment.name) ?? process.cwd();
      // Of a relative output, the directory Rolldown names it from: its own `cwd`.
      const directory = path.resolve(base, output.dir ?? path.dirname(output.file ?? ''));
      const files = Object.values(bundle)
        .filter((each) => each.type === 'chunk')
        .map((each) => path.join(directory, each.fileName));
      // eslint-disable-next-line unicorn/no-this-outside-of-class -- Vite calls a hook with its context as `this`.
      selection?.wrote(this, files);
    },
    async watchChange(file, { event }) {
      if (project === undefined || server === undefined) return;
      if (!callsForCompile(project, watched, { event, file, running: running > 0 })) return;
      told(await compiled());
    },
  };
}
