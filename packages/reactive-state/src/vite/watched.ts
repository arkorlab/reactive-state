import { existsSync } from 'node:fs';
import path from 'node:path';

import { isWithin } from '../next/input-roots.ts';
import { CompileFailureError, repairInputs } from './compile.ts';

/**
 * What Vite's plugin of a build that runs no authority watches in `vite dev`: the paths whose change
 * calls for another compile, in the form Vite's watcher reports them, and which of them Vite's
 * watcher must be told of, as they are outside its root.
 */

/** A path as Vite's watcher reports it: separated by `/`, whatever the platform's `separator`. */
export function slashed(file: string, separator: string = path.sep): string {
  return separator === '/' ? file : file.split(separator).join('/');
}

/**
 * The configuration the compile reads the JSX by, of Vite's root `root`, as Vite's watcher reports
 * it — the one `tsconfigPath` names, or else `tsconfig.json` and `jsconfig.json` — which is watched
 * whatever a compile came to: one that does not parse says nothing of what it read.
 */
export function configurationsOf(
  root: string,
  tsconfigPath: string | undefined,
): readonly string[] {
  const names = tsconfigPath === undefined ? ['tsconfig.json', 'jsconfig.json'] : [tsconfigPath];
  return names.map((name) => slashed(path.resolve(root, name)));
}

/**
 * Each path whose change calls for another compile after one that read `inputs`, or that `refusal`
 * refused — each file it read and each place its repair may write, beside what the compile before it
 * read (`previous`): a refusal that says nothing of what it read, a configuration's syntax, leaves
 * what was watched watched — as Vite's watcher reports each.
 */
export function watchedOf(
  outcome: { readonly inputs: readonly string[] } | { readonly refusal: Error },
  previous: ReadonlySet<string> = new Set(),
): ReadonlySet<string> {
  if ('inputs' in outcome) return new Set(outcome.inputs.map((file) => slashed(file)));
  const { refusal } = outcome;
  const paths = refusal instanceof CompileFailureError ? repairInputs(refusal.inputs) : [];
  const watched = new Set(previous);
  for (const file of paths) watched.add(slashed(file));
  return watched;
}

/**
 * Of `watched`, each path outside Vite's root `root`, but in no `node_modules`: what Vite's watcher,
 * which watches its root, is told of — the configuration a `tsconfig.json` extends, a module of a
 * package beside the application, a place a refusal's repair may write there.
 */
export function outsideOf(root: string, watched: ReadonlySet<string>): readonly string[] {
  return [...watched].filter(
    (file) => !isWithin(root, file) && !file.split('/').includes('node_modules'),
  );
}

/**
 * Of the sources `srcDir`, what Vite's watcher, which watches its root `root`, is told of: the
 * directory, whole, where the root does not hold it — a monorepo's package of components
 * (`src: '../shared/components'`) — so that a file added there or taken from there is a change it
 * reports, as one of sources inside the root is; none of sources the root holds.
 */
export function sourcesOutside(root: string, srcDir: string): readonly string[] {
  return isWithin(root, srcDir) ? [] : [slashed(srcDir)];
}

/**
 * Whether a change Vite's watcher reports of `file`, of the kind `event`, calls for another compile:
 * any change while a compile runs (`running`), which may read past it what the compile before it did
 * not — the compile queues one after it, which every call made meanwhile shares — of a path the last
 * compile `watched`, or of a file added to the sources `srcDir` or taken from them; never of what the
 * compile writes, in `outDir`.
 */
export function callsForCompile(
  dirs: { readonly srcDir: string; readonly outDir: string },
  watched: ReadonlySet<string>,
  change: { readonly file: string; readonly event: string; readonly running: boolean },
): boolean {
  const { file, event, running } = change;
  if (isWithin(dirs.outDir, file)) return false;
  if (running || watched.has(slashed(file))) return true;
  // A file added to the sources or taken from them: a component, a module the compile resolves anew.
  return event !== 'update' && isWithin(dirs.srcDir, file);
}

/** The nearest directory there is that holds `file`, which is not there; none past the root's. */
function nearestOf(file: string): string | undefined {
  let directory = path.dirname(file);
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- A directory of where the compile would read a module an import of the application's names.
  while (!existsSync(directory)) {
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
  return directory;
}

/**
 * What Vite's watcher is told of, of the paths `outside` its root `root`: each there is, and of each
 * there is not yet — a place a refusal's repair may write — the nearest directory there is that
 * holds it: Vite's watcher reports no creation of a path it was told of before it was there, but
 * each file and directory created in a directory it watches. Never a directory that holds the root,
 * which the watcher would walk whole, the root's own tree and all beside it.
 */
export function placesToWatch(root: string, outside: readonly string[]): readonly string[] {
  const places = new Set<string>();
  for (const file of outside) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file the compile read, or where it would read a module an import of the application's names.
    if (existsSync(file)) {
      places.add(file);
      continue;
    }
    const directory = nearestOf(file);
    if (directory !== undefined && !isWithin(directory, root)) places.add(directory);
  }
  return [...places];
}
