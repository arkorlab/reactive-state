import { mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { GENERATED } from './app-route.ts';
import { isPropertyBuildText, PROPERTY_BUILD_FILE } from './property-build-record.ts';
import { byCodeUnits } from './splice.ts';
import { viewFilesHold, viewFilesOf } from './view-files.ts';

/** One file a compile writes, and whether what is on disk was already what it would write. */
export interface Output {
  readonly path: string;
  /** `true` where the file was what the compile writes; `false` where it was not, or is to be removed. */
  readonly current: boolean;
  /** Whether it is a file a compile wrote before that this one does not, which a write removes. */
  readonly leftover: boolean;
}

export interface WriteOptions {
  /** Compare with what is on disk and write nothing. */
  readonly check?: boolean;
}

/**
 * Writes `outputs`, or with `check`, says which of them are stale. A file the compile wrote into
 * `outDir` before — one that opens as what it writes does — that it no longer writes is stale too,
 * and a write removes it, and the directories it leaves empty, before it writes anything: where the
 * file system keeps no case (macOS, Windows), a file of a name that differs from an output's in
 * case alone is that output's, and a write over it would update it in place under the old spelling,
 * after which it would be taken for what the compile no longer writes and removed; removed first,
 * the output is written afresh, under its own spelling. A check removes nothing, and takes the old
 * spelling for stale, which it is: it is not the name the compile writes.
 */
export function writeOutputs(
  outputs: ReadonlyMap<string, string>,
  outDir: string,
  options: WriteOptions = {},
): readonly Output[] {
  const check = options.check === true;
  const root = path.resolve(outDir);
  if (!viewFilesHold(root, viewFilesOf(outputs))) {
    throw new Error(
      'A client view output path changed after compilation; compile the application again before writing.',
    );
  }
  const leftovers = generatedFiles(root).filter((file) => !outputs.has(file));
  if (!check) {
    for (const file of leftovers) {
      rmSync(file);
      removeEmptyDirectories(path.dirname(file), root);
    }
  }
  const written = [...outputs].map(([file, text]): Output => {
    const current = readIfPresent(file) === text;
    if (!current && !check) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    return { current, leftover: false, path: file };
  });
  return [...written, ...leftovers.map((file) => ({ current: false, leftover: true, path: file }))];
}

/** Removes `directory`, and each directory above it below `root`, while it is empty. */
function removeEmptyDirectories(directory: string, root: string): void {
  for (
    let each = directory;
    each !== root && each.startsWith(`${root}${path.sep}`);
    each = path.dirname(each)
  ) {
    try {
      rmdirSync(each);
    } catch {
      // One that is not empty holds what is not the compile's: it stays, and so does what it is in.
      return;
    }
  }
}

/** The files under `directory` that a compile wrote: none where there is no `directory`. */
function generatedFiles(directory: string): readonly string[] {
  let entries;
  try {
    entries = readdirSync(directory, { recursive: true, withFileTypes: true });
  } catch (error) {
    // Only a directory that is not there holds none; one that cannot be read may hold stale files.
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  // The record of what a build's roots read is JSON, of no header: the compile's by how it opens.
  const record = path.join(directory, PROPERTY_BUILD_FILE);
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => {
      const text = readIfPresent(file);
      return file === record ? isPropertyBuildText(text) : text?.startsWith(GENERATED) === true;
    })
    .toSorted(byCodeUnits);
}

function readIfPresent(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}
