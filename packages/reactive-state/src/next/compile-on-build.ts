import { createHash } from 'node:crypto';
import {
  type Dirent,
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isFile } from '../authority/aliases.ts';
import { GENERATED, instrumentationOf, isGeneratedFile, proxyOf } from '../compiler/app-route.ts';
import { browserBuild, withBrowserImports } from '../compiler/browser-build.ts';
import { givenHost, type HostInput, preparationDigest } from '../compiler/host-input.ts';
import type { compileApp as compileApplication } from '../compiler/index.ts';
import { buildReadEntries, moduleResolutionsOf } from '../compiler/module-resolutions.ts';
import { realLocation } from '../compiler/operation-output-paths.ts';
import { pagesDirOf } from '../compiler/pages-routes.ts';
import type { JsxProject } from '../compiler/project-jsx.ts';
import { byCodeUnits } from '../compiler/splice.ts';
import { viewFilesOf } from '../compiler/view-files.ts';
import { writeAuthorityModule } from './authority-module.ts';
import { refuseNoAuthority } from './authority-required.ts';
import {
  applicationChanged,
  currentRecord,
  DIGEST_FILE,
  type DigestRecord,
  digestsOf,
  readDigest,
  recordedPath,
  sha256,
  writeDigest,
} from './compile-digest-record.ts';
import { CompileFailureError, observedInputs } from './compile-failure.ts';
import { beating, lock, LOCK_DIRECTORY, unlock } from './compile-lock.ts';
import { removeEmpty, removeHollow } from './emptied-directories.ts';
import { inputRoots, isWithin, NOT_SOURCES } from './input-roots.ts';
import { writeCompiled } from './write-compiled.ts';

/**
 * The compile a build runs before Next.js reads the application (`./adapter.ts`), and a platform's
 * command before it starts the authority the build prerenders against: `cli.ts`'s compile, run
 * where what it reads changed since it last ran, by one process at a time, and written so that no
 * reader sees half of it.
 *
 * - What it reads is digested — the application's sources, and this package's own, which the
 *   compile is — and the digest kept beside the outputs (`<out>/.input-digest`, never committed),
 *   with a digest of each file it wrote and of each file it read: a module out of the application,
 *   where an alias leads, among them, and the `tsconfig.json`s its aliases are read from, each it
 *   extends too. A compile is skipped where all of them still hold: the sources are as they were,
 *   each file it read as it read it, and nothing it wrote was changed or taken away since.
 * - Processes compile one at a time: a build loads its config in more than one, and two commands
 *   may build at once. Each takes `<out>/.lock`: a directory of one file, named by the lock's own id
 *   and naming its holder — its process and its host — made beside it and renamed into place whole,
 *   which a rename does only where there is none, or an empty one. It beats its file while it
 *   compiles, from a thread of its own that the compile does not hold, however long it takes; one
 *   waits while another holds it, and looks at the digest again once it has it. A holder that is
 *   gone — a process of this host there is no more, or any unbeaten for `LOCK_STALE_MS` — is one a
 *   process left behind as it died, and its file is taken away by its own name, then the directory
 *   where nothing is left in it: never a lock taken since, whose file is another's, however many
 *   processes found the same one left behind.
 * - What an earlier compile wrote that this one does not is taken away first, with the directories
 *   that leaves empty (`./write-compiled.ts`). Each file is then written whole beside where it goes
 *   and renamed over it; the manifest last, once everything it describes is in place; the digest
 *   after it.
 */

export interface ProjectOptions extends HostInput {
  /** The application's root: where its `package.json` and `next.config` are. */
  readonly projectDir: string;
  /** Where its components are, from the root: `src` unless said. */
  readonly src?: string;
  /** Where the compile writes, from the root: `.reactive` unless said. */
  readonly out?: string;
  /** Its `app` directory, from the root: where Next.js finds it unless said. */
  readonly app?: string;
  /** The module and the export its database is: the compile's `@/db#db` unless said. */
  readonly database?: string;
}

/** Where an application's compile reads and writes, each directory by its absolute path. */
export interface ProjectLayout {
  readonly projectDir: string;
  readonly srcDir: string;
  readonly outDir: string;
  readonly appDir: string;
}

