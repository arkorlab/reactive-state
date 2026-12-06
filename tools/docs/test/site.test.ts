import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { parseMarkdown } from '../src/blocks.ts';
import { htmlPathOf, resolveLink } from '../src/links.ts';
import { pagesInOrder } from '../src/nav.ts';
import { renderPage } from '../src/render.ts';
import { buildSite, type Built, REPO_ROOT } from '../src/site.ts';

const DOCS = path.join(REPO_ROOT, 'docs');

/** The values an HTML document gives the attribute `name`, written ` name="…"`. */
function attributesOf(html: string, name: string): string[] {
  return html
    .split(` ${name}="`)
    .slice(1)
    .map((rest) => rest.slice(0, rest.indexOf('"')));
}

function hrefsOf(html: string): string[] {
  return attributesOf(html, 'href');
}

function idsOf(html: string): Set<string> {
  return new Set(attributesOf(html, 'id'));
}

function render(markdown: string): string {
  return renderPage('guides/example.md', 'Example', '', parseMarkdown(markdown)).html;
}

describe('the components a page is written with', () => {
  it('makes a prompt fence a card with a button that copies it', () => {
    const html = render('```prompt title="Do the thing"\nRead <this> & do it.\n```');

    expect(html).toContain('<p class="prompt-title">Do the thing</p>');
    expect(html).toContain('data-copy-prompt');
    expect(html).toContain('<pre><code>Read &lt;this&gt; &amp; do it.</code></pre>');
  });

  it('makes each third-level heading of a steps run a step', () => {
    const html = render('<!-- steps -->\n\n### One\n\nA.\n\n### Two\n\nB.\n\n<!-- /steps -->');

    expect(html.match(/<li>/gu)).toHaveLength(2);
    expect(html).toMatch(/^<ol class="steps">/u);
  });

  it('keeps a tabs run whole inside a step', () => {
    const html = render(
      '<!-- steps -->\n\n### Install\n\n<!-- tabs -->\n\n```sh title="pnpm"\npnpm add x\n```\n\n```sh title="npm"\nnpm install x\n```\n\n<!-- /tabs -->\n\n<!-- /steps -->',
    );

    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/gu)).toHaveLength(2);
    expect(html).toContain('aria-labelledby="tabs-1-tab-1" hidden');
  });

  it('makes each item of a cards run a link card', () => {
    const html = render(
      '<!-- cards -->\n\n- [State](../concepts/state.md) — What a value is.\n\n<!-- /cards -->',
    );

    expect(html).toContain('<a class="card" href="../concepts/state.html">');
    expect(html).toContain('<span class="card-text">What a value is.</span>');
  });

  it('refuses a component that is never closed', () => {
    expect(() => render('<!-- steps -->\n\n### One')).toThrow(/is never closed/u);
  });
});

describe('links', () => {
  it('leads from one page to another relatively', () => {
    expect(resolveLink('guides/database.md', '../reference/api.md#db').href).toBe(
      '../reference/api.html#db',
    );
    expect(resolveLink('guides/database.md', '../README.md').href).toBe('../index.html');
    expect(htmlPathOf('README.md')).toBe('index.html');
  });

  it('leads out of the documentation to the repository on GitHub', () => {
    expect(resolveLink('concepts/authorization.md', '../../SECURITY.md')).toStrictEqual({
      href: 'https://github.com/arkorlab/reactive-state/blob/main/SECURITY.md',
      repositoryFile: 'SECURITY.md',
      external: true,
    });
  });
});

/** What is wrong with the site built into `out`: each internal link that leads nowhere. */
function brokenHrefs(out: string, built: Built): string[] {
  const problems: string[] = [];
  for (const page of built.pages) {
    const file = path.join(out, htmlPathOf(page.path));
    const internal = hrefsOf(readFileSync(file, 'utf8')).filter((href) => !/^[a-z]+:/u.test(href));
    for (const href of internal) {
      const [target = '', anchor] = href.split('#', 2);
      const resolved = target === '' ? file : path.resolve(path.dirname(file), target);
      const found = existsSync(resolved);
      const headed =
        anchor === undefined ||
        !resolved.endsWith('.html') ||
        (found && idsOf(readFileSync(resolved, 'utf8')).has(anchor));
      if (!found || !headed) problems.push(`${page.path} → ${href}`);
    }
  }
  return problems;
}

/** Each page whose built HTML has not one copy button for each prompt of its Markdown. */
function promptsMissing(out: string, built: Built): string[] {
  return built.pages.flatMap((page) => {
    const fences = page.markdown.split('\n').filter((line) => line.startsWith('```prompt'));
    const html = readFileSync(path.join(out, htmlPathOf(page.path)), 'utf8');
    const buttons = html.split('data-copy-prompt').length - 1;
    return buttons === fences.length
      ? []
      : [`${page.path}: ${String(buttons)} of ${String(fences.length)}`];
  });
}

