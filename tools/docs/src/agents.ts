import type { Page } from './layout.ts';
import { htmlPathOf, rawUrlOf, REPOSITORY } from './links.ts';
import { HOME, SECTIONS } from './nav.ts';
import { scriptJson } from './text.ts';

/**
 * What the site writes to be read by something other than a person at a page: the index its search
 * reads in the browser, and `llms.txt` and `llms-full.txt`, which hand the whole documentation to an
 * agent — the first as a list of the pages' Markdown, the second as every page in one file.
 */

/** One entry of the search index: a stretch of a page under one heading. */
export interface SearchEntry {
  /** The page's title. */
  readonly page: string;
  /** The heading's text; absent for the stretch above the first heading. */
  readonly section?: string;
  /** Where it is, from the site's root. */
  readonly href: string;
  readonly text: string;
}

/** The search index: every section of every page. */
export function searchEntries(pages: readonly Page[]): SearchEntry[] {
  return pages.flatMap((page) => {
    return page.rendered.sections.map((section) => {
      const href = htmlPathOf(page.path) + (section.id === undefined ? '' : `#${section.id}`);
      const text = section.text.replaceAll(/\s+/gu, ' ').trim();
      if (section.id === undefined) return { page: page.title, href, text };
      return { page: page.title, section: section.title, href, text };
    });
  });
}

/** The index as a script that sets it, so it loads from `file://` as from a server. */
export function searchIndexScript(pages: readonly Page[]): string {
  return `globalThis.docsSearchIndex = ${scriptJson(searchEntries(pages))};\n`;
}

function entry(page: Page): string {
  return `- [${page.title}](${rawUrlOf(page.path)}): ${page.description}`;
}

/** `llms.txt`: what the documentation is, and each page's Markdown, section by section. */
export function llmsText(pages: readonly Page[]): string {
  const byPath = new Map(pages.map((page) => [page.path, page]));
  const home = byPath.get(HOME);
  const sections = SECTIONS.map((section) => {
    const lines = section.pages.flatMap((path) => {
      const page = byPath.get(path);
      return page === undefined ? [] : [entry(page)];
    });
    return `## ${section.title}\n\n${lines.join('\n')}`;
  });
  return [
    '# reactive-state',
    '',
    `> ${home?.description ?? ''}`,
    '',
    'reactive-state is pre-release: nothing is published to npm yet, and the API may still change.',
    'Each link below is the Markdown source of one page; read the pages rather than relying on',
    `memory. The repository is ${REPOSITORY}.`,
    '',
    sections.join('\n\n'),
    '',
    '## Optional',
    '',
    `- [All pages in one file](${REPOSITORY}/tree/main/docs): every page of this list, in order, is in \`llms-full.txt\` beside this file.`,
    '',
  ].join('\n');
}

/** `llms-full.txt`: every page's Markdown, in reading order, each headed by where it comes from. */
export function fullText(pages: readonly Page[]): string {
  return pages
    .map((page) => `<!-- Source: ${rawUrlOf(page.path)} -->\n\n${page.markdown.trim()}\n`)
    .join('\n---\n\n');
}
