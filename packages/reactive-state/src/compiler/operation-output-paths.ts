import { type BigIntStats, lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

import { isGeneratedFile } from './app-route.ts';
import { ReactiveCompileError } from './errors.ts';

/**
 * The physical output paths used by source discovery and operation stub placement. Discovery
 * skips the output directory by identity, and stubs stay inside the directory it names, even
 * where links or another spelling lead to that directory. (`output-paths.ts` holds the import
 * stems of the outputs, which is another matter.)
 */

/** The operation stub's generated code before any application imports or functions. */
export const OPERATION_STUB_PROLOGUE =
  "'use server';\n\nimport { operate } from '@arkorlab/reactive-state/next';";

/** The inode value where the filesystem supplies no file identity. */
const UNKNOWN_INODE = 0n;

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

/** A file blocking an output path is a compiler refusal at that output's source. */
function outputPathError(error: unknown, fileName: string, subject: string): never {
  if (!hasCode(error, 'ENOTDIR')) throw error;
  throw new ReactiveCompileError(
    `${subject} has a parent path that is not a directory. Choose a dedicated output directory.`,
    { cause: error, fileName, position: { character: 0, line: 0 } },
  );
}

/** Whether a path names the output directory, including another spelling on the same volume. */
export function directoryMatcher(directory: string): (candidate: string) => boolean {
  let target: BigIntStats | undefined;
  try {
    target = statSync(directory, { bigint: true });
  } catch (error) {
    if (!hasCode(error, 'ENOENT')) outputPathError(error, '--out', 'The output directory');
  }
  if (target !== undefined && !target.isDirectory()) {
    throw new ReactiveCompileError(
      'The output path is occupied by an existing file or similar entry. Choose a dedicated output directory.',
      { fileName: '--out', position: { character: 0, line: 0 } },
    );
  }
  if (target === undefined || target.ino === UNKNOWN_INODE) {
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
    const subject = `The operation stub for \`${sourceName}\``;
    let inside: boolean;
    try {
      inside = containsDirectory(matches, realLocation(path.dirname(file)));
      if (
        inside &&
        (lstatSync(file, { throwIfNoEntry: false }) === undefined || isGeneratedFile(file))
      ) {
        return;
      }
    } catch (error) {
      outputPathError(error, sourceName, subject);
    }
    const reason = inside
      ? 'would replace an existing file, directory or link that the compile does not own'
      : 'would be written outside the output directory';
    throw new ReactiveCompileError(`${subject} ${reason}. Choose a dedicated output directory.`, {
      fileName: sourceName,
      position: { character: 0, line: 0 },
    });
  };
}
