/**
 * The documentation site's script, which a browser runs once the page is parsed: what the built
 * HTML cannot do without one. Copying code, prompts and the page; tabs that stay on the reader's
 * choice across pages; the menu on a narrow screen; the light and dark themes; the table of
 * contents marking where the reader is; and search, whose index is loaded the first time it opens.
 * The page works without it: every link is a link, every prompt can be read and selected.
 */

interface SearchEntry {
  readonly page: string;
  readonly section?: string;
  readonly href: string;
  readonly text: string;
}

interface Scored {
  readonly entry: SearchEntry;
  readonly score: number;
}

const STORAGE = { tabs: 'docs-tabs', theme: 'docs-theme' } as const;
const COPIED_MS = 1600;
const SEARCH = {
  /** How many results the dialog lists. */
  limit: 12,
  /** How many characters of the text a result shows before the first match, and in all. */
  context: 60,
  snippet: 160,
  /** What a match in a page's title, a heading and the text are worth. */
  pageWeight: 8,
  sectionWeight: 4,
  textWeight: 1,
} as const;
/** How far down the window, in pixels, a heading's top has to pass to be the one being read. */
const SPY_LINE = 120;

const ARIA = {
  activeDescendant: 'aria-activedescendant',
  expanded: 'aria-expanded',
  selected: 'aria-selected',
} as const;

const SELECTORS = {
  copy: '[data-copy-code],[data-copy-prompt],[data-copy-page]',
  input: '[data-search-input]',
  option: '[role="option"]',
  results: '[data-search-results]',
  tab: '[role="tab"]',
} as const;

/** The pages the search dialog offers before anything is typed. */
const SUGGESTED: readonly SearchEntry[] = [
  { page: 'Get started', section: 'Quickstart', href: 'getting-started/quickstart.html', text: '' },
  { page: 'Get started', section: 'Tutorial', href: 'getting-started/tutorial.html', text: '' },
  { page: 'Reference', section: 'Compiler rules', href: 'reference/compiler-rules.html', text: '' },
  { page: 'Reference', section: 'API reference', href: 'reference/api.html', text: '' },
  { page: 'Guides', section: 'Troubleshooting', href: 'guides/troubleshooting.html', text: '' },
];

const root = document.body.dataset['root'] ?? '';

function storageGet(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // A browser that keeps nothing still shows the choice on this page.
  }
}

/** The element nearest the event's target that matches `selector`, the target itself included. */
function closestTo(event: Event, selector: string): HTMLElement | undefined {
  const target = event.target instanceof Element ? event.target : undefined;
  return target?.closest<HTMLElement>(selector) ?? undefined;
}

/** A new element of `tag`, of the classes `style`, with `children` in it. */
function element(
  tag: string,
  style: string,
  children: readonly (Node | string)[] = [],
): HTMLElement {
  const made = document.createElement(tag);
  if (style !== '') made.setAttribute('class', style);
  made.append(...children);
  return made;
}

// Copying.

/** Shows on `button` that the copy was made, or that it failed, for a moment. */
function acknowledge(button: HTMLElement, copied: boolean): void {
  const label = button.querySelector('span');
  if (label === null) return;
  label.dataset['label'] ??= label.textContent;
  button.dataset['copied'] = String(copied);
  label.textContent = copied ? 'Copied' : 'Copy failed';
  setTimeout(() => {
    delete button.dataset['copied'];
    label.textContent = label.dataset['label'] ?? '';
  }, COPIED_MS);
}

async function copy(button: HTMLElement, text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
  acknowledge(button, true);
}

function pageMarkdown(): string {
  const parsed: unknown = JSON.parse(document.querySelector('#page-source')?.textContent ?? '{}');
  const markdown =
    typeof parsed === 'object' && parsed !== null && 'markdown' in parsed ? parsed.markdown : '';
  return typeof markdown === 'string' ? markdown : '';
}

function textToCopy(button: HTMLElement): string | undefined {
  if (button.dataset['copyCode'] !== undefined) {
    return button.closest('.code')?.querySelector(':scope pre code')?.textContent;
  }
  if (button.dataset['copyPrompt'] !== undefined) {
    return button.closest('[data-prompt]')?.querySelector(':scope .prompt-text code')?.textContent;
  }
  return button.dataset['copyPage'] === undefined ? undefined : pageMarkdown();
}

function onCopyClick(event: MouseEvent): void {
  const button = closestTo(event, SELECTORS.copy);
  const text = button === undefined ? undefined : textToCopy(button);
  if (button === undefined || text === undefined) return;
  // The menu closes as its item is chosen: the button beside it shows the copy.
  const shown =
    button.getAttribute('role') === 'menuitem'
      ? (document.querySelector<HTMLElement>('.split [data-copy-page]') ?? button)
      : button;
  void copy(shown, text).catch(() => {
    acknowledge(shown, false);
  });
}

