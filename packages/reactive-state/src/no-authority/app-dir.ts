import { type Dirent, existsSync, readdirSync, realpathSync, type Stats, statSync } from 'node:fs';
import path from 'node:path';

import { CompileFailureError } from '../next/compile-failure.ts';

/**
 * The application's `app` directory as the App Router finds it, of a build that runs no authority
 * and is told of none — by `compileNoAuthorityProject`'s default, and by the compiler's command line
 * of no `--app` — so that what only the authority runs there is refused where the router reads it.
 */

/** What `file`, a link, links to; nothing of a link to nothing. */
function linked(file: string): Stats | undefined {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- An entry of the application's root, which its bundler's plugin names.
    return statSync(file);
  } catch {
    return undefined;
  }
}

/**
 * The entries of `directory`, read once by its own path: none of one read already, nor of one that
 * cannot be read, which the App Router's walk passes over too (`route-scan.ts`).
 */
function entriesOnce(directory: string, seen: Set<string>): Dirent[] | undefined {
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A directory of the application's root, which its bundler's plugin names.
    const real = realpathSync(directory);
    if (seen.has(real)) return undefined;
    seen.add(real);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- A directory of the application's root, which its bundler's plugin names.
    return readdirSync(directory, { withFileTypes: true });
  } catch {
    return undefined;
  }
}

/**
 * Whether `directory` holds anything but directories, at any depth: through a link to a directory
 * too, which the App Router's walk follows (`route-scan.ts`), each directory read once by its own
 * path; a link to nothing holds nothing, and a directory that cannot be read is passed over. A
 * `directory` that cannot be read itself is taken to hold one: it is no hollow the compile can tell.
 */
function holdsFile(directory: string): boolean {
  const seen = new Set<string>();
  const pending = [directory];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const entries = entriesOnce(next, seen);
    if (entries === undefined) {
      if (next === directory) return true;
      continue;
    }
    for (const entry of entries) {
      const file = path.join(next, entry.name);
      const kind = entry.isSymbolicLink() ? linked(file) : entry;
      if (kind?.isDirectory() === true) pending.push(file);
      else if (kind !== undefined) return true;
    }
  }
  return false;
}

/**
 * The application's `app` directory as the App Router finds it — `app` in its root over `src/app`,
 * wherever either is there, whatever it holds — of a framework that follows its conventions
 * (vinext); none where neither is there. A directory of nothing but what a compile wrote is the
 * router's all the same: no build that runs no authority takes it away, as Next.js's build of the
 * authority does (`removeStaleRoutes`), so the route an earlier build of the authority left there is
 * refused where the router reads it (`refuseAuthorityFiles`). And a root `app` of no file beside
 * `src/app` — what deleting that route leaves — is refused: the router would read it, and find none
 * of the pages of `src/app`; so is a root `app` that is no directory, which the router finds by its
 * existence alone, as it finds a directory. The refusal says it read `app`, which its repair deletes.
 */
export function foundAppDir(projectDir: string, srcDir: string): string | undefined {
  const root = path.join(projectDir, 'app');
  const nested = path.join(projectDir, 'src', 'app');
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- The application's own root, which its bundler's plugin names.
  if (!existsSync(root)) return existsSync(nested) ? nested : undefined;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- The application's own root, which its bundler's plugin names.
  if (!existsSync(nested)) return root;
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- The application's own root, which its bundler's plugin names.
  const directory = statSync(root).isDirectory();
  if (directory && holdsFile(root)) return root;
  const named = path.relative(srcDir, root).split(path.sep).join('/');
  const what = directory
    ? '`app` holds no file, and the App Router reads it'
    : '`app` is no directory, and the App Router takes it';
  const repair = directory ? 'Delete it.' : 'Rename it, or delete it.';
  throw new CompileFailureError(
    `@arkorlab/reactive-state refused to compile the components under ${srcDir}:\n${named}:1:1: ${what} over \`src/app\`, where it is there: it would find none of the pages of \`src/app\`. ${repair}`,
    { inputs: { reads: [root], resolutions: [] } },
  );
}
