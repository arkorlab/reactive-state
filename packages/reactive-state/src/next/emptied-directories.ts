/* eslint-disable security/detect-non-literal-fs-filename -- a build's compile takes away where the application's build says, as `./compile-on-build.ts` does */
import { readdirSync, rmdirSync } from 'node:fs';
import path from 'node:path';

/**
 * The directories the compile a build runs (`./compile-on-build.ts`) takes away with the route it
 * wrote into an `app` directory the application's pages moved away from, at build time: those its
 * own files leave empty, and those the pages left empty.
 */

/** Takes away `directory`, and each directory above it up to `top`, while each is empty. */
export function removeEmpty(directory: string, top: string): void {
  for (let current = directory; ; current = path.dirname(current)) {
    try {
      rmdirSync(current);
    } catch {
      // Something is left in it, or it is gone already.
      return;
    }
    if (current === top) {
      return;
    }
  }
}

/**
 * Takes away the directories under `top`, and `top` with them, where no file is left under it: the
 * folders an application's pages left empty as they moved away. A link is no directory of its own.
 */
export function removeHollow(top: string): void {
  try {
    const entries = readdirSync(top, { recursive: true, withFileTypes: true });
    if (entries.every((entry) => entry.isDirectory())) {
      // Listed from the top down: taken away from the bottom up.
      for (const entry of entries.toReversed()) {
        rmdirSync(path.join(entry.parentPath, entry.name));
      }
      rmdirSync(top);
    }
  } catch {
    // Gone already, or something was put into one meanwhile: what is left stays.
  }
}