// Tabs.

function selectTab(tab: HTMLElement): void {
  const group = tab.closest('.tabs');
  if (group === null) return;
  for (const each of group.querySelectorAll<HTMLElement>(`:scope ${SELECTORS.tab}`)) {
    const selected = each === tab;
    each.setAttribute(ARIA.selected, String(selected));
    each.tabIndex = selected ? 0 : -1;
    const panel = document.querySelector<HTMLElement>(
      `#${each.getAttribute('aria-controls') ?? ''}`,
    );
    if (panel !== null) panel.hidden = !selected;
  }
}

/** Selects the tab labelled `label` in every group of tabs that has one: the reader's choice. */
function selectTabsLabelled(label: string): void {
  for (const tab of document.querySelectorAll<HTMLElement>(`.tabs ${SELECTORS.tab}`)) {
    if (tab.textContent === label) selectTab(tab);
  }
}

function onTabClick(event: MouseEvent): void {
  const tab = closestTo(event, `.tabs ${SELECTORS.tab}`);
  if (tab === undefined) return;
  selectTabsLabelled(tab.textContent);
  storageSet(STORAGE.tabs, tab.textContent);
}

function onTabKey(event: KeyboardEvent): void {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  const target = event.target instanceof HTMLElement ? event.target : undefined;
  if (step === undefined || target?.getAttribute('role') !== 'tab') return;
  const siblings = target.parentElement?.querySelectorAll<HTMLElement>(`:scope ${SELECTORS.tab}`);
  const tabs = [...(siblings ?? [])];
  const next = tabs.at((tabs.indexOf(target) + step) % tabs.length);
  if (next === undefined) return;
  event.preventDefault();
  selectTabsLabelled(next.textContent);
  storageSet(STORAGE.tabs, next.textContent);
  next.focus();
}

// The theme, the navigation on a narrow screen, and the page's menu.

function toggleTheme(): void {
  const next = document.documentElement.dataset['theme'] === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset['theme'] = next;
  storageSet(STORAGE.theme, next);
}

function setNavigation(open: boolean): void {
  document.body.classList.toggle('nav-open', open);
  const scrim = document.querySelector<HTMLElement>('[data-menu-close]');
  if (scrim !== null) scrim.hidden = !open;
  for (const button of document.querySelectorAll('[data-menu]')) {
    button.setAttribute(ARIA.expanded, String(open));
  }
}

function setPageMenu(open: boolean): void {
  const menu = document.querySelector<HTMLElement>('[data-page-menu] .menu');
  const toggle = document.querySelector('[data-page-menu-toggle]');
  if (menu === null || toggle === null) return;
  menu.hidden = !open;
  toggle.setAttribute(ARIA.expanded, String(open));
}

function onMenusClick(event: MouseEvent): void {
  if (closestTo(event, '[data-menu]') !== undefined) {
    setNavigation(!document.body.classList.contains('nav-open'));
    return;
  }
  if (closestTo(event, '[data-menu-close]') !== undefined) setNavigation(false);
  if (closestTo(event, '[data-theme-toggle]') !== undefined) toggleTheme();
  const toggle = closestTo(event, '[data-page-menu-toggle]');
  if (toggle !== undefined) {
    setPageMenu(toggle.getAttribute(ARIA.expanded) !== 'true');
    return;
  }
  const inMenu = closestTo(event, '[data-page-menu]') !== undefined;
  if (!inMenu || closestTo(event, '[role="menuitem"]') !== undefined) setPageMenu(false);
}

// The table of contents.

/**
 * Marks in the table of contents the heading the reader is in: the last one whose top has passed
 * a line a little below the bar across the top, read again on each frame the page scrolls in.
 */
function spyOnHeadings(): void {
  const links = [...document.querySelectorAll<HTMLElement>('.toc [data-toc]')];
  const pairs = links.flatMap((link) => {
    const heading = document.querySelector(`#${CSS.escape(link.dataset['toc'] ?? '')}`);
    return heading === null ? [] : [{ heading, link }];
  });
  if (pairs.length === 0) return;
  let scheduled = false;
  const update = (): void => {
    scheduled = false;
    const reading = pairs.findLast(
      ({ heading }) => heading.getBoundingClientRect().top <= SPY_LINE,
    );
    for (const { link } of pairs) link.toggleAttribute('data-active', link === reading?.link);
  };
  document.addEventListener(
    'scroll',
    () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(update);
    },
    { passive: true },
  );
  update();
}

// Search.

const WORD_CHARACTER = /[\p{Letter}\p{Number}]/u;

