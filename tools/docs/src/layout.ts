import { ICONS, LOGO } from './icons.ts';
import { editUrlOf, rawUrlOf, relativeHref, REPOSITORY, rootHref } from './links.ts';
import { HOME, type NavSection, SECTIONS, sectionOf } from './nav.ts';
import type { Heading, Rendered } from './render.ts';
import { escapeHtml, scriptJson } from './text.ts';

/**
 * The page around an article: the bar across the top with search, the sidebar of every page, the
 * breadcrumbs and the menu that hands the page to an agent, the table of contents, and the links
 * to edit the page and to the pages before and after it. Everything is written into the HTML; the
 * script only adds what needs a browser (copying, search, the theme).
 */

/** What a page is made of, once its Markdown is read. */
export interface Page {
  /** Its path under `docs/`. */
  readonly path: string;
  readonly title: string;
  /** Its first paragraph, as plain text: the page's description, for search and for agents. */
  readonly description: string;
  readonly markdown: string;
  readonly rendered: Rendered;
}

/** What every page's layout reads of the whole site. */
export interface Site {
  /** Each page's title, by its path under `docs/`. */
  readonly titles: ReadonlyMap<string, string>;
  readonly order: readonly string[];
}

const SITE_NAME = 'reactive-state';

/** The deepest heading the table of contents lists. */
const TOC_DEPTH = 3;
/** Fewer headings than these, and a page has no table of contents. */
const TOC_MINIMUM = 2;

/** The theme the reader chose, or their system's, set before the page is painted. */
const THEME_SCRIPT =
  "(()=>{let t='light';try{const s=localStorage.getItem('docs-theme');t=s==='dark'||s==='light'?s:(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')}catch{}document.documentElement.dataset.theme=t})()";

const FONTS =
  'https://fonts.googleapis.com/css2?family=Geist:wght@400..700&family=Geist+Mono:wght@400..600&display=swap';

function titleOf(site: Site, page: string): string {
  return site.titles.get(page) ?? page;
}

function head(page: Page): string {
  const asset = (file: string): string => escapeHtml(rootHref(page.path, file));
  const title = page.path === HOME ? `${SITE_NAME} documentation` : `${page.title} · ${SITE_NAME}`;
  return [
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(page.description)}">`,
    '<meta name="color-scheme" content="light dark">',
    `<link rel="icon" href="${asset('favicon.svg')}" type="image/svg+xml">`,
    `<link rel="alternate" type="text/markdown" href="${escapeHtml(markdownHref(page.path))}">`,
    '<link rel="preconnect" href="https://fonts.googleapis.com">',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    `<link rel="stylesheet" href="${FONTS}">`,
    `<link rel="stylesheet" href="${asset('assets/site.css')}">`,
    `<script>${THEME_SCRIPT}</script>`,
    `<script defer src="${asset('assets/site.js')}"></script>`,
    '</head>',
  ].join('\n');
}

/** The page's Markdown, copied beside its HTML. */
function markdownHref(page: string): string {
  return page.split('/').at(-1) ?? page;
}

function topbar(page: Page): string {
  const home = escapeHtml(relativeHref(page.path, HOME));
  return [
    '<header class="topbar">',
    `<button type="button" class="icon-button menu-button" data-menu aria-controls="sidebar" aria-expanded="false" aria-label="Open the navigation">${ICONS.menu}</button>`,
    `<a class="brand" href="${home}">${LOGO}<span class="brand-name">${SITE_NAME}</span><span class="brand-tag">Docs</span></a>`,
    `<button type="button" class="search-button" data-search-open aria-haspopup="dialog">${ICONS.search}<span class="search-label">Search</span><kbd class="search-kbd" data-shortcut>Ctrl K</kbd></button>`,
    '<div class="topbar-end">',
    `<a class="icon-button" href="${REPOSITORY}" rel="noopener" aria-label="reactive-state on GitHub">${ICONS.github}</a>`,
    `<button type="button" class="icon-button theme-button" data-theme-toggle aria-label="Switch between light and dark">${ICONS.sun}${ICONS.moon}</button>`,
    '</div>',
    '</header>',
  ].join('\n');
}

