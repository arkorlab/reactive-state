/**
 * The Markdown these pages are written in, read into blocks: GitHub's own subset — headings,
 * paragraphs, fenced code, lists, tables, quotes and its alerts (`> [!NOTE]`) — and the comments
 * that mark a run of blocks as the site's components (`<!-- steps -->` … `<!-- /steps -->`), which
 * GitHub shows as nothing. What the pages do not write is not read: no setext headings, no
 * indented code, no raw HTML.
 */

export type Align = 'center' | 'left' | 'right' | undefined;

export type Block =
  | { readonly kind: 'callout'; readonly type: string; readonly blocks: readonly Block[] }
  | {
      readonly kind: 'code';
      readonly lang: string;
      readonly title: string | undefined;
      readonly code: string;
    }
  | { readonly kind: 'directive'; readonly name: string; readonly closes: boolean }
  | { readonly kind: 'heading'; readonly level: number; readonly text: string }
  | {
      readonly kind: 'list';
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly (readonly Block[])[];
    }
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'quote'; readonly blocks: readonly Block[] }
  | {
      readonly kind: 'table';
      readonly head: readonly string[];
      readonly align: readonly Align[];
      readonly rows: readonly (readonly string[])[];
    };

/** What one reader made of the lines from where it started, and where the next block starts. */
interface Read {
  readonly block: Block;
  readonly next: number;
}

const TICKS = /^`{3,}/u;
const HEADING = /^#{1,6}(?=\s)/u;
const DIRECTIVE = /^<!--\s*(\/?)([a-z][\da-z-]*)\s*-->$/u;
const LIST_ITEM = /^(\s*)(?:[*-]|(\d+)\.)\s+/u;
const TABLE_DIVIDER = /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?$/u;
const ALERT = /^\[!(caution|important|note|tip|warning)\]$/iu;
const TITLE = /title="([^"]*)"/u;

interface Fence {
  readonly ticks: string;
  readonly lang: string;
  readonly meta: string;
}

/** The opening of a fence: its backticks, its language and what follows it (`title="…"`). */
function fenceOf(line: string): Fence | undefined {
  const trimmed = line.trimStart();
  const ticks = TICKS.exec(trimmed)?.[0];
  if (ticks === undefined) return undefined;
  const rest = trimmed.slice(ticks.length).trim();
  const space = rest.search(/\s/u);
  return space === -1
    ? { ticks, lang: rest, meta: '' }
    : { ticks, lang: rest.slice(0, space), meta: rest.slice(space + 1) };
}

function isBlank(line: string | undefined): boolean {
  return line === undefined || line.trim() === '';
}

/** A line that begins a block of its own, which ends a paragraph above it. */
function beginsBlock(line: string, following: string | undefined): boolean {
  return (
    fenceOf(line) !== undefined ||
    HEADING.test(line) ||
    DIRECTIVE.test(line.trim()) ||
    LIST_ITEM.test(line) ||
    line.startsWith('>') ||
    (line.trimStart().startsWith('|') && TABLE_DIVIDER.test(following?.trim() ?? ''))
  );
}

function readFence(lines: readonly string[], at: number): Read {
  const { ticks, lang, meta } = fenceOf(lines[at] ?? '') ?? { ticks: '```', lang: '', meta: '' };
  const body: string[] = [];
  let index = at + 1;
  while (index < lines.length && lines[index]?.trimStart().startsWith(ticks) !== true) {
    body.push(lines[index] ?? '');
    index += 1;
  }
  const title = TITLE.exec(meta)?.[1];
  return { block: { kind: 'code', lang, title, code: body.join('\n') }, next: index + 1 };
}

function readHeading(lines: readonly string[], at: number): Read {
  const line = lines[at] ?? '';
  const marks = HEADING.exec(line)?.[0] ?? '#';
  const text = line.slice(marks.length).trim();
  return { block: { kind: 'heading', level: marks.length, text }, next: at + 1 };
}

function readDirective(lines: readonly string[], at: number): Read {
  const [, slash = '', name = ''] = DIRECTIVE.exec(lines[at]?.trim() ?? '') ?? [];
  return { block: { kind: 'directive', name, closes: slash === '/' }, next: at + 1 };
}

/**
 * The cells of a table's row: split at each `|` that no backslash escapes. As on GitHub, the
 * backslash of an escaped `|` goes, inside a code span too.
 */
function cellsOf(line: string): string[] {
  const inner = line
    .trim()
    .replace(/^\|/u, '')
    .replace(/(?<!\\)\|$/u, '');
  return inner.split(/(?<!\\)\|/u).map((cell) => cell.trim().replaceAll(String.raw`\|`, '|'));
}