/** Where `term`, in lower case, begins a word of `text`: `end` is in "endSession", not "render". */
function wordStarts(text: string, term: string): number[] {
  const lower = text.toLowerCase();
  const found: number[] = [];
  let at = lower.indexOf(term);
  while (at !== -1) {
    if (at === 0 || !WORD_CHARACTER.test(lower.charAt(at - 1))) found.push(at);
    at = lower.indexOf(term, at + 1);
  }
  return found;
}

function hasWordStart(text: string, term: string): boolean {
  return wordStarts(text, term).length > 0;
}

function scoreOf(entry: SearchEntry, terms: readonly string[]): number {
  let score = 0;
  for (const term of terms) {
    const worth =
      Number(hasWordStart(entry.page, term)) * SEARCH.pageWeight +
      Number(hasWordStart(entry.section ?? '', term)) * SEARCH.sectionWeight +
      Number(hasWordStart(entry.text, term)) * SEARCH.textWeight;
    if (worth === 0) return 0;
    score += worth;
  }
  return score;
}

/** Where each word `term` begins in `text` starts and ends. */
function rangesOf(text: string, term: string): [number, number][] {
  return wordStarts(text, term).map((at) => [at, at + term.length]);
}

/** `text`, each term that begins a word of it in a `<mark>`. */
function marked(text: string, terms: readonly string[]): (Node | string)[] {
  const ranges = terms
    .flatMap((term) => rangesOf(text, term))
    .toSorted((left, right) => left[0] - right[0]);
  const nodes: (Node | string)[] = [];
  let at = 0;
  for (const [from, to] of ranges) {
    if (from < at) continue;
    nodes.push(text.slice(at, from), element('mark', '', [text.slice(from, to)]));
    at = to;
  }
  nodes.push(text.slice(at));
  return nodes;
}

function snippetOf(text: string, terms: readonly string[]): string {
  const found = terms.flatMap((term) => wordStarts(text, term).slice(0, 1));
  const first = found.length === 0 ? 0 : Math.min(...found);
  const from = Math.max(0, first - SEARCH.context);
  const before = from > 0 ? '…' : '';
  const after = from + SEARCH.snippet < text.length ? '…' : '';
  return `${before}${text.slice(from, from + SEARCH.snippet)}${after}`;
}

function isEntry(value: unknown): value is SearchEntry {
  return typeof value === 'object' && value !== null && 'href' in value && 'page' in value;
}

function loadIndex(): Promise<readonly SearchEntry[]> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `${root}search-index.js`;
    script.addEventListener('load', () => {
      const value: unknown = Reflect.get(globalThis, 'docsSearchIndex');
      resolve(Array.isArray(value) ? value.filter((each) => isEntry(each)) : []);
    });
    script.addEventListener('error', () => {
      reject(new Error('The search index did not load.'));
    });
    document.head.append(script);
  });
}

/** The search dialog: what it has loaded, what it lists, and which result is chosen. */
class Search {
  readonly #dialog: HTMLDialogElement;
  readonly #input: HTMLInputElement;
  readonly #results: HTMLElement;
  #index: readonly SearchEntry[] | undefined;
  #loading: Promise<readonly SearchEntry[]> | undefined;
  #active = 0;

  constructor(dialog: HTMLDialogElement, input: HTMLInputElement, results: HTMLElement) {
    this.#dialog = dialog;
    this.#input = input;
    this.#results = results;
  }

  #option(entry: SearchEntry, terms: readonly string[], position: number): HTMLElement {
    const option = element('a', '', [
      ...(entry.section === undefined ? [] : [element('span', 'result-page', [entry.page])]),
      element('span', 'result-title', marked(entry.section ?? entry.page, terms)),
    ]);
    if (entry.text !== '') {
      const snippet = snippetOf(entry.text, terms);
      option.append(element('span', 'result-text', marked(snippet, terms)));
    }
    option.setAttribute('role', 'option');
    option.id = `result-${String(position)}`;
    option.setAttribute('href', root + entry.href);
    option.setAttribute(ARIA.selected, String(position === this.#active));
    return option;
  }

  #found(terms: readonly string[]): Scored[] {
    if (this.#index === undefined || terms.length === 0) return [];
    return this.#index
      .map((entry) => ({ entry, score: scoreOf(entry, terms) }))
      .filter((scored) => scored.score > 0)
      .toSorted((left, right) => right.score - left.score)
      .slice(0, SEARCH.limit);
  }

  /** What the results show for the query: suggestions before one is typed, else what it finds. */
  #shown(): HTMLElement[] {
    const query = this.#input.value;
    const terms = query
      .toLowerCase()
      .split(/\s+/u)
      .filter((term) => term !== '');
    if (terms.length === 0) {
      const options = SUGGESTED.map((entry, position) => this.#option(entry, [], position));
      return [element('p', 'search-hint', ['Suggested pages']), ...options];
    }
    const found = this.#found(terms);
    if (found.length > 0) {
      return found.map((scored, position) => this.#option(scored.entry, terms, position));
    }
    const empty = this.#index === undefined ? 'Loading…' : `No results for “${query}”.`;
    return [element('p', 'search-empty', [empty])];
  }

  /**
   * Points the input at the option Enter opens, which a screen reader announces as the one chosen;
   * at none when the results show none.
   */
  #markActive(): void {
    const id = `result-${String(this.#active)}`;
    if (this.#results.querySelector(`:scope #${id}`) === null) {
      this.#input.removeAttribute(ARIA.activeDescendant);
      return;
    }
    this.#input.setAttribute(ARIA.activeDescendant, id);
  }

  #render(): void {
    this.#results.replaceChildren(...this.#shown());
    this.#markActive();
  }