/**
 * Where a compile of an application's outputs reads and writes (`compileOutputs`): as
 * `ProjectLayout` says, of no `app` directory where its framework has no App Router.
 */
export interface OutputsLayout extends Omit<ProjectLayout, 'appDir'> {
  readonly appDir: string | undefined;
}

/** What a compile of an application's outputs did. */
export interface OutputsCompile {
  /** Whether this call compiled: false where the digest said what is on disk is current. */
  readonly compiled: boolean;
  /** Whether it changed anything on disk: a file written anew, or one taken away. */
  readonly changed: boolean;
}

export interface ProjectCompile extends OutputsCompile, ProjectLayout {}

/**
 * What a compile of an application's outputs is told beside its options: where it reads and writes
 * — read again under the lock, as the sources are — what it takes away of what an earlier compile
 * wrote beside its outputs, and what the walk of its inputs leaves out beside its own output.
 */
export interface OutputsScope<L extends OutputsLayout> {
  readonly layout: () => L;
  /** Takes away what an earlier compile wrote that no output holds: whether it took anything away. */
  readonly settle: (layout: L) => boolean;
  /** The directories, by their absolute paths, a bundler writes its own outputs into. */
  readonly skipped: readonly string[];
}

/** The options of the application's that a compile of its outputs reads (`givenHost`). */
type CompiledOptions = HostInput & { readonly database?: string | undefined };

/** Where the compile writes, and where the components are, from the application's root. */
export const DEFAULT_OUT = '.reactive';
export const DEFAULT_SRC = 'src';

/**
 * The adapter a platform's command names in `NEXT_ADAPTER_PATH` to build an application of reactive
 * state (`./adapter.ts`), by its path; and the variable the command names the platform's own
 * adapter in, by its module's path: the one the adapter wraps. Here, beside the compile the
 * command runs first, rather than in the adapter, which loads that adapter as it is imported.
 */
export const ADAPTER = fileURLToPath(new URL('adapter.ts', import.meta.url));
export { PLATFORM_ADAPTER_ENV } from '../compiler/browser-build.ts';
/**
 * The variable a platform's command sets to `1` where the edge it deploys to binds this package's
 * gate (`GATE_NAME`): only then does the adapter declare it for the routes it answers. A route a
 * deployment declares a gate for is answered 503 by an edge that binds none, so no build declares
 * one its platform did not say it binds; a shared route with no gate is rendered by the Function.
 */
export const EDGE_GATE_ENV = 'REACTIVE_STATE_EDGE_GATE';

export { DIGEST_FILE } from './compile-digest-record.ts';
export { abandoned, beating, LOCK_DIRECTORY, LOCK_STALE_MS, reclaim } from './compile-lock.ts';

/** The files a compile may read: code, and the JSON of a `tsconfig.json` or a `package.json`. */
const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.cjs',
  '.cts',
  '.js',
  '.json',
  '.jsx',
  '.mjs',
  '.mts',
  '.ts',
  '.tsx',
]);
/** What Next.js writes into the application's root at each build: no source of the compile's. */
const NEXT_WRITES: ReadonlySet<string> = new Set(['next-env.d.ts']);
/** The compiler's own sources: this package's `src`, which a change to compiles otherwise. */
const PACKAGE_SOURCES = fileURLToPath(new URL('..', import.meta.url));

/** What is under `directory` but its directories — files, links — each as it is listed. */
function entriesUnder(directory: string): readonly Dirent[] {
  try {
    return readdirSync(directory, { recursive: true, withFileTypes: true }).filter(
      (entry) => !entry.isDirectory(),
    );
  } catch {
    return [];
  }
}

/** `entry`'s absolute path. */
function pathOf(entry: Dirent): string {
  return path.join(entry.parentPath, entry.name);
}

/**
 * Whether `entry` is what a compile wrote, as the compile tells its own files from the
 * application's (`isGeneratedFile`): a file — no link — that opens as every one it writes does.
 */
function isGenerated(entry: Dirent): boolean {
  return entry.isFile() && isGeneratedFile(pathOf(entry));
}

/**
 * Whether `directory` is an `app` directory as the compile reads one: there, and holding something
 * of the application's, or nothing at all — not only what a compile wrote into it, the route the
 * application's pages moved away from (`removeStaleRoutes`).
 */
