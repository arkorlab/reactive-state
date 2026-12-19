import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

import { sha256 } from '../next/compile-digest-record.ts';

/**
 * What a bundler's plugin reads of a module its bundle holds, of a build whose roots select their
 * clients' props: the package whose directory holds it, the package a request names, and the
 * digest of what its file holds, as the bundler reads it.
 */

/** The digest of what `file` holds, as the bundler reads it of no plugin's `load`, if it can be read. */
export function sourceDigestOf(file: string): string | undefined {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file the compile read, which an environment loaded.
    return sha256(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** The digest of `content`, the bytes of a file. */
export function bytesDigestOf(content: Uint8Array): string {
  return createHash('sha256').update(content).digest('hex');
}

/** The digest of the bytes `file` holds, if it can be read. */
export function fileBytesDigestOf(file: string): string | undefined {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A file of the bundler's output.
    return bytesDigestOf(readFileSync(file));
  } catch {
    return undefined;
  }
}

/** The name of the package whose directory holds `file`, by its nearest `package.json`. */
export function packageOf(file: string): string | undefined {
  let directory = path.dirname(file);
  for (;;) {
    const manifest = path.join(directory, 'package.json');
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A directory of a module the bundler resolved.
    if (existsSync(manifest)) {
      try {
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- The manifest of a package the bundler resolved.
        const text = readFileSync(manifest, 'utf8');
        const { name } = JSON.parse(text) as { readonly name?: unknown };
        return typeof name === 'string' ? name : undefined;
      } catch {
        return undefined;
      }
    }
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

/** The package a bare request names: `react` of `react/jsx-runtime`, a scope's of a scoped one. */
export function packageNamed(request: string): string {
  const parts = request.split('/', 2);
  return request.startsWith('@') ? parts.join('/') : (parts[0] ?? request);
}

/** `file` by its real path, or as the platform writes it where it is not there. */
function realPathOf(file: string): string {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A module the bundler resolved.
    return realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

/** The package's own name, whose runtime a server's bundle holds. */
export const OWN_PACKAGE = packageOf(import.meta.filename);

/** The package's own sources, by their real path: the runtime's modules among them. */
const OWN_SOURCES = realPathOf(path.dirname(import.meta.dirname));

/** Whether `file` is of the package's own sources, of this copy: not another installed one's. */
export function isOwnSource(file: string): boolean {
  return realPathOf(file).startsWith(`${OWN_SOURCES}${path.sep}`);
}

/**
 * What `file`, the module a request of the runtime's, `request`, resolved to, refuses, if
 * anything: a module of another package, or of another copy of this one, which none of the checks
 * reads — they read this copy's own sources (`isOwnSource`).
 */
export function runtimeFileRefusal(file: string, request: string): string | undefined {
  const named = packageNamed(request);
  if (packageOf(file) !== named) return 'resolves to another package';
  return named !== OWN_PACKAGE || isOwnSource(file)
    ? undefined
    : 'resolves to another copy of the package, whose modules go unchecked';
}
