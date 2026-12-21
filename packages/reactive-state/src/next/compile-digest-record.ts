import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  isModuleResolutions,
  type ModuleResolution,
  moduleResolutionsHold,
} from '../compiler/module-resolutions.ts';
import { isViewFiles, viewFilesHold } from '../compiler/view-files.ts';
import type { ProjectLayout } from './compile-on-build.ts';
import { writeWhole } from './write-whole.ts';

/** The digest record in the compile's output directory. */
export const DIGEST_FILE = '.input-digest';

/** Where a record is read: the application's root, which its paths are from, and the outputs'. */
type RecordLayout = Pick<ProjectLayout, 'outDir' | 'projectDir'>;

/**
 * What the digest file holds: the inputs' digest, each file written, and each file the compile
 * read, by its digest.
 */
export interface DigestRecord {
  /** Digest through the application inputs, before adding the compiler sources. */
  readonly applicationInputs?: string;
  readonly inputs: string;
  /** Each file the compile wrote, by its path from the application's root. */
  readonly outputs: Readonly<Record<string, string>>;
  /**
   * Each file the compile read, by its path from the application's root — one outside it as well,
   * where an alias leads, and the configurations of its aliases — with the digest of what it read.
   */
  readonly reads: Readonly<Record<string, string>>;
  /** Original resolver decisions, with file paths relative to the project root. */
  readonly resolutions: readonly ModuleResolution[];
  /** Whether each optional client view's import was already occupied by application files. */
  readonly viewFiles: Readonly<Record<string, boolean>>;
}

/** Whether `value` is an object of digests, by path. */
function isDigests(value: unknown): value is Readonly<Record<string, string>> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).every((digest) => typeof digest === 'string')
  );
}

function isDigestRecord(value: unknown): value is DigestRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { applicationInputs, inputs, outputs, reads, resolutions, viewFiles } = value as Partial<
    Record<string, unknown>
  >;
  return (
    (applicationInputs === undefined || typeof applicationInputs === 'string') &&
    typeof inputs === 'string' &&
    isDigests(outputs) &&
    isDigests(reads) &&
    isModuleResolutions(resolutions) &&
    isViewFiles(viewFiles)
  );
}

export function readDigest(file: string): DigestRecord | undefined {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- The build's digest is in its configured output directory.
    const record: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isDigestRecord(record) ? record : undefined;
  } catch {
    return undefined;
  }
}

/** Publish the digest record atomically under the build lock. */
export function writeDigest(file: string, record: DigestRecord): void {
  writeWhole(file, `${JSON.stringify(record, null, 2)}\n`);
}

export function sha256(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** `file`'s path from the application's root, its parts joined by `/`, as the digest file names it. */
export function recordedPath(layout: RecordLayout, file: string): string {
  return path.relative(layout.projectDir, file).split(path.sep).join('/');
}

/**
 * `files`, each by its path from the application's root, with the digest of its text: the text a
 * compile wrote or read, not the file as it is now, so that one changed since holds no more.
 */
export function digestsOf(
  layout: RecordLayout,
  files: Iterable<readonly [string, string]>,
): Record<string, string> {
  return Object.fromEntries(
    [...files].map(([file, text]) => [recordedPath(layout, file), sha256(text)]),
  );
}

/**
 * Whether each of `digests`, by its path from the application's root, is still of its file: of its
 * text, as the compile reads it.
 */
function holds(layout: RecordLayout, digests: Readonly<Record<string, string>>): boolean {
  return Object.entries(digests).every(([relative, digest]) => {
    try {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- Recheck each output or dependency recorded by the build.
      return sha256(readFileSync(path.resolve(layout.projectDir, relative), 'utf8')) === digest;
    } catch {
      return false;
    }
  });
}

/** The latest record if its full inputs, outputs and dependencies still match the files on disk. */
export function currentRecord(layout: RecordLayout, inputs: string): DigestRecord | undefined {
  const record = readDigest(path.join(layout.outDir, DIGEST_FILE));
  if (
    record?.inputs === inputs &&
    holds(layout, record.outputs) &&
    holds(layout, record.reads) &&
    moduleResolutionsHold(layout.projectDir, record.resolutions) &&
    viewFilesHold(layout.outDir, record.viewFiles)
  ) {
    return record;
  }
  return undefined;
}

/** A missing checkpoint leaves the full digest to decide whether the build is current. */
export function applicationChanged(record: DigestRecord, applicationInputs: string): boolean {
  return record.applicationInputs !== undefined && record.applicationInputs !== applicationInputs;
}