function isAppDirectory(directory: string): boolean {
  if (!existsSync(directory)) {
    return false;
  }
  const entries = entriesUnder(directory);
  return entries.length === 0 || entries.some((entry) => !isGenerated(entry));
}

/**
 * The application's `app` directory, as Next.js finds it (`findDir`): `app` in its root over
 * `src/app`; where it has neither, the one Next.js would read beside its `pages`, or `src/app` in
 * an application with a `src`. One that holds nothing but what a compile wrote is none.
 */
function appDirOf(projectDir: string): string {
  const rooted = path.join(projectDir, 'app');
  if (isAppDirectory(rooted)) {
    return rooted;
  }
  const nested = path.join(projectDir, 'src', 'app');
  if (isAppDirectory(nested)) {
    return nested;
  }
  const srcHasIt =
    existsSync(path.join(projectDir, 'src')) && !existsSync(path.join(projectDir, 'pages'));
  return srcHasIt ? nested : rooted;
}

/**
 * Takes away what a compile wrote into an `app` directory the compile no longer writes into — `app`
 * in the application's root, or `src/app`, whichever `layout`'s is not, as its pages moved from one
 * to the other — and each directory that leaves empty, up to that `app` directory; and, where no
 * file is left under that `app` directory then, the folders the pages left empty in it as they were
 * moved file by file, and the directory with them (`removeHollow`): Next.js reads an `app`
 * directory in the root wherever it is there at all, its pages or none, before `src/app`. Nothing
 * the compile did not write: a file only where it opens as what the compile writes, and a directory
 * only where nothing is left in it. Answers whether it took anything away.
 */
function removeStaleRoutes(layout: ProjectLayout): boolean {
  let removed = false;
  const { appDir, projectDir } = layout;
  for (const directory of [path.join(projectDir, 'app'), path.join(projectDir, 'src', 'app')]) {
    const written =
      directory === appDir ? [] : entriesUnder(directory).filter((entry) => isGenerated(entry));
    for (const entry of written) {
      rmSync(pathOf(entry), { force: true });
      removeEmpty(entry.parentPath, directory);
    }
    if (written.length > 0) {
      removeHollow(directory);
      removed = true;
    }
  }
  return removed;
}

/** Where `options` has the compile read and write. */
export function layoutOf(options: ProjectOptions): ProjectLayout {
  const projectDir = path.resolve(options.projectDir);
  return {
    appDir:
      options.app === undefined ? appDirOf(projectDir) : path.resolve(projectDir, options.app),
    outDir: path.resolve(projectDir, options.out ?? DEFAULT_OUT),
    projectDir,
    srcDir: path.resolve(projectDir, options.src ?? DEFAULT_SRC),
  };
}

/** What `entry` is, a link for what it links to; none where it links to nothing it can reach. */
function followed(entry: Dirent, file: string): Pick<Dirent, 'isDirectory' | 'isFile'> | undefined {
  if (!entry.isSymbolicLink()) {
    return entry;
  }
  try {
    return statSync(file);
  } catch {
    return undefined;
  }
}

/** What the walk of a compile's inputs passes by. */
interface Passed {
  /** The directories left out by their own paths: where the compile writes. */
  readonly skipped: ReadonlySet<string>;
  /**
   * The trees a walk of the compile's own reads whole, whatever a folder in them is named: the app
   * directory's (`scanApp`, which leaves out private folders alone) and the Pages Router's beside
   * it (`pagesRoutesOf`, and `pagesEntriesOf` of its own files). Inside one, no folder is left out
   * by its name: a page added under `app/node_modules` is a route the compile registers, and its
   * inputs hold it.
   */
  readonly whole: readonly string[];
}

/**
 * The source files under `directory` the compile may read, each by its absolute path: a hidden one
 * too, but none under `NOT_SOURCES` outside the trees read whole, nor under what `passed` skips —
 * a link for what it links to, as the walk of the app's routes follows one (`scanApp`) and the
 * compile reads through one, and a link to a folder along the way (`above`, by their own paths)
 * walked no further.
 */
