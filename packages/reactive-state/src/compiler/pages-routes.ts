import { type Dirent, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

import { PAGE_EXTENSIONS } from './page-extensions.ts';

/**
 * The routes of the Pages Router an application has beside its app directory — `pages`, beside
 * `app` (or `src/pages` beside `src/app`), as Next.js has the two — which Next.js serves alongside
 * the App Router's, an API route of `pages/api` among them: no route middleware of this package's is
 * ever around one. Each file of a page's extension is a route, Next.js's default extensions being
 * the only ones a build of the compile's is read with (`requirePageExtensions`), but the Pages
 * Router's own (`_app`, `_document`, `_error`), which serve none; an `index` is its directory's.
 */

/** A route of the Pages Router: its file, and its path as Next.js serves it, by its segments. */
export interface PagesRoute {
  readonly file: string;
  /** Its path's segments as Next.js names them: dynamic ones as written (`[id]`), none for `/`. */
  readonly segments: readonly string[];
}

/** The extensions a route of the Pages Router is written with, as files end in them. */
const EXTENSIONS: ReadonlySet<string> = new Set(
  PAGE_EXTENSIONS.map((extension) => `.${extension}`),
);

/** The Pages Router's own files, at the top of `pages`, which serve no route. */
const OWN_FILES: ReadonlySet<string> = new Set(['_app', '_document', '_error']);

/** The Pages Router's directory beside the app directory `appDir`. */
export function pagesDirOf(appDir: string): string {
  return path.join(path.dirname(appDir), 'pages');
}

/** A Pages Router file, including the framework's own documents which serve no route. */
interface PagesEntry extends PagesRoute {
  readonly own: boolean;
}

/**
 * Whether an entry reaches a file Next.js can run: a link to a file as well, but no dangling link
 * or link to a directory, even one whose name ends in a page extension.
 */
function isFile(entry: Dirent, file: string): boolean {
  if (!entry.isSymbolicLink()) {
    return entry.isFile();
  }
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Every Pages Router file beside the app directory `appDir`: none where it has none. */
function entriesOf(appDir: string): readonly PagesEntry[] {
  const directory = pagesDirOf(appDir);
  let entries;
  try {
    entries = readdirSync(directory, { recursive: true, withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry): PagesEntry[] => {
    const extension = path.extname(entry.name);
    if (!EXTENSIONS.has(extension)) {
      return [];
    }
    const file = path.join(entry.parentPath, entry.name);
    if (!isFile(entry, file)) {
      return [];
    }
    const named = path.relative(directory, file).slice(0, -extension.length).split(path.sep);
    return [
      {
        file,
        own: named.length === 1 && OWN_FILES.has(named[0] ?? ''),
        segments: named.at(-1) === 'index' ? named.slice(0, -1) : named,
      },
    ];
  });
}

/**
 * The files Next.js runs of the Pages Router: its routes, and its own `_app`, `_document` and
 * `_error`, which serve no route but render a document as well. Their writes may change a module
 * an App Router document reads, whichever request's path they run at. Imports start at the real
 * source of a linked entry; its route's path still follows the link's logical segments.
 */
export function pagesEntriesOf(appDir: string): readonly string[] {
  return entriesOf(appDir).map((entry) => realpathSync(entry.file));
}

/** The routes of the Pages Router beside the app directory `appDir`: none where it has none. */
export function pagesRoutesOf(appDir: string): readonly PagesRoute[] {
  return entriesOf(appDir).flatMap(({ file, own, segments }) => (own ? [] : [{ file, segments }]));
}
