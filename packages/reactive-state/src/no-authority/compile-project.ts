import { statSync } from 'node:fs';
import path from 'node:path';

import { fileCandidates } from '../authority/aliases.ts';
import { isPathSpecifier, type ModuleResolution } from '../compiler/module-resolutions.ts';
import { NO_AUTHORITY_RUNTIME } from '../compiler/no-authority-runtime.ts';
import { type JsxProject, jsxConfigFile } from '../compiler/project-jsx.ts';
import { readPropertyBuild } from '../compiler/property-build-record.ts';
import { DIGEST_FILE, readDigest } from '../next/compile-digest-record.ts';
import type { CompileInputs } from '../next/compile-failure.ts';
import {
  compileOutputs,
  DEFAULT_OUT,
  DEFAULT_SRC,
  type OutputsCompile,
  type OutputsLayout,
} from '../next/compile-on-build.ts';
import { PROPERTY_BUILD_DEFINE } from '../next/property-build.ts';
import { foundAppDir } from './app-dir.ts';

export { CompileFailureError } from '../next/compile-failure.ts';

/**
 * The compile a bundler's plugin runs of an application that runs no authority (`authority:
 * false`), before its bundler reads what the compile writes: of a framework of React Server
 * Components, Next.js's or another's — vinext's Vite, rshono's Rspack. It is `compile-on-build.ts`'s
 * compile of the outputs, as Next.js's build runs it: run where what it reads changed since it last
 * ran, by one process at a time, refused whole where it refuses anything — a refusal a
 * `CompileFailureError` of the paths the attempt read, which the plugin may watch for the edit that
 * repairs it — and written so that no reader sees half of it. Beside that compile:
 *
 * - it builds no authority, whatever the application's options would say: nothing of the
 *   authority's is written, and the module of the authority's object neither;
 * - its browser imports are its bundler's own, which the compile cannot tell: no copy of a custom
 *   hook projected for the keys its callers read is written, as no smaller copy is ever one the
 *   bundler would resolve otherwise;
 * - it takes away nothing of what an earlier compile wrote beside its outputs, as no route of the
 *   authority's is written;
 * - the walk of what it reads leaves out the directories the bundler writes into (`skip`), which
 *   would change at each build otherwise, and no compile would ever be skipped;
 * - a call made while a compile of the same application runs gets one compile after it, which every
 *   call made meanwhile shares: the running compile may have read past the change the call is made
 *   of, as a watcher calls once the event loop is free. Where nothing changed, that compile is the
 *   digest's alone; each of the bundler's environments, or of its compilers, may ask as it starts.
 *
 * It answers each file the compile read, by its path, a skipped compile's too: what the plugin
 * watches for the change that calls for another. And, where a root hands its Client Components less
 * than whole props once the build is defined (`property-build.json`), what the plugin checks of its
 * bundler before it defines it (`properties`): that no alias resolves otherwise a request the
 * compile resolved, nor names otherwise the runtime the roots render their clients through, and that
 * no loader or transform changes a file the compile read.
 */

export interface NoAuthorityProjectOptions {
  /** The application's root: where its `package.json` is. */
  readonly projectDir: string;
  /** Where its components are, from the root: `src` unless said. */
  readonly src?: string | undefined;
  /** Where the compile writes, from the root: `.reactive` unless said. */
  readonly out?: string | undefined;
  /**
   * Its `app` directory, from the root, of the App Router's conventions (vinext): found as Next.js
   * finds it unless said — in the directory the framework runs in — and none where there is none; `false` of a framework of no App Router,
   * whose plugin says so — else a directory of its own named `app` or `src/app` is read as the
   * router's, and a `middleware.*` there is refused as a route middleware.
   */
  readonly app?: string | false | undefined;
  /**
   * Its TypeScript configuration, from the root, which the compile reads the JSX by:
   * `tsconfig.json`, or else `jsconfig.json`, unless said.
   */
  readonly tsconfigPath?: string | undefined;
  /** The directories, from the root, the bundler writes its own outputs into (`dist`). */
  readonly skip?: readonly string[] | undefined;
}

