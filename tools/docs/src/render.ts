import type { Block } from './blocks.ts';
import { highlight } from './highlight.ts';
import { ICONS } from './icons.ts';
import { type LinkWriter, renderInline } from './inline.ts';
import { resolveLink, type Resolved } from './links.ts';
import { escapeHtml, plainText, Slugger } from './text.ts';

/**
 * A page's blocks as the article's HTML, and what the rest of the page is made of beside it: the
 * headings the table of contents lists, the sections search finds, the links the checks follow and
 * the prompts the page holds. The comments that mark a run of blocks (`<!-- steps -->`) make it one
 * of the site's components; a fence of `prompt` is a prompt for the reader's agent.
 */

export interface Heading {
  readonly level: number;
  readonly id: string;
  readonly text: string;
}

/** One stretch of a page under a heading, as search reads it. */
export interface Section {
  readonly id: string | undefined;
  readonly title: string;
  text: string;
}

export interface Rendered {
  /** The page's first paragraph, which it shows under its title. */
  readonly lead: string;
  readonly html: string;
  readonly headings: readonly Heading[];
  readonly sections: readonly Section[];
  readonly links: readonly Resolved[];
  readonly prompts: readonly { readonly title: string; readonly text: string }[];
}

const CALLOUT_TITLES: Readonly<Record<string, string>> = {
  caution: 'Caution',
  important: 'Important',
  note: 'Note',
  tip: 'Tip',
  warning: 'Warning',
};

const CALLOUT_ICONS: Readonly<Record<string, string>> = {
  caution: ICONS.octagon,
  important: ICONS.info,
  note: ICONS.info,
  tip: ICONS.check,
  warning: ICONS.triangle,
};

const LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  css: 'CSS',
  gitignore: 'gitignore',
  js: 'JavaScript',
  json: 'JSON',
  markdown: 'Markdown',
  sh: 'Terminal',
  text: 'Text',
  ts: 'TypeScript',
  tsx: 'TSX',
  yaml: 'YAML',
};

/** The level of the headings that begin the steps of a `steps` run. */
const STEP_LEVEL = 3;

/** A card's line: `[Title](link) — what it is`. */
const CARD = /^\[([^\]]+)\]\(([^)]+)\) [—-] (\S[\s\S]*)$/u;

class PageRenderer {
  readonly #page: string;
  readonly #slugger = new Slugger();
  readonly #write: LinkWriter;
  #tabGroups = 0;
  readonly headings: Heading[] = [];
  readonly sections: Section[] = [];
  readonly links: Resolved[] = [];
  readonly prompts: { title: string; text: string }[] = [];

  constructor(page: string, title: string) {
    this.#page = page;
    this.sections.push({ id: undefined, title, text: '' });
    this.#write = (target) => {
      const resolved = resolveLink(this.#page, target);
      this.links.push(resolved);
      return resolved;
    };
  }

  #inline(markdown: string): string {
    return renderInline(markdown, this.#write);
  }

