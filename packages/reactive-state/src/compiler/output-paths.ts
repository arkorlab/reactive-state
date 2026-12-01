import { lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

import { isGeneratedFile } from './app-route.ts';
import { ReactiveCompileError } from './errors.ts';

/** The inode value where the filesystem supplies no file identity. */
const UNKNOWN_INODE = 0n;

/** Whether a path names the given directory, including another spelling on the same volume. */
export function directoryMatcher(directory: string): (candidate: string) => boolean {
  const target = statSync(directory, { bigint: true, throwIfNoEntry: false });
  if (target?.isDirectory() !== true || target.ino === UNKNOWN_INODE) {
    return (candidate) => candidate === directory;
  }
  return (candidate) => {
    if (candidate === directory) return true;
    const entry = statSync(candidate, { bigint: true, throwIfNoEntry: false });
    return entry?.dev === target.dev && entry.ino === target.ino;
  };
}

/** Whether `directory` or any of its ancestors is the directory `matches` recognizes. */
export function containsDirectory(
  matches: (candidate: string) => boolean,
  directory: string,
): boolean {
  for (let here = directory; ; here = path.dirname(here)) {
    if (matches(here)) return true;
    if (path.dirname(here) === here) return false;
  }
}

/** `location` by the real path of its nearest existing ancestor and the path below it. */
export function realLocation(location: string): string {
  const rest: string[] = [];
  for (let at = path.resolve(location); ; at = path.dirname(at)) {
    try {
      return path.join(realpathSync(at), ...rest);
    } catch {
      if (path.dirname(at) === at) return path.resolve(location);
      rest.unshift(path.basename(at));
    }
  }
}

/** A stub may use the output root through a link, and stays inside the directory it names. */
export function operationOutputCheck(outDir: string): (file: string, sourceName: string) => void {
  const matches = directoryMatcher(realLocation(outDir));
  return (file, sourceName) => {
    const inside = containsDirectory(matches, realLocation(path.dirname(file)));
    if (
      inside &&
      (lstatSync(file, { throwIfNoEntry: false }) === undefined || isGeneratedFile(file))
    ) {
      return;
    }
    const reason = inside
      ? 'would replace an existing file, directory or link that the compile does not own'
      : 'would be written outside the output directory';
    throw new ReactiveCompileError(
      `The operation stub for \`${sourceName}\` ${reason}. Choose a dedicated output directory.`,
      { fileName: sourceName, position: { character: 0, line: 0 } },
    );
  };
}