function alignOf(cell: string): Align {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  return left ? 'left' : undefined;
}

function readTable(lines: readonly string[], at: number): Read {
  const head = cellsOf(lines[at] ?? '');
  const align = cellsOf(lines[at + 1] ?? '').map((cell) => alignOf(cell));
  const rows: string[][] = [];
  let index = at + 2;
  while (lines[index]?.trimStart().startsWith('|') === true) {
    rows.push(cellsOf(lines[index] ?? ''));
    index += 1;
  }
  return { block: { kind: 'table', head, align, rows }, next: index };
}

function readQuote(lines: readonly string[], at: number): Read {
  const inner: string[] = [];
  let index = at;
  while (lines[index]?.startsWith('>') === true) {
    inner.push((lines[index] ?? '').replace(/^> ?/u, ''));
    index += 1;
  }
  const alert = ALERT.exec(inner[0]?.trim() ?? '');
  if (alert === null) {
    return { block: { kind: 'quote', blocks: parseBlocks(inner) }, next: index };
  }
  const type = (alert[1] ?? 'note').toLowerCase();
  return { block: { kind: 'callout', type, blocks: parseBlocks(inner.slice(1)) }, next: index };
}

/** The indent an item's own lines take: past its marker and the spaces after it. */
function contentIndentOf(line: string): number {
  return LIST_ITEM.exec(line)?.[0].length ?? 0;
}

/** Whether `line` still belongs to the item whose content stands at `indent`. */
function inItem(line: string, indent: number, following = ''): boolean {
  if (isBlank(line)) {
    return !isBlank(following) && following.length - following.trimStart().length >= indent;
  }
  return line.length - line.trimStart().length >= indent;
}

/** The lines of one item, from its marker's line, taken out of their indent. */
function readItem(lines: readonly string[], at: number): { body: string[]; next: number } {
  const first = lines[at] ?? '';
  const indent = contentIndentOf(first);
  const body = [first.slice(indent)];
  let index = at + 1;
  while (index < lines.length && inItem(lines[index] ?? '', indent, lines[index + 1])) {
    body.push((lines[index] ?? '').slice(indent));
    index += 1;
  }
  return { body, next: index };
}

/** Whether the line at `index`, past blank lines, is another item of a list at `indent`. */
function nextItemAt(lines: readonly string[], index: number, indent: string): number | undefined {
  let at = index;
  while (at < lines.length && isBlank(lines[at])) at += 1;
  const match = LIST_ITEM.exec(lines[at] ?? '');
  return match?.[1] === indent ? at : undefined;
}

function readList(lines: readonly string[], at: number): Read {
  const [, indent = '', number] = LIST_ITEM.exec(lines[at] ?? '') ?? [];
  const items: Block[][] = [];
  let index: number | undefined = at;
  let next = at;
  while (index !== undefined) {
    const item = readItem(lines, index);
    items.push(parseBlocks(item.body));
    next = item.next;
    index = nextItemAt(lines, item.next, indent);
  }
  const ordered = number !== undefined;
  const start = ordered ? Number(number) : 1;
  return { block: { kind: 'list', ordered, start, items }, next };
}

function readParagraph(lines: readonly string[], at: number): Read {
  const text: string[] = [lines[at]?.trim() ?? ''];
  let index = at + 1;
  while (
    index < lines.length &&
    !isBlank(lines[index]) &&
    !beginsBlock(lines[index] ?? '', lines[index + 1])
  ) {
    text.push(lines[index]?.trim() ?? '');
    index += 1;
  }
  return { block: { kind: 'paragraph', text: text.join('\n') }, next: index };
}

/** The reader of the block that begins at `line`. */
function readerOf(
  line: string,
  following: string | undefined,
): (lines: readonly string[], at: number) => Read {
  const trimmed = line.trimStart();
  if (fenceOf(line) !== undefined) return readFence;
  if (HEADING.test(line)) return readHeading;
  if (DIRECTIVE.test(line.trim())) return readDirective;
  if (line.startsWith('>')) return readQuote;
  if (trimmed.startsWith('|') && TABLE_DIVIDER.test(following?.trim() ?? '')) return readTable;
  return LIST_ITEM.test(line) ? readList : readParagraph;
}

/** The blocks of `lines`, in order. */
export function parseBlocks(lines: readonly string[]): Block[] {
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (isBlank(line)) {
      index += 1;
      continue;
    }
    const read = readerOf(line, lines[index + 1])(lines, index);
    blocks.push(read.block);
    index = read.next;
  }
  return blocks;
}

/** The blocks of a page's Markdown. */
export function parseMarkdown(markdown: string): Block[] {
  return parseBlocks(markdown.replaceAll('\r\n', '\n').split('\n'));
}