  #move(step: number): void {
    const options = [...this.#results.querySelectorAll(`:scope ${SELECTORS.option}`)];
    if (options.length === 0) return;
    this.#active = (this.#active + step + options.length) % options.length;
    for (const [position, option] of options.entries()) {
      option.setAttribute(ARIA.selected, String(position === this.#active));
    }
    options[this.#active]?.scrollIntoView({ block: 'nearest' });
    this.#markActive();
  }

  async #load(): Promise<void> {
    this.#loading ??= loadIndex();
    this.#index = await this.#loading;
    this.#render();
  }

  onInput(): void {
    this.#active = 0;
    this.#render();
  }

  onKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.#move(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    const chosen = `#result-${String(this.#active)}`;
    const option = this.#results.querySelector<HTMLAnchorElement>(`:scope ${chosen}`);
    if (option === null || event.key !== 'Enter') return;
    event.preventDefault();
    // A result on this page only moves to its heading, and the page stays: close the dialog first.
    this.#dialog.close();
    location.assign(option.href);
  }

  open(): void {
    if (this.#dialog.open) return;
    this.#dialog.showModal();
    this.#input.select();
    this.onInput();
    void this.#load().catch(() => {
      this.#results.replaceChildren(element('p', 'search-empty', ['Search could not load.']));
      this.#markActive();
    });
  }
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/** A click that follows a link in this tab: not one that opens it in another tab or window. */
function isPlainClick(event: MouseEvent): boolean {
  const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  return event.button === 0 && !modified;
}

function startSearch(): Search | undefined {
  const dialog = document.querySelector<HTMLDialogElement>('[data-search]');
  const input = document.querySelector<HTMLInputElement>(SELECTORS.input);
  const results = document.querySelector<HTMLElement>(SELECTORS.results);
  if (dialog === null || input === null || results === null) return undefined;
  const search = new Search(dialog, input, results);
  for (const button of document.querySelectorAll('[data-search-open]')) {
    button.addEventListener('click', () => {
      search.open();
    });
  }
  input.addEventListener('input', () => {
    search.onInput();
  });
  input.addEventListener('keydown', (event) => {
    search.onKey(event);
  });
  dialog.addEventListener('click', (event) => {
    const followed = closestTo(event, SELECTORS.option) !== undefined && isPlainClick(event);
    if (followed || event.target === dialog) dialog.close();
  });
  if (/mac|iphone|ipad/iu.test(navigator.userAgent)) {
    for (const kbd of document.querySelectorAll('[data-shortcut]')) kbd.textContent = '⌘K';
  }
  return search;
}

function onGlobalKey(event: KeyboardEvent, search: Search | undefined): void {
  const shortcut = event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey);
  if (shortcut || (event.key === '/' && !isTyping(event.target))) {
    event.preventDefault();
    search?.open();
    return;
  }
  if (event.key === 'Escape') {
    setPageMenu(false);
    setNavigation(false);
  }
}

/** Scrolls the sidebar, and only the sidebar, so the current page's link is in view. */
function revealCurrentPage(): void {
  const sidebar = document.querySelector<HTMLElement>('.sidebar-inner');
  if (sidebar === null) return;
  const link = sidebar.querySelector<HTMLElement>(':scope [aria-current="page"]');
  if (link === null) return;
  const below = link.offsetTop + link.offsetHeight - sidebar.clientHeight;
  if (below > 0) sidebar.scrollTop = below + sidebar.clientHeight / 2;
}

/**
 * Starts the script on the page. Exported, so this file is a module and nothing it declares is a
 * global; the build makes it a script for the browser, which calls this once.
 */
export function start(): void {
  const search = startSearch();
  document.addEventListener('click', onCopyClick);
  document.addEventListener('click', onTabClick);
  document.addEventListener('click', onMenusClick);
  document.addEventListener('keydown', onTabKey);
  document.addEventListener('keydown', (event) => {
    onGlobalKey(event, search);
  });
  const tab = storageGet(STORAGE.tabs);
  if (tab !== undefined) selectTabsLabelled(tab);
  spyOnHeadings();
  revealCurrentPage();
}