/** What a plugin checks of its bundler before it defines the build of a compile's roots. */
interface NoAuthorityProperties {
  /** The global the plugin defines, in its server's bundle, as the build's id. */
  readonly define: string;
  readonly buildId: string;
  /** The configuration the compile resolved the requests by, by its absolute path. */
  readonly config: string;
  /** Each file the compile read of what the clients read, by its absolute path. */
  readonly files: readonly string[];
  /**
   * The digest (SHA-256) of what the compile read, or wrote, of each file of `files`, by its
   * absolute path: what a plugin checks the code its bundler loads of each against, whatever the
   * file holds once the compile read it.
   */
  readonly digests: Readonly<Record<string, string>>;
  /** Each request the compile resolved, as the code names it. */
  readonly requests: readonly string[];
  /**
   * Each import of `requests` the bundle must resolve as the compile did: in the module `from`, of
   * `request`, the file `file`, each by its absolute path — what a plugin asks its bundler of.
   */
  readonly resolutions: readonly {
    readonly from: string;
    readonly request: string;
    readonly file: string;
  }[];
  /** What the roots render their clients through, as the code names it. */
  readonly runtime: readonly string[];
}

export interface NoAuthorityProjectCompile extends OutputsCompile, OutputsLayout {
  /** Each file the compile read, by its absolute path: what a change of calls for another compile. */
  readonly inputs: readonly string[];
  /** What a plugin checks before it defines the build; none where every root hands props whole. */
  readonly properties?: NoAuthorityProperties | undefined;
}

/** The compiles this process runs, by the options they were asked of. */
const running = new Map<string, Promise<NoAuthorityProjectCompile>>();

/** The compile that follows each running one, which the calls made while it runs share. */
const following = new Map<string, Promise<NoAuthorityProjectCompile>>();

/** Of a framework's own outputs, nothing an earlier compile wrote is taken away beside them. */
function settled(): boolean {
  return false;
}

/**
 * The `app` directory `app` names, from the application's root `projectDir`, if any: of none named,
 * the one the App Router finds in the directory the framework runs in, `servedDir`. A refusal names
 * it from the components' `srcDir`.
 */
function appOf(
  app: string | false | undefined,
  dirs: { readonly projectDir: string; readonly servedDir: string; readonly srcDir: string },
): string | undefined {
  if (app === false) {
    return undefined;
  }
  return app === undefined
    ? foundAppDir(dirs.servedDir, dirs.srcDir)
    : path.resolve(dirs.projectDir, app);
}

/** `resolution`, named from the application's root `root`, by its absolute paths. */
function resolvedOf(
  root: string,
  resolution: { readonly from: string; readonly request: string; readonly file: string },
): { readonly from: string; readonly request: string; readonly file: string } {
  const { file, from, request } = resolution;
  return { file: path.resolve(root, file), from: path.resolve(root, from), request };
}

/**
 * What the record in `outDir` says a plugin checks, of a compile of the application at
 * `projectDir` whose JSX was read by the configuration `config`, wherever that is: a record of
 * another configuration, or of another root than its directory, is none. Each file's digest is
 * the compile's own, of what it read or wrote of it (`DIGEST_FILE`).
 */
function propertiesOf(
  config: string,
  outDir: string,
  projectDir: string,
): NoAuthorityProperties | undefined {
  const record = readPropertyBuild(outDir);
  if (record === undefined || path.resolve(outDir, record.config) !== config) return undefined;
  const root = path.resolve(outDir, record.root);
  if (root !== path.dirname(config)) return undefined;
  const files = record.propertyImports.files.map((file) => path.resolve(root, file));
  const digest = readDigest(path.join(outDir, DIGEST_FILE));
  const recorded = new Map<string, string>();
  const entries = Object.entries({ ...digest?.reads, ...digest?.outputs });
  for (const [relative, sha] of entries) {
    recorded.set(path.resolve(projectDir, relative), sha);
  }
  const digests: Record<string, string> = {};
  for (const file of files) {
    const sha = recorded.get(file);
    if (sha !== undefined) digests[file] = sha;
  }
  return {
    buildId: record.buildId,
    config,
    define: PROPERTY_BUILD_DEFINE,
    digests,
    files,
    requests: record.propertyImports.requests,
    resolutions: record.propertyImports.resolutions.map((each) => resolvedOf(root, each)),
    runtime: NO_AUTHORITY_RUNTIME,
  };
}

/** Each file the compile whose record is in `outDir` read, by its absolute path. */
function inputsOf(projectDir: string, outDir: string): readonly string[] {
  const record = readDigest(path.join(outDir, DIGEST_FILE));
  return Object.keys(record?.reads ?? {}).map((relative) => path.resolve(projectDir, relative));
}

/**
 * The compile of the application at `projectDir` that `options` asks for, of its JSX read as
 * `jsxProject` says.
 */