describe('the built site', () => {
  let out: string;
  let built: Built;

  beforeAll(() => {
    out = mkdtempSync(path.join(tmpdir(), 'docs-site-'));
    built = buildSite({ docs: DOCS, out });
  });

  afterAll(() => {
    rmSync(out, { recursive: true, force: true });
  });

  it('writes every page of the navigation, its Markdown beside it', () => {
    const missing = pagesInOrder().flatMap((page) =>
      [htmlPathOf(page), page].filter((file) => !existsSync(path.join(out, file))),
    );

    expect(missing).toStrictEqual([]);
  });

  it('makes every prompt of the Markdown a card with a copy button', () => {
    expect(promptsMissing(out, built)).toStrictEqual([]);
    expect(built.pages.filter((page) => page.rendered.prompts.length > 0).length).toBeGreaterThan(
      1,
    );
  });

  it('links only to files it wrote, and to headings they have', () => {
    expect(brokenHrefs(out, built)).toStrictEqual([]);
  });

  it('hands agents every page in llms.txt and llms-full.txt', () => {
    const list = readFileSync(path.join(out, 'llms.txt'), 'utf8');
    const full = readFileSync(path.join(out, 'llms-full.txt'), 'utf8');
    const pages = built.pages.map((page) => page.path).filter((page) => page !== 'README.md');
    const home = built.pages.find((page) => page.path === 'README.md');

    expect(pages.filter((page) => !list.includes(`/docs/${page})`))).toStrictEqual([]);
    expect(pages.filter((page) => !full.includes(`/docs/${page} -->`))).toStrictEqual([]);
    expect(home?.description).toMatch(/\S/u);
    expect(list.startsWith(`# reactive-state\n\n> ${home?.description ?? ''}\n`)).toBe(true);
  });

  it('writes the search index and the script as scripts a page loads', () => {
    const index = readFileSync(path.join(out, 'search-index.js'), 'utf8');
    const script = readFileSync(path.join(out, 'assets/site.js'), 'utf8');
    const moduleLines = script
      .split('\n')
      .filter((line) => line.startsWith('export ') || line.startsWith('import '));

    expect(index.startsWith('globalThis.docsSearchIndex = [{"page":')).toBe(true);
    expect(moduleLines).toStrictEqual([]);
    expect(script.trimEnd().endsWith('start();\n})();')).toBe(true);
  });

  it('builds again into the directory it wrote, clearing what it no longer writes', () => {
    writeFileSync(path.join(out, 'stale.html'), 'stale');
    buildSite({ docs: DOCS, out });

    expect(existsSync(path.join(out, 'stale.html'))).toBe(false);
    expect(existsSync(path.join(out, 'index.html'))).toBe(true);
  });
});

describe('a build into a directory no build wrote', () => {
  let out: string;

  beforeAll(() => {
    out = mkdtempSync(path.join(tmpdir(), 'docs-foreign-'));
    writeFileSync(path.join(out, 'kept.txt'), 'kept');
  });

  afterAll(() => {
    rmSync(out, { recursive: true, force: true });
  });

  it('refuses to clear it, and leaves its files', () => {
    expect(() => buildSite({ docs: DOCS, out })).toThrow(
      `${out} holds files that no build of the documentation wrote`,
    );
    expect(readFileSync(path.join(out, 'kept.txt'), 'utf8')).toBe('kept');
    expect(existsSync(path.join(out, 'index.html'))).toBe(false);
  });
});

describe('a build of broken documentation', () => {
  let docs: string;
  let out: string;

  beforeAll(() => {
    docs = mkdtempSync(path.join(tmpdir(), 'docs-src-'));
    out = mkdtempSync(path.join(tmpdir(), 'docs-out-'));
    cpSync(DOCS, docs, { recursive: true });
    appendFileSync(
      path.join(docs, 'guides/database.md'),
      '\nSee [nothing](../nowhere.md) and [x](../concepts/state.md#nope).\n',
    );
    writeFileSync(path.join(docs, 'stray.md'), '# Stray\n');
    writeFileSync(path.join(out, 'kept.txt'), 'kept');
  });

  afterAll(() => {
    rmSync(docs, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  });

  it('names each link that leads nowhere and each page left out, and writes nothing', () => {
    const build = (): unknown => buildSite({ docs, out });

    expect(build).toThrow('docs/stray.md is in no section of `nav.ts`.');
    expect(build).toThrow('docs/guides/database.md: the link ../nowhere.html leads to no page.');
    expect(build).toThrow(
      'docs/guides/database.md: the link ../concepts/state.html#nope names no heading of docs/concepts/state.md.',
    );
    expect(existsSync(path.join(out, 'kept.txt'))).toBe(true);
  });
});
