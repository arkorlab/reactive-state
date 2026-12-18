import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * The build's id a bundler's plugin gives the server's bundle of a build that runs no authority,
 * once it checked the build: the runtime's
 * reading of the build is written a stand-in of a build's length that no build is (`PENDING`), and
 * the id is written in its place, of the same length, so the bundle's source maps hold — and taken
 * back from each place it was written at, and from no root of the same file, which reads it too.
 */

/** What stands for the build's id in the server's bundle until the build is checked: no build's. */
export const PENDING = 'b_@reactive-state:pend';

/** The bundle's code an environment writes, which the plugin gives the build's id. */
const BUNDLE = /\.[cm]?js$/u;

/** The compressed copies of a file a plugin of the build writes beside it, which keep the stand-in. */
const COMPRESSED = ['.br', '.gz', '.zst'] as const;

/** Each offset `part` is at in `text`, of each occurrence of it that overlaps no earlier one. */
function offsetsOf(text: string, part: string): number[] {
  const offsets: number[] = [];
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + part.length)) {
    offsets.push(at);
  }
  return offsets;
}

/** `text` of `to` written at each offset of `offsets`, over a text of its length. */
function writtenAt(text: string, offsets: readonly number[], to: string): string {
  let written = '';
  let last = 0;
  for (const at of offsets) {
    written += `${text.slice(last, at)}${to}`;
    last = at + to.length;
  }
  return `${written}${text.slice(last)}`;
}

/**
 * Writes `to` in place of `from`, a text of its length, in each file of `files`, the server's
 * bundles', but a file a compressed copy of is beside, which keeps it: each offset it wrote it at,
 * by file.
 */
export function rewritten(
  files: ReadonlySet<string>,
  from: string,
  to: string,
): Map<string, readonly number[]> {
  const wrote = new Map<string, readonly number[]>();
  if (from.length !== to.length) return wrote;
  for (const file of files) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file of the server's bundle the build wrote.
    if (!BUNDLE.test(file) || !existsSync(file)) continue;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file of the server's bundle the build wrote.
    const text = readFileSync(file, 'utf8');
    const offsets = offsetsOf(text, from);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A compressed copy beside a file of the bundle.
    if (offsets.length === 0 || COMPRESSED.some((suffix) => existsSync(`${file}${suffix}`)))
      continue;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file of the server's bundle the build wrote.
    writeFileSync(file, writtenAt(text, offsets, to));
    wrote.set(file, offsets);
  }
  return wrote;
}

/**
 * Writes `to` back at each offset of `given` that `from` was written at, and nowhere else, as a
 * root of the same file reads `from` too: the first file whose text changed at one of them, as its
 * place is no longer known.
 */
export function writtenBack(
  given: ReadonlyMap<string, readonly number[]>,
  from: string,
  to: string,
): string | undefined {
  for (const [file, offsets] of given) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file of the server's bundle the build wrote.
    if (!existsSync(file)) continue;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file of the server's bundle the build wrote.
    const text = readFileSync(file, 'utf8');
    if (offsets.some((at) => text.slice(at, at + from.length) !== from)) return file;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file of the server's bundle the build wrote.
    writeFileSync(file, writtenAt(text, offsets, to));
  }
  return undefined;
}
