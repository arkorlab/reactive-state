import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { expect } from 'vitest';

import { type Compiled, compileApp, type ReactiveCompileError } from '../../src/compiler/index.ts';
import { harvest, HARVEST } from '../support/boundary-harvest.ts';

/**
 * The application the compiler is first measured against (`fixtures/next-project-…`), copied into
 * a directory of a suite's own — inside this package, so that `@arkorlab/reactive-state` and React
 * resolve from it as they do from an application — with the `tsconfig.json` an application of it
 * has, mapping `@/*` to its sources. A suite changes a copy, compiles it, and reads the output.
 */

const PACKAGE = path.resolve(import.meta.dirname, '../..');
const FIXTURE = path.resolve(PACKAGE, '../../fixtures/next-project-todo/src');
/** The fixture's variants: each a copy of what differs of it, by its path in `src`. */
const VARIANTS = path.resolve(FIXTURE, '../variants');
export interface Application {
  readonly root: string;
  readonly src: string;
  readonly out: string;
  readonly appDir: string;
  readonly tsconfig: string;
}

/** The file a variant names what a copy is made without in, one path of the copy's on each line. */
const REMOVE_FILE = '.remove';

/** What the variant `name` names for removal, each a path of the copy's: none where it names none. */
async function removedBy(name: string): Promise<readonly string[]> {
  let text: string;
  try {
    text = await readFile(path.join(VARIANTS, name, REMOVE_FILE), 'utf8');
  } catch {
    return [];
  }
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

/**
 * Lays the fixture's variant `name` over the copy at `root`: its sources over the copy's, then
 * without what its `.remove` names. What else a variant holds beside its sources — a
 * `next.config.ts`, migrations — is none of what a compile reads.
 */
async function laid(root: string, name: string): Promise<void> {
  const sources = path.join(VARIANTS, name, 'src');
  if (existsSync(sources)) {
    await cp(sources, path.join(root, 'src'), { force: true, recursive: true });
  }
  const removedPaths = await removedBy(name);
  for (const removedPath of removedPaths) {
    await rm(path.join(root, removedPath), { force: true, recursive: true });
  }
}

/** What a copy of the application is made of, beside the fixture's own sources. */
interface Copied {
  /** The fixture's variants laid over it in turn. */
  readonly names: readonly string[];
  /** Its files changed last, by their paths in `src`. */
  readonly files: Readonly<Record<string, string>>;
}

/**
 * The files each copy of no variant was changed by, where a run gathers what the suites compile
 * (`support/boundary-harvest.ts`).
 */
const CHANGED = new WeakMap<Application, Readonly<Record<string, string>>>();

/** A copy of the application as `copied` says, in a directory of its own inside this package. */
async function copyOf({ files, names }: Copied): Promise<Application> {
  const root = await mkdtemp(path.join(PACKAGE, '.reactive-state-compiler-'));
  const src = path.join(root, 'src');
  await cp(FIXTURE, src, { recursive: true });
  for (const name of names) {
    await laid(root, name);
  }
  const tsconfig = path.join(root, 'tsconfig.json');
  await writeFile(
    tsconfig,
    JSON.stringify(
      {
        compilerOptions: {
          allowImportingTsExtensions: true,
          jsx: 'react-jsx',
          lib: ['ES2024', 'ESNext.Disposable', 'DOM', 'DOM.Iterable'],
          paths: { '@/*': ['./src/*'] },
          types: ['node'],
        },
        extends: '../../../tsconfig.base.json',
        include: ['.reactive/**/*', 'src/app/api/**/*', '*.mts'],
      },
      null,
      2,
    ),
  );
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(src, file)), { recursive: true });
    await writeFile(path.join(src, file), text);
  }
  const out = path.join(root, '.reactive');
  const copy = { appDir: path.join(src, 'app'), out, root, src, tsconfig };
  if (names.length === 0 && process.env[HARVEST] !== undefined) CHANGED.set(copy, files);
  return copy;
}

/**
 * A copy of the application with the fixture's variants `names` laid over it in turn, its files
 * then changed by `files` (paths in `src`) where given.
 */
export async function variantApplication(
  names: readonly string[],
  files: Readonly<Record<string, string>> = {},
): Promise<Application> {
  return copyOf({ files, names });
}

/**
 * A copy of the application: the fixture's, of `reactiveDb` of a Drizzle schema of SQLite's tables,
 * D1's — its files changed by `files` (paths in `src`) where given.
 */
export async function application(files: Readonly<Record<string, string>> = {}): Promise<Application> {
  return variantApplication([], files);
}

export async function removed(app: Application): Promise<void> {
  await rm(app.root, { force: true, recursive: true });
}

/** A source of the application, as the fixture holds it. */
export async function source(file: string): Promise<string> {
  return readFile(path.join(FIXTURE, file), 'utf8');
}

