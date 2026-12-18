import { existsSync, type FSWatcher, readdirSync, realpathSync, statSync, watch } from 'node:fs';
import path from 'node:path';

import { pagesDirOf } from '../compiler/pages-routes.ts';
import type { ProjectLayout } from '../next/compile-on-build.ts';
import { isWithin as within, NOT_SOURCES } from '../next/input-roots.ts';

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
  const watchers = new Set<FSWatcher>();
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
      watchers.add(watcher);
      return watcher;
    } catch (error) {
      refused(say, directory, error);
      return undefined;
    }
  };
  const stop = (watcher: FSWatcher): void => {
    watcher.close();
    watchers.delete(watcher);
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
        stop(held);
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
  const rootSources = layout.srcDir === layout.projectDir;
  const routeDirs = [layout.appDir, pagesDirOf(layout.appDir)];
  const ignored = (name: string): boolean => {
    const file = path.join(layout.srcDir, name);
    if (writtenTo !== undefined && within(writtenTo, file)) return true;
    return (
      WRITTEN.has(name.split(path.sep)[0] ?? '') && routeDirs.every((dir) => !within(dir, file))
    );
  };
  const source = (name: string | null): void => {
    if (name === null || !ignored(name)) told(name === SEED ? 'start' : 'compile');
  };
  // Watch the root shallowly and attach recursive watches only to its source directories.
  const sourceDirs = new Map<string, FSWatcher>();
  const rootChild = (name: string): void => {
    if (name === MIGRATIONS || ignored(name)) return;
    const held = sourceDirs.get(name);
    if (held !== undefined) {
      stop(held);
      sourceDirs.delete(name);
    }
    let directory;
    try {
      directory = realpathSync(path.join(layout.projectDir, name));
      if (!statSync(directory).isDirectory() || within(directory, layout.projectDir)) return;
    } catch {
      // The source was removed or is a dangling or circular link.
      return;
    }
    const watcher = follow(directory, true, (_event, child) => {
      source(child === null ? name : path.join(name, child));
    });
    if (watcher !== undefined) sourceDirs.set(name, watcher);
  };
  const scanRoot = (): void => {
    // Without a filename the old inode could be any source directory, including one now absent.
    for (const watcher of sourceDirs.values()) stop(watcher);
    sourceDirs.clear();
    const entries = readdirSync(layout.projectDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() || entry.isSymbolicLink()) rootChild(entry.name);
    }
  };
  if (!rootSources) {
    keep(layout.srcDir, 'compile', (_event, name) => {
      source(name);
    });
  }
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
  follow(layout.projectDir, false, (event, name) => {
    if (event === 'rename' && name === null) {
      // Any of the source, migration, and configuration entries may have been replaced.
      for (const held of replaceable.values()) held.again();
      if (rootSources) scanRoot();
      told('start');
      return;
    }
    const replaced = name === null ? undefined : replaceable.get(name);
    if (replaced !== undefined) {
      replaced.again();
      told(replaced.change);
    } else if (name !== null && ROOT_FILES.test(name)) {
      told('start');
    } else if (rootSources) {
      if (event === 'rename' && name !== null) rootChild(name);
      source(name);
    }
  });
  if (rootSources) scanRoot();
  return () => {
    for (const watcher of watchers) watcher.close();
  };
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
  const children = new Map<string, Set<string>>();
  for (const directory of names.keys()) {
    const parent = path.dirname(directory);
    if (parent !== directory) {
      children.set(
        parent,
        (children.get(parent) ?? new Set<string>()).add(path.basename(directory)),
      );
    }
  }
  const watchers = new Map<string, FSWatcher>();
  const listen = (directory: string): void => {
    watchers.get(directory)?.close();
    watchers.delete(directory);
    try {
      const watcher = watching(directory, { recursive: false }, (event, name) => {
        const folders = children.get(directory);
        if (event === 'rename' && folders !== undefined && (name === null || folders.has(name))) {
          // An atomic replacement leaves a watch attached to the former inode. Its parent stays put.
          const replaced = name === null ? folders : [name];
          for (const child of replaced) listen(path.join(directory, child));
          told();
        } else if (name === null || names.get(directory)?.has(name) === true) {
          told();
        }
      });
      watcher.on('error', (error) => {
        refused(say, directory, error);
      });
      watchers.set(directory, watcher);
    } catch (error) {
      refused(say, directory, error);
    }
  };
  const directories = new Set(names.keys());
  for (const parent of children.keys()) directories.add(parent);
  for (const directory of directories) listen(directory);
  return () => {
    for (const watcher of watchers.values()) watcher.close();
  };
}