async function compiledOf(
  projectDir: string,
  options: NoAuthorityProjectOptions,
  jsxProject: JsxProject,
): Promise<NoAuthorityProjectCompile> {
  const layout = (): OutputsLayout => {
    const srcDir = path.resolve(projectDir, options.src ?? DEFAULT_SRC);
    return {
      appDir: appOf(options.app, { projectDir, servedDir: jsxProject.projectDir, srcDir }),
      outDir: path.resolve(projectDir, options.out ?? DEFAULT_OUT),
      projectDir,
      srcDir,
    };
  };
  const skipped = (options.skip ?? []).map((directory) => path.resolve(projectDir, directory));
  const caller = { ...jsxProject, customBrowserImports: true, refusalInputs: true };
  const scope = { layout, settle: settled, skipped };
  const compiled = await compileOutputs({ authority: false }, caller, scope);
  const properties = propertiesOf(jsxConfigFile(jsxProject), compiled.outDir, projectDir);
  return {
    ...compiled,
    inputs: inputsOf(projectDir, compiled.outDir),
    ...(properties !== undefined && { properties }),
  };
}

/** Whether `file` is a directory there is, which no bundler reads as a file. */
function isDirectory(file: string): boolean {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Where the compile would take a module an import of the application's names.
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Each path whose change may repair the refusal whose attempt observed `inputs`: each file the
 * attempt read, and, of each import by a path it found no module of — a module's, or a
 * configuration's `extends` — each file the compile would take for it, in its order, but a
 * directory there is — what a plugin or a loader watches for the
 * edit that repairs the refusal, whose creation of a module changes no file the attempt read.
 */
export function repairInputs(inputs: CompileInputs): readonly string[] {
  const paths = new Set(inputs.reads);
  for (const { file, importer, kind, specifier } of inputs.resolutions) {
    if (file !== null || !isPathSpecifier(specifier)) continue;
    const places = placesOf(kind, path.resolve(path.dirname(importer), specifier));
    for (const place of places) {
      if (!isDirectory(place)) paths.add(place);
    }
  }
  return [...paths];
}

/**
 * Where the compile would take what `base` names, of a resolution of `kind`: of a module's import,
 * as `moduleFile` takes it; of a configuration's `extends`, itself or with `.json`, as `withJson`
 * does; of another kind — the outputs' directory, a package's mapping — none, as it names no module.
 */
function placesOf(kind: ModuleResolution['kind'], base: string): readonly string[] {
  if (kind === undefined) return fileCandidates(base);
  return kind === 'extends' ? [base, `${base}.json`] : [];
}

/**
 * Compiles the application `options` names, as a build that runs no authority, where what the
 * compile reads changed since it last wrote, and writes what it compiles: its JSX read by the
 * configuration of the application's root, and its `app` directory found there, unless named — or,
 * where the framework runs in another directory, by the configuration its build reads the sources
 * by, and the `app` it serves of that directory (`jsxProject`: the adapter's, of the directory
 * Next.js runs in, as `compileProject` is given it).
 */
export async function compileNoAuthorityProject(
  options: NoAuthorityProjectOptions,
  jsxProject: JsxProject = options,
): Promise<NoAuthorityProjectCompile> {
  const projectDir = path.resolve(options.projectDir);
  const jsx = {
    projectDir: path.resolve(jsxProject.projectDir),
    tsconfigPath: jsxProject.tsconfigPath,
  };
  const { app, out, skip, src, tsconfigPath } = options;
  const key = JSON.stringify([projectDir, src, out, app, tsconfigPath, skip, jsx]);
  const pending = running.get(key);
  if (pending !== undefined) {
    return followed(key, pending, { jsx, options });
  }
  const started = (async (): Promise<NoAuthorityProjectCompile> => {
    try {
      return await compiledOf(projectDir, options, jsx);
    } finally {
      running.delete(key);
    }
  })();
  running.set(key, started);
  return started;
}

/**
 * The compile `asked` names after `pending`, which runs: one, whichever calls ask for it meanwhile,
 * whatever `pending` answers — a refusal is its own callers', and the change it refused may be
 * repaired by now.
 */
async function followed(
  key: string,
  pending: Promise<NoAuthorityProjectCompile>,
  asked: { readonly options: NoAuthorityProjectOptions; readonly jsx: JsxProject },
): Promise<NoAuthorityProjectCompile> {
  const queued = following.get(key);
  if (queued !== undefined) {
    return queued;
  }
  const next = (async (): Promise<NoAuthorityProjectCompile> => {
    try {
      await pending;
    } catch {
      // Its refusal is its own callers'; the change it refused may be repaired by now.
    }
    following.delete(key);
    return compileNoAuthorityProject(asked.options, asked.jsx);
  })();
  following.set(key, next);
  return next;
}
