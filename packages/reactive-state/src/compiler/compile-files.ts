import { createHash } from 'node:crypto';
import { readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';

import type { API } from 'typescript/sync';

import { PROTOCOL_VERSION } from '../program.ts';
import type { ReactiveCompileError } from './errors.ts';
import type { Manifest } from './manifest.ts';
import { COMPONENT_SUFFIX, OPERATIONS_SUFFIX } from './module-names.ts';
import { rememberModuleInputs } from './module-resolutions.ts';
import type { Modules } from './modules.ts';
import { directoryMatcher } from './operation-output-paths.ts';
import { byCodeUnits } from './splice.ts';

/**
 * What a compile is given and answers (`compileApp`), and what each of its two builds — of the
 * authority (`index.ts`), and of none (`no-authority-compile.ts`) — reads alike: the files it finds
 * by their names, what it read, and the id its sources and its outputs make.
 */

export interface CompileOptions {
  /** The application's source directory, which every component's id is the path in. */
  readonly srcDir: string;
  /** A dedicated directory for generated outputs, usually `.reactive` beside `srcDir`. */
  readonly outDir: string;
  /**
   * The application's `app` directory, of the App Router's conventions — Next.js's, or a
   * framework's that follows them (vinext) — which a build of the authority writes its route into,
   * and is refused without. A build that runs no authority checks it for what the authority alone
   * reads there where it is given (`refuseAuthorityFiles`), and reads none where it is not, as of a
   * framework of no App Router.
   */
  readonly appDir?: string | undefined;
  /** The module and the export the application's database is: `@/db#db` when not given. */
  readonly database?: string;
  /**
   * The module and the export the application reads its own signed-in session by (`SessionSource`
   * of `./next`), where it signs its users in itself: `<specifier>#<export>`. Not given, sessions
   * are the demo's.
   */
  readonly session?: string;
  /**
   * The module and the export that applies the change of the application's own session a server
   * operation asks for (`SessionChange` of `./next`): `<specifier>#<export>`. Not given, a change
   * is logged and left unapplied.
   */
  readonly sessionChange?: string;
  /**
   * The module and the export that prepares an operation on the application's server before the
   * authority runs it (`OperationPreparation` of `./next`): `<specifier>#<export>`. Not given,
   * nothing is prepared.
   */
  readonly prepareOperation?: string;
  /**
   * The private cache a root renders inside, for a link's prefetch to carry it: a `cacheLife`
   * profile of the application's config, or `<stale>/<revalidate>/<expire>` in seconds. Not given,
   * no root is cached.
   */
  readonly prefetch?: string;
  /**
   * Where the roots a prefetch carries are kept: `private`, the browser alone, as where it is not
   * given; or `remote`, the deployment's cache too, keyed by the reader's session, of a build that
   * names its `prefetch` and the application's own `session`.
   */
  readonly prefetchCache?: string;
  /**
   * `false` turns sharing off: the compile shares nothing — no route's view, no child — and every
   * root and child renders for its own session. Not given, it shares what it shows renders alike for
   * every visitor.
   */
  readonly share?: boolean;
  /**
   * `false` runs no authority: the application's framework renders each component's server part
   * itself, as a Server Component — Next.js, or another of React Server Components — and hands its client part to the Client Component the compile writes — of the same
   * subset, but for what only the authority runs, which is refused. Not given, the authority renders
   * them.
   */
  readonly authority?: boolean;
  /**
   * `false` judges no route a shell, for a caller that reads none: a suite's, which is spared what
   * the judgement costs, a third of a compile. No application sets it: neither
   * the CLI nor the adapter hands it on, and shells are the compile's to find.
   */
  readonly shells?: boolean;
  /** A compiler already open, for a caller that compiles many times; else one is opened. */
  readonly api?: API;
}

export interface Compiled {
  /** Each file the compile writes, by its path, with its text; none where it refused. */
  readonly outputs: ReadonlyMap<string, string>;
  /** Everything it refused, each where it stands. */
  readonly refusals: readonly ReactiveCompileError[];
  readonly buildId: string;
  readonly manifest: Manifest | undefined;
  /**
   * Each file the compile read, by its path, with the text it read of it: the application's
   * modules wherever they are — outside its directory too, where an alias leads — and the
   * configurations their aliases come from. What a compile of the same texts writes the same of.
   */
  readonly reads: ReadonlyMap<string, string>;
}

/** What `modules` has read: each module, and each configuration of its aliases, with its text. */
export function readsOf(modules: Modules): ReadonlyMap<string, string> {
  const reads = new Map(modules.sources());
  for (const [file, text] of modules.configurations()) {
    reads.set(file, text);
  }
  for (const [file, { text }] of modules.packageReads()) {
    reads.set(file, text);
  }
  for (const [file, text] of modules.typeReads()) {
    if (!reads.has(file)) reads.set(file, text);
  }
  return rememberModuleInputs(reads, modules.resolutions(), modules.inspectedSources());
}

/** The length of a build id's hash. */
const BUILD_HASH_LENGTH = 20;

/** The application's own path for `directory`: through any symbolic link to it. */
export function realDirectory(directory: string): string {
  const absolute = path.resolve(directory);
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
}

/** `file`'s path from `directory`, its parts joined by `/` on every system, as the build's id hashes it. */
function portable(directory: string, file: string): string {
  return path.relative(directory, file).split(path.sep).join('/');
}

function byPath(a: readonly string[], b: readonly string[]): number {
  return byCodeUnits(a[0] ?? '', b[0] ?? '');
}

/** Whether a directory or a file is none the compile finds by name: packages, mocks, what is hidden. */
function isHidden(name: string): boolean {
  // A test runner's manual mocks bear the names of the modules they stand in for, and are none of
  // the application's: a mock of a module of server operations would be registered, or refused.
  return name === 'node_modules' || name === '__mocks__' || name.startsWith('.');
}

/** The files the compile finds by their names under its source directory, in a stable order. */
export interface NamedFiles {
  /** Each component (`COMPONENT_SUFFIX`). */
  readonly components: readonly string[];
  /** Each module of server operations (`OPERATIONS_SUFFIX`), which nothing need import. */
  readonly operations: readonly string[];
}

/**
 * Every component and every module named as one of server operations under `srcDir`: no package's,
 * none of a hidden directory's or of what the compile wrote, none that is itself hidden, and none
 * through a link.
 */
export function namedFiles(srcDir: string, outDir: string): NamedFiles {
  const components: string[] = [];
  const operations: string[] = [];
  const isOutput = directoryMatcher(outDir);
  const visit = (directory: string): void => {
    const entries = readdirSync(directory, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (full === outDir || isHidden(entry.name)) {
        continue;
      }
      if (entry.isDirectory()) {
        if (!isOutput(full)) visit(full);
      } else if (entry.isFile() && entry.name.endsWith(COMPONENT_SUFFIX)) {
        components.push(full);
      } else if (entry.isFile() && entry.name.endsWith(OPERATIONS_SUFFIX)) {
        operations.push(full);
      }
    }
  };
  visit(srcDir);
  return {
    components: components.toSorted(byCodeUnits),
    operations: operations.toSorted(byCodeUnits),
  };
}

/** What a compile answers of a build it refused: nothing written, and `reads`, what it read. */
export function refusedBuild(
  refusals: readonly ReactiveCompileError[],
  reads: ReadonlyMap<string, string> = new Map(),
): Compiled {
  return { buildId: '', manifest: undefined, outputs: new Map(), reads, refusals };
}

/**
 * Each source `modules` read, and each `package.json` it read a listed library's version of, by its
 * path from `srcDir`, with its text, and with where its package is linked from, where it is, as the
 * build's id hashes it: of no such package, the sources alone.
 */
export function sourcesOf(modules: Modules, srcDir: string): readonly (readonly string[])[] {
  const read = [...modules.sources()].map(([file, text]) => [portable(srcDir, file), text]);
  for (const [file, { linked, text }] of modules.packageReads()) {
    read.push([portable(srcDir, file), text, ...(linked === undefined ? [] : [linked])]);
  }
  return read;
}

/**
 * The build's id: a digest of the protocol's version, of the `sources` the compile read and of what
 * it writes, `drafted`, each by its path, so that a compiler that writes something else of the same
 * application makes another build.
 */
export function buildIdOf(
  sources: readonly (readonly string[])[],
  outDir: string,
  drafted: ReadonlyMap<string, string>,
): string {
  const draft = [...drafted].map(([file, text]) => [portable(outDir, file), text]);
  const hash = createHash('sha256')
    .update(JSON.stringify([PROTOCOL_VERSION, sources.toSorted(byPath), draft.toSorted(byPath)]))
    .digest('hex');
  return `b_${hash.slice(0, BUILD_HASH_LENGTH)}`;
}