  #note(markdown: string): void {
    const section = this.sections.at(-1);
    if (section !== undefined) section.text += ` ${plainText(markdown)}`;
  }

  #closing(blocks: readonly Block[], from: number, name: string): number {
    const at = blocks.findIndex(
      (block, index) =>
        index > from && block.kind === 'directive' && block.closes && block.name === name,
    );
    if (at === -1) throw new Error(`${this.#page}: <!-- ${name} --> is never closed.`);
    return at;
  }

  #group(name: string, blocks: readonly Block[]): string {
    if (name === 'steps') return this.#steps(blocks);
    if (name === 'tabs') return this.#tabs(blocks);
    if (name === 'cards') return this.#cards(blocks);
    throw new Error(`${this.#page}: <!-- ${name} --> is no component of the site.`);
  }

  #block(block: Block): string {
    switch (block.kind) {
      case 'heading': {
        return this.#heading(block.level, block.text);
      }
      case 'paragraph': {
        this.#note(block.text);
        return `<p>${this.#inline(block.text)}</p>\n`;
      }
      case 'code': {
        return block.lang === 'prompt'
          ? this.#prompt(block.title ?? 'Prompt', block.code)
          : this.#code(block.lang, block.title, block.code);
      }
      case 'list': {
        return this.#list(block.ordered, block.start, block.items);
      }
      case 'table': {
        return this.#table(block.head, block.align, block.rows);
      }
      case 'callout': {
        return this.#callout(block.type, block.blocks);
      }
      case 'quote': {
        return `<blockquote>${this.render(block.blocks)}</blockquote>\n`;
      }
      case 'directive': {
        throw new Error(`${this.#page}: <!-- /${block.name} --> closes nothing.`);
      }
    }
  }

  #heading(level: number, text: string): string {
    const plain = plainText(text);
    const id = this.#slugger.slug(plain);
    this.headings.push({ level, id, text: plain });
    this.sections.push({ id, title: plain, text: '' });
    const anchor = `<a class="anchor" href="#${id}" aria-label="Link to this section">${ICONS.link}</a>`;
    return `<h${String(level)} id="${id}">${this.#inline(text)}${anchor}</h${String(level)}>\n`;
  }

  #code(lang: string, title: string | undefined, code: string): string {
    this.#note(code);
    const label = title ?? LANGUAGE_LABELS[lang] ?? lang;
    const head =
      `<div class="code-head"><span class="code-title">${escapeHtml(label)}</span>` +
      `<button type="button" class="copy" data-copy-code>${ICONS.copy}<span>Copy</span></button></div>`;
    return `<figure class="code">${head}<pre><code class="lang-${escapeHtml(lang)}">${highlight(code, lang)}</code></pre></figure>\n`;
  }

  #prompt(title: string, text: string): string {
    this.prompts.push({ title, text });
    this.#note(`${title} ${text}`);
    return [
      '<section class="prompt" data-prompt>',
      `<div class="prompt-main"><div class="prompt-icon" aria-hidden="true">${ICONS.sparkle}</div>`,
      '<div class="prompt-copy"><p class="prompt-eyebrow">Build with your AI agent</p>',
      `<p class="prompt-title">${escapeHtml(title)}</p>`,
      '<p class="prompt-sub">Paste into Claude Code, Cursor, Codex or any other coding agent. It reads this page and does the work in your repository.</p></div></div>',
      `<div class="prompt-actions"><span class="agents" aria-hidden="true">${ICONS.agents}</span>`,
      `<button type="button" class="button button-primary" data-copy-prompt>${ICONS.copy}<span>Copy prompt</span></button></div>`,
      `<details class="prompt-text"><summary>Show prompt</summary><pre><code>${escapeHtml(text)}</code></pre></details>`,
      '</section>\n',
    ].join('');
  }

  #list(ordered: boolean, start: number, items: readonly (readonly Block[])[]): string {
    const tag = ordered ? 'ol' : 'ul';
    const first = ordered && start !== 1 ? ` start="${String(start)}"` : '';
    const body = items.map((item) => `<li>${this.#item(item)}</li>`).join('\n');
    return `<${tag}${first}>\n${body}\n</${tag}>\n`;
  }

  /** An item's blocks: a lone paragraph is written without its `<p>`, as a tight list's is. */
  #item(blocks: readonly Block[]): string {
    const [only] = blocks;
    if (blocks.length === 1 && only?.kind === 'paragraph') {
      this.#note(only.text);
      return this.#inline(only.text);
    }
    return this.render(blocks);
  }

  #table(
    head: readonly string[],
    align: readonly (string | undefined)[],
    rows: readonly (readonly string[])[],
  ): string {
    const cell = (tag: string, text: string, column: number): string => {
      this.#note(text);
      const side = align[column];
      const style = side === undefined ? '' : ` style="text-align:${side}"`;
      return `<${tag}${style}>${this.#inline(text)}</${tag}>`;
    };
    const header = head.map((text, column) => cell('th', text, column)).join('');
    const body = rows
      .map((row) => `<tr>${row.map((text, column) => cell('td', text, column)).join('')}</tr>`)
      .join('\n');
    return `<div class="table"><table><thead><tr>${header}</tr></thead><tbody>\n${body}\n</tbody></table></div>\n`;
  }

  #callout(type: string, blocks: readonly Block[]): string {
    const title = CALLOUT_TITLES[type] ?? type;
    const icon = CALLOUT_ICONS[type] ?? ICONS.info;
    return `<aside class="callout callout-${type}"><p class="callout-title">${icon}<span>${title}</span></p>${this.render(blocks)}</aside>\n`;
  }

  /** Each `###` of the run begins a step; a component inside a step (`tabs`) stays whole in it. */
  #steps(blocks: readonly Block[]): string {
    const steps: Block[][] = [];
    for (const block of blocks) {
      const current = steps.at(-1);
      if (current === undefined || (block.kind === 'heading' && block.level === STEP_LEVEL)) {
        steps.push([block]);
      } else {
        current.push(block);
      }
    }
    const items = steps.map((step) => `<li>${this.render(step)}</li>`);
    return `<ol class="steps">\n${items.join('\n')}\n</ol>\n`;
  }

  #tabs(blocks: readonly Block[]): string {
    this.#tabGroups += 1;
    const group = `tabs-${String(this.#tabGroups)}`;
    const codes = blocks.filter((block) => block.kind === 'code');
    const labels = codes.map((block) => block.title ?? block.lang);
    const tabs = labels
      .map(
        (label, index) =>
          `<button type="button" role="tab" id="${group}-tab-${String(index)}" aria-controls="${group}-panel-${String(index)}" aria-selected="${String(index === 0)}" tabindex="${index === 0 ? '0' : '-1'}">${escapeHtml(label)}</button>`,
      )
      .join('');
    const panels = codes
      .map(
        (block, index) =>
          `<div role="tabpanel" id="${group}-panel-${String(index)}" aria-labelledby="${group}-tab-${String(index)}"${index === 0 ? '' : ' hidden'}>${this.#code(block.lang, undefined, block.code)}</div>`,
      )
      .join('');
    const key = escapeHtml(labels.join('|'));
    return `<div class="tabs" data-tabs="${key}"><div class="tab-list" role="tablist">${tabs}</div>${panels}</div>\n`;
  }

  #cards(blocks: readonly Block[]): string {
    const items = blocks.flatMap((block) => (block.kind === 'list' ? block.items : []));
    const cards = items.map((item) => {
      const [first] = item;
      const text = first?.kind === 'paragraph' ? first.text.replaceAll('\n', ' ') : '';
      const [, title = '', target = '', description = ''] = CARD.exec(text) ?? [];
      if (title === '') throw new Error(`${this.#page}: a card is not \`[Title](link) — text\`.`);
      this.#note(`${title} ${description}`);
      const { href } = this.#write(target);
      return `<li><a class="card" href="${escapeHtml(href)}"><span class="card-title">${this.#inline(title)}${ICONS.arrow}</span><span class="card-text">${this.#inline(description)}</span></a></li>`;
    });
    return `<ul class="cards">\n${cards.join('\n')}\n</ul>\n`;
  }

  /** The page's first paragraph: its text is the first section's, which search reads. */
  lead(markdown: string): string {
    this.#note(markdown);
    return this.#inline(markdown);
  }

  render(blocks: readonly Block[]): string {
    let html = '';
    let index = 0;
    while (index < blocks.length) {
      const block = blocks[index];
      if (block?.kind === 'directive' && !block.closes) {
        const end = this.#closing(blocks, index, block.name);
        html += this.#group(block.name, blocks.slice(index + 1, end));
        index = end + 1;
        continue;
      }
      html += block === undefined ? '' : this.#block(block);
      index += 1;
    }
    return html;
  }
}

/** The article of `page`, titled `title`, from its first paragraph, `lead`, and its blocks. */
export function renderPage(
  page: string,
  title: string,
  lead: string,
  blocks: readonly Block[],
): Rendered {
  const renderer = new PageRenderer(page, title);
  const leadHtml = renderer.lead(lead);
  const html = renderer.render(blocks);
  return {
    lead: leadHtml,
    html,
    headings: renderer.headings,
    sections: renderer.sections,
    links: renderer.links,
    prompts: renderer.prompts,
  };
}