function sourceFiles(
  directory: string,
  passed: Passed,
  above: ReadonlySet<string> = new Set(),
): string[] {
  let entries;
  let real;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
    real = realpathSync(directory);
  } catch {
    return [];
  }
  if (above.has(real)) {
    return [];
  }
  const along = new Set([...above, real]);
  const isWhole = passed.whole.some((tree) => isWithin(tree, directory));
  return entries.flatMap((entry) => {
    const file = path.join(directory, entry.name);
    const isLeftOut = (!isWhole && NOT_SOURCES.has(entry.name)) || passed.skipped.has(file);
    const kind = isLeftOut ? undefined : followed(entry, file);
    if (kind?.isDirectory() === true) {
      return sourceFiles(file, passed, along);
    }
    const source =
      kind?.isFile() === true &&
      SOURCE_EXTENSIONS.has(path.extname(entry.name)) &&
      !NEXT_WRITES.has(entry.name);
    return source ? [file] : [];
  });
}

/** The version of the TypeScript the compiler reads code with: a part of what it writes. */
function compilerTypeScript(): string {
  const manifest = createRequire(import.meta.url).resolve('typescript/package.json');
  const { version } = JSON.parse(readFileSync(manifest, 'utf8')) as { readonly version?: unknown };
  return typeof version === 'string' ? version : '';
}

/**
 * The digest of everything a compile of `layout` reads: the application's sources — under its
 * root, not only its components' directory, as they import its modules wherever they are — but
 * what the compile itself writes there; the components' directory, the app's and the Pages
 * Router's beside it, where the walk of the root does not read one (`inputRoots`); this package's
 * own, the compiler's; the TypeScript it reads them with; and where it is told to read and write.
 * Each file by its path from its root and the digest of its bytes, in one order whatever the
 * directory's. The application checkpoint covers everything up to the compiler source tree.
 */
function inputDigest(
  layout: OutputsLayout,
  options: CompiledOptions,
  { jsxConfig, ordinaryImports, propertyImports }: ReturnType<typeof browserBuild>,
  skipped: readonly string[],
): { readonly applicationInputs: string; readonly complete: () => string } {
  const hash = createHash('sha256');
  const add = (part: string): void => {
    hash.update(part).update('\0');
  };
  // The application's proxy and its instrumentation as the compile reads them, each by its name
  // alone: beside the app directory, wherever that is, a folder no walk below reads among them.
  const { appDir } = layout;
  const proxy = appDir === undefined ? undefined : proxyOf(appDir);
  const instrumentation = appDir === undefined ? undefined : instrumentationOf(appDir);
  add(
    JSON.stringify({
      app: appDir === undefined ? null : path.relative(layout.projectDir, appDir),
      // Where said alone: a build of the authority digests as it did before.
      ...(options.authority === false && { authority: false }),
      database: options.database,
      host: [
        options.session,
        options.prefetch,
        options.share,
        options.sessionChange,
        options.prepareOperation,
        // Where said alone: a project that says nothing of it digests as it did before.
        ...(options.prefetchCache === undefined ? [] : [options.prefetchCache]),
        // A preparation hook also depends on which sibling module names the output directory holds.
        ...preparationDigest(options, layout.outDir),
      ],
      instrumentation: instrumentation === undefined ? null : path.basename(instrumentation),
      out: path.relative(layout.projectDir, layout.outDir),
      // Operation imports are relative to the physical directory containing the registry.
      registryDirectory: realLocation(layout.outDir),
      proxy: proxy === undefined ? null : path.basename(proxy),
      src: path.relative(layout.projectDir, layout.srcDir),
      jsxConfig: path.relative(layout.projectDir, jsxConfig),
      jsxConfigExists: isFile(jsxConfig),
      ...(!ordinaryImports && { customBrowserImports: true }),
      ...(!propertyImports && { propertyImports: false }),
      typescript: compilerTypeScript(),
    }),
  );
  const passed: Passed = {
    skipped: new Set([layout.outDir, ...skipped]),
    whole: appDir === undefined ? [] : [appDir, pagesDirOf(appDir)],
  };
  const addRoot = (name: string, root: string): void => {
    const files = sourceFiles(root, passed)
      .map((file) => ({ file, relative: path.relative(root, file).split(path.sep).join('/') }))
      .toSorted((left, right) => byCodeUnits(left.relative, right.relative));
    for (const { file, relative } of files) {
      const bytes = readFileSync(file);
      if (!bytes.subarray(0, GENERATED.length).toString('utf8').startsWith(GENERATED)) {
        add(`${name}:${relative}`);
        add(sha256(bytes));
      }
    }
  };
  for (const { name, root } of inputRoots(layout, NOT_SOURCES)) addRoot(name, root);
  return {
    applicationInputs: hash.copy().digest('hex'),
    complete() {
      addRoot('compiler', PACKAGE_SOURCES);
      return hash.digest('hex');
    },
  };
}

