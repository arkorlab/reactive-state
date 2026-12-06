import path from 'node:path';

/**
 * Where a link of the Markdown leads in the built site. The pages are written to the same paths
 * they have under `docs/`, `.md` turned `.html` (`README.md` the folder's `index.html`), so a link
 * from one page to another stays relative and works from `file://` as from a server. A link out of
 * `docs/` leads to the repository's file on GitHub, and one with a scheme is left as it is.
 */

export const REPOSITORY = 'https://github.com/arkorlab/reactive-state';
export const RAW = 'https://raw.githubusercontent.com/arkorlab/reactive-state/main';

/** What a link of a page is, once resolved. */
export interface Resolved {
  /** The `href` the built page writes. */
  readonly href: string;
  /** The page it leads to, by its path under `docs/`, where it is one: for the checks of links. */
  readonly page?: string;
  readonly anchor?: string;
  /** The file of the repository it leads to on GitHub, where it is one: the checks look for it. */
  readonly repositoryFile?: string;
  readonly external: boolean;
}

/** The built file of a page: `guides/database.md` is `guides/database.html`. */
export function htmlPathOf(page: string): string {
  const directory = path.posix.dirname(page);
  const base = path.posix.basename(page, '.md');
  const file = base === 'README' ? 'index.html' : `${base}.html`;
  return directory === '.' ? file : `${directory}/${file}`;
}

/** The repository's path of a page under `docs/`. */
export function repositoryPathOf(page: string): string {
  return `docs/${page}`;
}

/** The URL of `page`'s Markdown on GitHub, for agents and for "Edit this page". */
export function editUrlOf(page: string): string {
  return `${REPOSITORY}/edit/main/${repositoryPathOf(page)}`;
}

export function rawUrlOf(page: string): string {
  return `${RAW}/${repositoryPathOf(page)}`;
}

/** The relative `href` from the built file of `from` to the built file of `to`. */
export function relativeHref(from: string, to: string): string {
  const relative = path.posix.relative(path.posix.dirname(htmlPathOf(from)), htmlPathOf(to));
  return relative === '' ? path.posix.basename(htmlPathOf(to)) : relative;
}

/** The relative `href` from the built file of `from` to a file of the site's root, `asset`. */
export function rootHref(from: string, asset: string): string {
  const up = path.posix.dirname(htmlPathOf(from));
  return up === '.' ? asset : `${path.posix.relative(up, '.')}/${asset}`;
}

function splitAnchor(target: string): { readonly file: string; readonly anchor?: string } {
  const at = target.indexOf('#');
  if (at === -1) return { file: target };
  return { file: target.slice(0, at), anchor: target.slice(at + 1) };
}

/** A link to a file of the repository outside `docs/`: its page on GitHub. */
function repositoryLink(file: string, anchor: string | undefined): Resolved {
  const kind = file.endsWith('/') ? 'tree' : 'blob';
  const suffix = anchor === undefined ? '' : `#${anchor}`;
  return {
    href: `${REPOSITORY}/${kind}/main/${file}${suffix}`,
    repositoryFile: file,
    external: true,
  };
}

/** Where `target`, a link written in `page`, leads in the built site. */
export function resolveLink(page: string, target: string): Resolved {
  if (/^[a-z][\d+.a-z-]*:/iu.test(target)) {
    return { href: target, external: true };
  }
  const { file, anchor } = splitAnchor(target);
  if (file === '') {
    return anchor === undefined
      ? { href: target, external: false }
      : { href: `#${anchor}`, page, anchor, external: false };
  }
  const inDocs = path.posix.normalize(path.posix.join(path.posix.dirname(page), file));
  if (inDocs.startsWith('../')) {
    return repositoryLink(path.posix.normalize(`docs/${inDocs}`), anchor);
  }
  if (!inDocs.endsWith('.md')) {
    return repositoryLink(`docs/${inDocs}`, anchor);
  }
  const href = relativeHref(page, inDocs) + (anchor === undefined ? '' : `#${anchor}`);
  return anchor === undefined
    ? { href, page: inDocs, external: false }
    : { href, page: inDocs, anchor, external: false };
}
