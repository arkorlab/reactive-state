import { existsSync, type FSWatcher, watch } from 'node:fs';
import path from 'node:path';

import { NOT_SOURCES, type ProjectLayout } from '../next/compile-on-build.ts';

/**
 * What `reactive dev` follows of an application: the components, and what the authority reads as it
 * starts. Directories by themselves, as a recursive watch of the root would walk `node_modules`, past
 * what Linux allows a user.
 */

/** Where Drizzle's migrations are, from the application's root. */
export const MIGRATIONS = 'drizzle';
/** The application's first records, from its components' directory. */
export const SEED = 'seed.ts';
/**
 * The files of the root the authority's start reads of: the config and `.env`, as `next dev` reads
 * them again, and `tsconfig.json`, whose paths it resolves the application's imports by
 * (`registerPaths`) — that file alone, of no build's `tsconfig.tsbuildinfo` beside it.
 */
const ROOT_FILES = /^(?:next\.config\.|\.env|tsconfig\.json$)/u;

/**
 * The folders of the root that hold no source and are written all the while the application runs:
 * where the components are the root's own (`src: '.'`), the authority's state and PGlite's files, the
 * installs', Next.js's cache and git's are among what a recursive watch of it hears.
 */
const WRITTEN = new Set([...NOT_SOURCES, '.data']);

/** What a change asks: a compile, or to start again what was read as it started. */
export type Change = 'compile' | 'start';

/** `node:fs`'s `watch`, as it is called here. */
type Watch = (
  directory: string,
  options: { readonly recursive: boolean },
  listener: (event: string, name: string | null) => void,
) => FSWatcher;

/** Says that the system refused to watch `directory`: a change there waits for a restart. */
function refused(say: (line: string) => void, directory: string, error: unknown): void {
  say(
    `[watch] ${directory}: ${String(error)}. A change there takes a restart of \`reactive dev\`.`,
  );
}

/**
 * Tells `told` of each change of what `layout` holds, and answers what ends that. What the system
 * refuses to watch, as of too many files, is said: the rest runs on, and a change there waits for a
 * restart.
 */
export function followChanges(
  layout: ProjectLayout,
  told: (change: Change) => void,
  say: (line: string) => void,
  watching: Watch = watch,
): () => void {
  // Each watch by itself, not by its directory: the components may be the root's own (`src: '.'`),
  // which a watch of the root's files besides would else take the place of in the list, and leave
  // open as the command ends.
  const watchers: FSWatcher[] = [];
  const follow = (
    directory: string,
    recursive: boolean,
    listener: (event: string, name: string | null) => void,
  ): FSWatcher | undefined => {
    try {
      const watcher = watching(directory, { recursive }, listener);
      watcher.on('error', (error) => {
        refused(say, directory, error);
      });
      watchers.push(watcher);
      return watcher;
    } catch (error) {
      refused(say, directory, error);
      return undefined;
    }
  };
  // A watch is of a folder as it was made: one replaced (deleted and made again, or moved over)
  // hears nothing of the one that took its place. So a folder that is a child of the root is
  // followed anew each time the root says its name changed, the watch of what went let go of.
  const replaceable = new Map<string, { again: () => void; change: Change }>();
  const keep = (
    directory: string,
    change: Change,
    listener: (event: string, name: string | null) => void,
    optional = false,
  ): void => {
    let held: FSWatcher | undefined;
    const again = (): void => {
      if (held !== undefined) {
        held.close();
        watchers.splice(watchers.indexOf(held), 1);
        held = undefined;
      }
      if (!optional || existsSync(directory)) held = follow(directory, true, listener);
    };
    if (path.dirname(directory) === layout.projectDir) {
      replaceable.set(path.basename(directory), { again, change });
    }
    again();
  };
  const writtenTo = layout.outDir === layout.srcDir ? undefined : layout.outDir;
  keep(layout.srcDir, 'compile', (_event, name) => {
    if (name !== null) {
      const file = path.join(layout.srcDir, name);
      // What the compile and the application write, not what is written of them.
      if (WRITTEN.has(name.split(path.sep)[0] ?? '')) return;
      if (writtenTo !== undefined && within(writtenTo, file)) return;
    }
    // No compile reads the seed, which the authority's start alone runs.
    told(name === SEED ? 'start' : 'compile');
  });
  if (!within(layout.srcDir, layout.appDir)) {
    keep(
      layout.appDir,
      'compile',
      () => {
        told('compile');
      },
      true,
    );
  }
  keep(
    path.join(layout.projectDir, MIGRATIONS),
    'start',
    () => {
      told('start');
    },
    true,
  );
  follow(layout.projectDir, false, (_event, name) => {
    const replaced = name === null ? undefined : replaceable.get(name);
    if (replaced !== undefined) {
      replaced.again();
      told(replaced.change);
    } else if (name !== null && ROOT_FILES.test(name)) {
      told('start');
    }
  });
  return () => {
    for (const watcher of watchers) watcher.close();
  };
}

/**
 * Whether `file` is `directory` or under it: not where the way from one to the other goes up a
 * folder (`..` whole, not a name that begins with the two dots), nor where it is absolute, as it is
 * between two drives of Windows.
 */
function within(directory: string, file: string): boolean {
  const relative = path.relative(directory, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * The files of `reads`, the paths from the root that a compile recorded of what it read, that
 * `followChanges` leaves unwatched: a module an alias leads to, in the root outside the components'
 * directory and the app's, or beside the root, as a workspace's package. A file of the root the
 * start reads (`ROOT_FILES`) is watched there, and one of `node_modules` is an install's.
 */
export function outsideOf(layout: ProjectLayout, reads: Iterable<string>): string[] {
  const files: string[] = [];
  for (const read of reads) {
    const file = path.resolve(layout.projectDir, read);
    const root = path.dirname(file) === layout.projectDir && ROOT_FILES.test(path.basename(file));
    const held = within(layout.srcDir, file) || within(layout.appDir, file);
    if (!root && !held && !file.split(path.sep).includes('node_modules')) files.push(file);
  }
  return files.toSorted((left, right) => left.localeCompare(right));
}

/**
 * Tells `told` of each change of one of `files`, by a watch of the directory of each, which no other
 * file of it is told of, and answers what ends that: a module of another package or of the root's
 * own folders is not under the trees `followChanges` watches. What the system refuses to watch is
 * said, as there.
 */
export function followFiles(
  files: readonly string[],
  told: () => void,
  say: (line: string) => void,
  watching: Watch = watch,
): () => void {
  const names = new Map<string, Set<string>>();
  for (const file of files) {
    const directory = path.dirname(file);
    names.set(directory, (names.get(directory) ?? new Set<string>()).add(path.basename(file)));
  }
  const watchers: FSWatcher[] = [];
  for (const [directory, held] of names) {
    try {
      const watcher = watching(directory, { recursive: false }, (_event, name) => {
        if (name === null || held.has(name)) told();
      });
      watcher.on('error', (error) => {
        refused(say, directory, error);
      });
      watchers.push(watcher);
    } catch (error) {
      refused(say, directory, error);
    }
  }
  return () => {
    for (const watcher of watchers) watcher.close();
  };
}