/** Check the application first, then read the latest record after completing the hash. */
function buildIsCurrent(
  layout: OutputsLayout,
  options: CompiledOptions,
  config: ReturnType<typeof browserBuild>,
  skipped: readonly string[],
): boolean {
  const record = readDigest(path.join(layout.outDir, DIGEST_FILE));
  if (record === undefined) return false;
  const digest = inputDigest(layout, options, config, skipped);
  return (
    !applicationChanged(record, digest.applicationInputs) &&
    currentRecord(layout, digest.complete()) !== undefined
  );
}

/**
 * What a compile under the lock is of: the digest of its inputs, the TypeScript config it reads,
 * and whether a refusal carries what it read (`CompileCaller`).
 */
interface LockedCompile {
  readonly applicationInputs: string;
  readonly inputs: string;
  readonly jsxConfig: string;
  readonly ordinaryImports: boolean;
  readonly propertyImports: boolean;
  readonly refusalInputs: boolean;
}

/** What runs a compile under the lock: the compiler, and what takes away an earlier compile's. */
interface LockedRun<L extends OutputsLayout> {
  readonly compileApp: typeof compileApplication;
  readonly settle: (layout: L) => boolean;
}

function compileLocked<L extends OutputsLayout>(
  layout: L,
  options: CompiledOptions,
  locked: LockedCompile,
  { compileApp, settle }: LockedRun<L>,
): boolean {
  const { applicationInputs, inputs, jsxConfig, refusalInputs } = locked;
  const compiled = compileApp(
    withBrowserImports(
      {
        appDir: layout.appDir,
        outDir: layout.outDir,
        srcDir: layout.srcDir,
        ...givenHost(options),
      },
      locked,
    ),
    jsxConfig,
  );
  if (compiled.refusals.length > 0) {
    const refusals = compiled.refusals.map((refusal) => refusal.message);
    const message = `@arkorlab/reactive-state refused to compile the components under ${layout.srcDir}:\n${refusals.join('\n')}`;
    if (refusalInputs)
      throw new CompileFailureError(message, { inputs: observedInputs(compiled.reads) });
    throw new Error(message);
  }
  // Accepted: nothing a compile wrote is changed or taken away before this. First the route an
  // earlier compile wrote where the application's pages no longer are: Next.js would read that
  // directory, and none of the pages (`removeStaleRoutes`).
  const removed = settle(layout);
  const changed = writeCompiled(compiled.outputs, layout.outDir);
  const record: DigestRecord = {
    applicationInputs,
    inputs,
    outputs: digestsOf(layout, compiled.outputs),
    viewFiles: viewFilesOf(compiled.outputs),
    reads: digestsOf(layout, buildReadEntries(compiled.reads)),
    resolutions: moduleResolutionsOf(compiled.reads).map(({ importer, file, ...choice }) => {
      return {
        importer: recordedPath(layout, importer),
        ...choice,
        file: file === null ? null : recordedPath(layout, file),
      };
    }),
  };
  writeDigest(path.join(layout.outDir, DIGEST_FILE), record);
  return changed || removed;
}

/**
 * What the command that runs a compile says beside the application's options, which say none of
 * it: the TypeScript config Next.js reads, and whether a refusal carries what the attempt read.
 */
interface CompileCaller extends JsxProject {
  /** The actual build's browser imports may be transformed by its bundler or platform adapter. */
  readonly customBrowserImports?: boolean;
  /**
   * Whether a refusal is a `CompileFailureError` of the paths the attempt read, which `reactive dev`
   * follows for the edit that repairs it. Of none, it is an `Error`, whose name Next.js prints.
   */
  readonly refusalInputs?: boolean;
}

