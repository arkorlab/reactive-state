import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { fullText, llmsText, searchIndexScript } from './agents.ts';
import { parseMarkdown } from './blocks.ts';
import { brokenLinks, missingFromNav } from './checks.ts';
import { layoutPage, type Page, type Site } from './layout.ts';
import { htmlPathOf } from './links.ts';
import { pagesInOrder } from './nav.ts';
import { renderPage } from './render.ts';
import { plainText } from './text.ts';

/**
 * Builds the documentation site from `docs/`: each page as HTML beside a copy of its Markdown, the
 * index search reads, `llms.txt` and `llms-full.txt` for agents, and the assets. Before anything is
 * written, every link between pages is checked to lead to a page and a heading that exist, and
 * every page under `docs/` to be in the navigation; a build that fails a check writes nothing.
 */

const TOOL_ROOT = path.resolve(import.meta.dirname, '..');

/**
 * Geist and Geist Mono, the design system's faces, as the variable fonts its own site serves, with
 * their SIL Open Font License: the site reads them from its own origin, never from a font service.
 */
const FONT_FILES = ['Geist-Variable.woff2', 'GeistMono-Variable.woff2', 'OFL.txt'] as const;
export const REPO_ROOT = path.resolve(TOOL_ROOT, '../..');

export interface BuildOptions {
  /** Where the Markdown is read: the repository's `docs/`. */
  readonly docs: string;
  /**
   * Where the site is written: a new or empty directory, or one an earlier build wrote, whose files
   * are removed first.
   */
  readonly out: string;
}

/** The pages a build read, and the files it wrote, by their paths under the output. */
export interface Built {
  readonly pages: readonly Page[];
  readonly files: readonly string[];
}

/** A line that continues a page's first paragraph: text, not the start of another block. */
const PARAGRAPH_LINE = /^[\p{Letter}\p{Number}`*_[(]/u;

interface Front {
  readonly title: string;
  readonly lead: string;
  readonly body: string;
}

/** The `# Title` of a page and the paragraph right under it, taken off the front of it. */
export function frontOf(page: string, markdown: string): Front {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n');
  const titleLine = lines.findIndex((line) => line.startsWith('# '));
  if (titleLine === -1) throw new Error(`docs/${page}: the page has no \`# Title\`.`);
  const title = (lines[titleLine] ?? '').slice(2).trim();
  let at = titleLine + 1;
  while (at < lines.length && lines[at]?.trim() === '') at += 1;
  const lead: string[] = [];
  while (at < lines.length && PARAGRAPH_LINE.test(lines[at] ?? '')) {
    lead.push((lines[at] ?? '').trim());
    at += 1;
  }
  return { title, lead: lead.join('\n'), body: lines.slice(at).join('\n') };
}

function readPage(docs: string, page: string): Page {
  const markdown = readFileSync(path.join(docs, page), 'utf8');
  const { title, lead, body } = frontOf(page, markdown);
  return {
    path: page,
    title,
    description: plainText(lead).replaceAll('\n', ' '),
    markdown,
    rendered: renderPage(page, title, lead, parseMarkdown(body)),
  };
}

/** Every Markdown file under `docs`, by its path there. */
function markdownFiles(docs: string): string[] {
  return readdirSync(docs, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => file.endsWith('.md'));
}

/** What the client exports, and the build calls once the browser has read the script. */
const CLIENT_ENTRY = 'export function start(';

/**
 * The browser's script: the client's TypeScript with its types taken out, as a script of its own
 * scope that calls the client's `start`. A classic script, not a module, so it runs from `file://`.
 */
function clientScript(): string {
  const source = readFileSync(path.join(TOOL_ROOT, 'client/site.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleDetection: ts.ModuleDetectionKind.Legacy,
      removeComments: true,
    },
  });
  if (!outputText.includes(CLIENT_ENTRY)) {
    throw new Error('tools/docs/client/site.ts exports no `start` for the page to call.');
  }
  const body = outputText.replace(CLIENT_ENTRY, 'function start(');
  return `(() => {\n'use strict';\n${body}start();\n})();\n`;
}

class Writer {
  readonly #out: string;
  readonly files: string[] = [];

  constructor(out: string) {
    this.#out = out;
  }

  /** Copies `source`, a file of this tool, to `file` of the site, byte for byte. */
  copy(file: string, source: string): void {
    const target = path.join(this.#out, file);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(source, target);
    this.files.push(file);
  }

  write(file: string, content: string): void {
    const target = path.join(this.#out, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
    this.files.push(file);
  }
}

/**
 * The file every build writes into its output. A build clears a directory only when it holds this
 * file, or nothing: any other is someone else's (the repository, a home directory), and a build
 * that was pointed at it by mistake must not delete it.
 */
const BUILT_MARK = '.docs-build';

/** Clears `out` for the build, unless it holds files no build wrote: then it throws. */
function clearOut(out: string): void {
  if (!existsSync(out)) return;
  const held = readdirSync(out);
  if (held.length > 0 && !held.includes(BUILT_MARK)) {
    throw new Error(
      `${out} holds files that no build of the documentation wrote, and the build would delete them. Name a new or empty directory, or one an earlier build wrote.`,
    );
  }
  rmSync(out, { recursive: true, force: true });
}

function asset(file: string): string {
  return readFileSync(path.join(TOOL_ROOT, 'assets', file), 'utf8');
}

/**
 * Reads, checks and writes the site. Throws, writing nothing, when a check fails or `out` holds
 * files no build wrote.
 */
export function buildSite(options: BuildOptions): Built {
  const order = pagesInOrder();
  const problems = missingFromNav(markdownFiles(options.docs), order);
  const pages = order.map((page) => readPage(options.docs, page));
  problems.push(...brokenLinks(pages, REPO_ROOT));
  if (problems.length > 0) {
    const lines = problems.map((each) => `  ${each}`);
    throw new Error(`The documentation does not build:\n${lines.join('\n')}`);
  }
  const site: Site = { titles: new Map(pages.map((page) => [page.path, page.title])), order };
  clearOut(options.out);
  const writer = new Writer(options.out);
  writer.write(
    BUILT_MARK,
    'Written by `pnpm docs:build`, which clears this directory each time.\n',
  );
  for (const page of pages) {
    writer.write(htmlPathOf(page.path), layoutPage(page, site));
    writer.write(page.path, page.markdown);
  }
  writer.write('search-index.js', searchIndexScript(pages));
  writer.write('llms.txt', llmsText(pages));
  writer.write('llms-full.txt', fullText(pages));
  writer.write('assets/site.css', asset('site.css'));
  writer.write('assets/site.js', clientScript());
  for (const font of FONT_FILES)
    writer.copy(`assets/fonts/${font}`, path.join(TOOL_ROOT, 'assets/fonts', font));
  return { pages, files: writer.files };
}