/** A source of the application as the fixture's variant `name` holds it: `v2`, `inline`, `aliases`. */
export async function variantSource(name: string, file: string): Promise<string> {
  return readFile(path.join(VARIANTS, name, 'src', file), 'utf8');
}

/** `text` with `from`, which must occur in it exactly once, replaced by `to`. */
export function variant(text: string, from: string, to: string): string {
  const [before = '', after, ...more] = text.split(from);
  if (after === undefined || more.length > 0) {
    throw new Error(`The source holds ${JSON.stringify(from)} other than exactly once.`);
  }
  return `${before}${to}${after}`;
}

/**
 * The application compiled, shells judged where the suite names one (`suiteNamesShells`) — at the
 * directories `at` names in place of its own, where a suite compiles it through another path (a
 * link to it), which is judged as its own path is. Where `REACTIVE_BOUNDARY_CORPUS` names a
 * directory, what the suite wrote into a copy of no variant is gathered there with what the compile
 * made of it (`support/boundary-harvest.ts`).
 */
export function compiledApp(
  app: Application,
  api: API,
  at: Partial<Record<'appDir' | 'outDir' | 'srcDir', string>> = {},
): Compiled {
  const out = at.outDir ?? app.out;
  const compiled = compileApp({
    api,
    appDir: at.appDir ?? app.appDir,
    outDir: out,
    shells: suiteNamesShells(),
    srcDir: at.srcDir ?? app.src,
  });
  const directory = process.env[HARVEST];
  const files = CHANGED.get(app);
  if (directory !== undefined && files !== undefined) harvest(directory, files, { compiled, out });
  return compiled;
}

/** Whether each suite names a shell, by its path. */
const NAMING = new Map<string, boolean>();

/**
 * Whether the suite under way reads what a compile judges of shells, as any that reads it names it.
 * The judgement is a third of a compile, and the rows of most suites read nothing of it: they run
 * past what a CI run allows otherwise.
 */
function suiteNamesShells(): boolean {
  const { testPath } = expect.getState();
  if (testPath === undefined) {
    return true;
  }
  let names = NAMING.get(testPath);
  if (names === undefined) {
    names = /shell/iu.test(readFileSync(testPath, 'utf8'));
    NAMING.set(testPath, names);
  }
  return names;
}

/** The text the compile wrote at `file`, a path in the output directory. */
export function output(compiled: Compiled, app: Application, file: string): string {
  const text = compiled.outputs.get(path.join(app.out, file));
  if (text === undefined) {
    throw new Error(`The compile wrote no ${file}: ${[...compiled.outputs.keys()].join(', ')}`);
  }
  return text;
}

/** Where `marker` first starts in `text`, as a refusal names a place: one-based. */
export function positionOf(text: string, marker: string): { line: number; column: number } {
  const index = text.indexOf(marker);
  if (index === -1) {
    throw new Error(`The source does not hold ${JSON.stringify(marker)}.`);
  }
  const lines = text.slice(0, index).split('\n');
  return { column: (lines.at(-1)?.length ?? 0) + 1, line: lines.length };
}

/** The one refusal of a compile; it fails where the compile refused nothing, or more. */
export function refusalOf(compiled: Compiled): ReactiveCompileError {
  const [refusal, ...more] = compiled.refusals;
  if (refusal === undefined || more.length > 0) {
    throw new Error(
      `The compile refused ${String(compiled.refusals.length)} things: ${compiled.refusals.map((each) => each.message).join('\n')}`,
    );
  }
  return refusal;
}

/** Runs `script`, an ES module, in a Node of its own, from `cwd`. */
export function node(script: string, cwd: string): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, ['--input-type=module', '--eval', script], { cwd, encoding: 'utf8' });
}

/** The compiler's command line, run as a person runs it. */
export function cli(...args: readonly string[]): SpawnSyncReturns<string> {
  const entry = path.join(PACKAGE, 'src/compiler/cli.ts');
  const sourceArgument = args[0];
  const cache =
    sourceArgument !== undefined && path.isAbsolute(sourceArgument)
      ? path.join(path.dirname(sourceArgument), '.node-compile-cache')
      : undefined;
  const env =
    cache === undefined
      ? process.env
      : { ...process.env, NODE_COMPILE_CACHE: process.env['NODE_COMPILE_CACHE'] ?? cache };
  return spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', env });
}

/** The application's type check of what the compile wrote, as `tsc` makes it. */
export function typeCheck(app: Application): SpawnSyncReturns<string> {
  const tsc = path.join(PACKAGE, 'node_modules/typescript/bin/tsc');
  return spawnSync(process.execPath, [tsc, '--noEmit', '-p', app.root], { encoding: 'utf8' });
}