/**
 * Compiles the application `options` names where what the compile reads changed since it last
 * wrote, and writes what it compiles; refuses with each refusal where it refuses anything, and
 * writes nothing then, nor takes anything away. Where it compiles nothing, it still takes away the
 * route an earlier compile wrote where the application's pages no longer are, whatever the digest
 * says (`removeStaleRoutes`). Where a host says it imports the authority's object from a module of
 * its own choosing (`REACTIVE_AUTHORITY_MODULE`) that the compile does not write the object into,
 * it writes one there that re-exports it (`writeAuthorityModule`), whether it compiled or not. An
 * application that runs no authority (`authority: false`) is refused (`refuseNoAuthority`): the
 * adapter compiles one with `compileNoAuthorityProject`, and `reactive dev` runs none.
 */
export async function compileProject(
  options: ProjectOptions,
  jsxProject: CompileCaller = options,
): Promise<ProjectCompile> {
  refuseNoAuthority(options);
  const scope = { layout: () => layoutOf(options), settle: removeStaleRoutes, skipped: [] };
  const compiled = await compileOutputs(options, jsxProject, scope);
  return writeAuthorityModule(compiled) ? { ...compiled, changed: true } : compiled;
}

/**
 * The compile of `compileProject` — and of a bundler's plugin, of a build that runs no authority
 * (`compileNoAuthorityProject`) — of the outputs alone, read and written where `scope` says: where
 * what it reads changed since it last wrote, under the lock, and refused where it refuses anything.
 * Where it compiles nothing, it still takes away what `scope` settles.
 */
export async function compileOutputs<L extends OutputsLayout>(
  options: CompiledOptions,
  jsxProject: CompileCaller,
  scope: OutputsScope<L>,
): Promise<L & OutputsCompile> {
  const { settle, skipped } = scope;
  const layout = scope.layout();
  if (!existsSync(layout.srcDir)) {
    throw new Error(
      `${layout.srcDir} does not exist: @arkorlab/reactive-state compiles the components under \`src\`, or under the \`src\` its options name.`,
    );
  }
  const jsxConfig = browserBuild(jsxProject);
  if (buildIsCurrent(layout, options, jsxConfig, skipped)) {
    return { ...layout, changed: settle(layout), compiled: false };
  }
  // A current build needs only the digest checks. Load the compiler before taking the lock so
  // the final read of the inputs and the compile that uses them still run together.
  const { compileApp } = await import('../compiler/index.ts');
  const held = await lock(path.join(layout.outDir, LOCK_DIRECTORY));
  let stop: (() => Promise<void>) | undefined;
  try {
    // Beaten from the moment it is held, however long what follows takes — reading the sources again
    // as well as the compile — a holder alive. Started in here: a lock whose beat could not start is
    // let go like any other, not left to a process that lives on and never beats it.
    stop = beating(held.file, held.holder);
    // Another process may have compiled while this one waited, or the sources changed meanwhile:
    // where the pages are among them, so the layout is read again as the sources are.
    const now = scope.layout();
    const currentConfig = browserBuild(jsxProject);
    const digest = inputDigest(now, options, currentConfig, skipped);
    const inputs = digest.complete();
    const current = currentRecord(now, inputs);
    if (current !== undefined) {
      const changed = settle(now);
      if (applicationChanged(current, digest.applicationInputs)) {
        // The full check verified this record under the lock. Repair its checkpoint for the next build.
        writeDigest(path.join(now.outDir, DIGEST_FILE), {
          ...current,
          applicationInputs: digest.applicationInputs,
        });
      }
      return { ...now, changed, compiled: false };
    }
    const refusalInputs = jsxProject.refusalInputs === true;
    const attempt = {
      applicationInputs: digest.applicationInputs,
      inputs,
      ...currentConfig,
      refusalInputs,
    };
    const changed = compileLocked(now, options, attempt, { compileApp, settle });
    return { ...now, changed, compiled: true };
  } finally {
    try {
      await stop?.();
    } finally {
      unlock(held.file);
    }
  }
}