function sideLink(page: Page, target: string, title: string): string {
  const current = target === page.path ? ' aria-current="page"' : '';
  return `<a class="side-link" href="${escapeHtml(relativeHref(page.path, target))}"${current}>${escapeHtml(title)}</a>`;
}

function sideSection(page: Page, site: Site, section: NavSection): string {
  const links = section.pages
    .map((target) => `<li>${sideLink(page, target, titleOf(site, target))}</li>`)
    .join('');
  return `<details class="side-group" open><summary>${escapeHtml(section.title)}${ICONS.chevronDown}</summary><ul>${links}</ul></details>`;
}

function sidebar(page: Page, site: Site): string {
  const sections = SECTIONS.map((section) => sideSection(page, site, section)).join('\n');
  return [
    '<nav id="sidebar" class="sidebar" aria-label="Documentation">',
    '<div class="sidebar-inner">',
    sideLink(page, HOME, 'Overview'),
    sections,
    '</div>',
    '</nav>',
  ].join('\n');
}

function breadcrumbs(page: Page): string {
  if (page.path === HOME) return '';
  const section = sectionOf(page.path);
  const home = escapeHtml(relativeHref(page.path, HOME));
  const parts = [`<li><a href="${home}">Docs</a></li>`];
  if (section !== undefined) {
    const first = section.pages[0] ?? page.path;
    parts.push(
      `<li><a href="${escapeHtml(relativeHref(page.path, first))}">${escapeHtml(section.title)}</a></li>`,
    );
  }
  return `<nav class="breadcrumbs" aria-label="Breadcrumbs"><ol>${parts.join('')}</ol></nav>`;
}

function agentUrl(base: string, page: Page): string {
  const question = `Read ${rawUrlOf(page.path)} — the reactive-state documentation page "${page.title}" — so I can ask you questions about it.`;
  return `${base}${encodeURIComponent(question)}`;
}

function menuItem(icon: string, label: string, detail: string): string {
  return `${icon}<span class="menu-text"><span class="menu-label">${label}</span><span class="menu-detail">${detail}</span></span>`;
}

function menuLink(href: string, body: string): string {
  return `<a role="menuitem" href="${escapeHtml(href)}" rel="noopener">${body}</a>`;
}

function pageActions(page: Page): string {
  return [
    '<div class="page-actions" data-page-menu>',
    `<div class="split"><button type="button" class="button button-secondary" data-copy-page>${ICONS.copy}<span>Copy page</span></button>`,
    `<button type="button" class="button button-secondary split-toggle" aria-haspopup="menu" aria-expanded="false" aria-label="More ways to use this page" data-page-menu-toggle>${ICONS.chevronDown}</button></div>`,
    '<div class="menu" role="menu" hidden>',
    `<button type="button" role="menuitem" data-copy-page>${menuItem(ICONS.copy, 'Copy page', 'As Markdown, for an AI agent')}</button>`,
    menuLink(
      markdownHref(page.path),
      menuItem(ICONS.file, 'View as Markdown', 'This page as plain text'),
    ),
    menuLink(
      agentUrl('https://claude.ai/new?q=', page),
      menuItem(ICONS.external, 'Open in Claude', 'Ask questions about this page'),
    ),
    menuLink(
      agentUrl('https://chatgpt.com/?q=', page),
      menuItem(ICONS.external, 'Open in ChatGPT', 'Ask questions about this page'),
    ),
    '</div>',
    '</div>',
  ].join('\n');
}

function tocList(headings: readonly Heading[]): string {
  const items = headings
    .filter((heading) => heading.level === 2 || heading.level === TOC_DEPTH)
    .map(
      (heading) =>
        `<li class="toc-${String(heading.level)}"><a href="#${heading.id}" data-toc="${heading.id}">${escapeHtml(heading.text)}</a></li>`,
    );
  return `<ul>${items.join('')}</ul>`;
}

function hasToc(page: Page): boolean {
  return page.rendered.headings.filter((heading) => heading.level === 2).length >= TOC_MINIMUM;
}

