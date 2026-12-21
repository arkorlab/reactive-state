import { escapeHtml, replaceLinks } from './text.ts';

/**
 * A line of Markdown as HTML: code spans, links, `**strong**`, `_emphasis_` and `*emphasis*`, and
 * hard line breaks none. Code spans are taken out first, so nothing inside one is read as a mark;
 * every other character is escaped before a mark makes an element of it.
 */

/** How a link's target is written in the page: the caller resolves it against the page. */
export type LinkWriter = (target: string) => { readonly href: string; readonly external: boolean };

/** A character no page writes, which stands for a code span until the marks are read. */
const HOLE = '\0';
const STRONG = /\*\*([^*]+)\*\*/gu;
const EMPHASIS = /(^|[^\p{Letter}\p{Number}_])_([^_\s][^_]*)_(?![\p{Letter}\p{Number}_])/gu;
const STAR_EMPHASIS = /(^|[^*])\*([^*\s][^*]*)\*(?!\*)/gu;
const HOLES = /\0(\d+)\0/gu;

/** How many backticks stand in a row from `at`. */
function runAt(text: string, at: number): number {
  let end = at;
  while (text.charAt(end) === '`') end += 1;
  return end - at;
}

/** Where a run of exactly `length` backticks starts at or after `from`, or -1. */
function closingRun(text: string, from: number, length: number): number {
  let at = text.indexOf('`', from);
  while (at !== -1) {
    const run = runAt(text, at);
    if (run === length) return at;
    at = text.indexOf('`', at + run);
  }
  return -1;
}

/** `markdown` with each code span replaced by a hole, its HTML kept in `spans`. */
function holdCodeSpans(markdown: string, spans: string[]): string {
  let out = '';
  let at = 0;
  let open = markdown.indexOf('`');
  while (open !== -1) {
    const length = runAt(markdown, open);
    const close = closingRun(markdown, open + length, length);
    if (close === -1) break;
    const code = markdown.slice(open + length, close);
    spans.push(`<code>${escapeHtml(code.trim() === '' ? code : code.trim())}</code>`);
    out += `${markdown.slice(at, open)}${HOLE}${String(spans.length - 1)}${HOLE}`;
    at = close + length;
    open = markdown.indexOf('`', at);
  }
  return out + markdown.slice(at);
}

function linkHtml(label: string, target: string, write: LinkWriter): string {
  const { href, external } = write(target.replaceAll('&amp;', '&'));
  const attributes = external ? ' rel="noopener"' : '';
  return `<a href="${escapeHtml(href)}"${attributes}>${label}</a>`;
}

/** `markdown`, one paragraph's or one cell's text, as HTML. */
export function renderInline(markdown: string, write: LinkWriter): string {
  const spans: string[] = [];
  const escaped = escapeHtml(holdCodeSpans(markdown, spans).replaceAll(String.raw`\|`, '|'));
  const html = replaceLinks(escaped, (label, target) => linkHtml(label, target, write))
    .replaceAll(STRONG, '<strong>$1</strong>')
    .replaceAll(EMPHASIS, '$1<em>$2</em>')
    .replaceAll(STAR_EMPHASIS, '$1<em>$2</em>')
    .replaceAll('\n', ' ');
  return html.replaceAll(HOLES, (_match, index: string) => spans[Number(index)] ?? '');
}
