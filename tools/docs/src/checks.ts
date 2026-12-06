import { existsSync } from 'node:fs';
import path from 'node:path';

import type { Page } from './layout.ts';

/**
 * What a build checks before it writes: that each page the navigation names is there and each page
 * under `docs/` is in the navigation, and that each link leads somewhere — a page to a page that
 * exists and a heading it has, a link out of `docs/` to a file the repository holds.
 */

/** The pages under `docs/` the navigation leaves out, and the pages it names that are not there. */
export function missingFromNav(files: readonly string[], order: readonly string[]): string[] {
  const listed = new Set(order);
  const present = new Set(files);
  const problems: string[] = [];
  for (const file of files) {
    if (!listed.has(file)) problems.push(`docs/${file} is in no section of \`nav.ts\`.`);
  }
  for (const page of order) {
    if (!present.has(page)) problems.push(`\`nav.ts\` lists docs/${page}, which does not exist.`);
  }
  return problems;
}

/** Each link of `pages` that leads nowhere, as a line naming the page and the link. */
export function brokenLinks(pages: readonly Page[], repositoryRoot: string): string[] {
  const anchors = new Map(
    pages.map((page) => [page.path, new Set(page.rendered.headings.map((heading) => heading.id))]),
  );
  const problems: string[] = [];
  for (const page of pages) {
    for (const link of page.rendered.links) {
      const problem = problemOf(link, anchors, repositoryRoot);
      if (problem !== undefined) problems.push(`docs/${page.path}: ${problem}`);
    }
  }
  return problems;
}

function problemOf(
  link: Page['rendered']['links'][number],
  anchors: ReadonlyMap<string, ReadonlySet<string>>,
  repositoryRoot: string,
): string | undefined {
  if (link.repositoryFile !== undefined) {
    const file = link.repositoryFile.replace(/\/$/u, '');
    return existsSync(path.join(repositoryRoot, file))
      ? undefined
      : `the link to ${link.repositoryFile} leads to no file of the repository.`;
  }
  if (link.page === undefined) return undefined;
  const headings = anchors.get(link.page);
  if (headings === undefined) return `the link ${link.href} leads to no page.`;
  if (link.anchor !== undefined && !headings.has(link.anchor)) {
    return `the link ${link.href} names no heading of docs/${link.page}.`;
  }
  return undefined;
}