function toc(page: Page): string {
  if (!hasToc(page)) return '';
  return `<aside class="toc" aria-label="On this page"><div class="toc-inner"><p class="toc-title">On this page</p>${tocList(page.rendered.headings)}</div></aside>`;
}

function mobileToc(page: Page): string {
  if (!hasToc(page)) return '';
  return `<details class="toc-mobile"><summary>On this page${ICONS.chevronDown}</summary>${tocList(page.rendered.headings)}</details>`;
}

function pagerLink(page: Page, site: Site, target: string | undefined, side: string): string {
  if (target === undefined) return '<span></span>';
  const label = side === 'prev' ? 'Previous' : 'Next';
  const icon = side === 'prev' ? ICONS.arrowLeft : ICONS.arrow;
  return `<a class="pager-${side}" href="${escapeHtml(relativeHref(page.path, target))}" rel="${side}"><span class="pager-label">${side === 'prev' ? icon : ''}${label}${side === 'prev' ? '' : icon}</span><span class="pager-title">${escapeHtml(titleOf(site, target))}</span></a>`;
}

function issueUrl(page: Page): string {
  const title = encodeURIComponent(`Docs: ${page.title}`);
  const body = encodeURIComponent(`Page: docs/${page.path}\n\nWhat is wrong or missing:\n`);
  return `${REPOSITORY}/issues/new?title=${title}&body=${body}`;
}

function pageFooter(page: Page, site: Site): string {
  const at = site.order.indexOf(page.path);
  const previous = at > 0 ? site.order[at - 1] : undefined;
  const next = site.order[at + 1];
  return [
    '<footer class="page-footer">',
    '<div class="page-meta">',
    `<a href="${escapeHtml(editUrlOf(page.path))}" rel="noopener">${ICONS.edit}Edit this page on GitHub</a>`,
    `<a href="${escapeHtml(issueUrl(page))}" rel="noopener">${ICONS.message}Report a problem with this page</a>`,
    '</div>',
    `<nav class="pager" aria-label="Previous and next pages">${pagerLink(page, site, previous, 'prev')}${pagerLink(page, site, next, 'next')}</nav>`,
    '</footer>',
  ].join('\n');
}

const SEARCH_DIALOG = [
  '<dialog class="search-dialog" data-search aria-label="Search the documentation">',
  `<div class="search-field">${ICONS.search}<input type="search" placeholder="Search the documentation" aria-label="Search the documentation" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="search-results" aria-autocomplete="list" data-search-input>`,
  '<kbd>Esc</kbd></div>',
  '<div class="search-results" id="search-results" role="listbox" aria-label="Results" data-search-results></div>',
  '<div class="search-foot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>↵</kbd> to open</span><span><kbd>Esc</kbd> to close</span></div>',
  '</dialog>',
].join('\n');

function article(page: Page, site: Site): string {
  return [
    '<article class="article">',
    breadcrumbs(page),
    '<div class="title-row">',
    `<h1>${escapeHtml(page.title)}</h1>`,
    pageActions(page),
    '</div>',
    page.rendered.lead === '' ? '' : `<p class="lead">${page.rendered.lead}</p>`,
    mobileToc(page),
    '<div class="prose">',
    page.rendered.html,
    '</div>',
    pageFooter(page, site),
    '</article>',
  ].join('\n');
}

/** The whole HTML document of `page`. */
export function layoutPage(page: Page, site: Site): string {
  const root = rootHref(page.path, '');
  const source = { title: page.title, path: page.path, url: rawUrlOf(page.path) };
  return [
    '<!doctype html>',
    '<html lang="en" data-theme="light">',
    head(page),
    `<body data-root="${escapeHtml(root)}">`,
    '<a class="skip-link" href="#content">Skip to content</a>',
    topbar(page),
    '<div class="shell">',
    sidebar(page, site),
    '<div class="scrim" data-menu-close hidden></div>',
    `<main id="content" class="main${hasToc(page) ? '' : ' no-toc'}">`,
    article(page, site),
    toc(page),
    '</main>',
    '</div>',
    SEARCH_DIALOG,
    `<script type="application/json" id="page-source">${scriptJson({ ...source, markdown: page.markdown })}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
