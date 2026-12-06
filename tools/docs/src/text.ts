/**
 * What every other module of the generator writes text with: HTML escaped for an element's text
 * and for an attribute, a heading's anchor as GitHub makes it, and JSON safe inside a `<script>`.
 */

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** `text` as an element's text or an attribute's value, each of `& < > " '` escaped. */
export function escapeHtml(text: string): string {
  return text.replaceAll(/[&<>"']/gu, (character) => HTML_ESCAPES[character] ?? character);
}

/**
 * The anchor GitHub gives a heading of `text`: lower case, every character but letters, digits,
 * spaces, `-` and `_` dropped, then each space a `-`. Markdown's own marks (`` ` ``, `*`) are
 * dropped with the rest, so a heading reads the same here as on GitHub.
 */
export function slugOf(text: string): string {
  return text
    .toLowerCase()
    .replaceAll(/[^\p{Letter}\p{Number}\s_-]/gu, '')
    .trim()
    .replaceAll(/\s/gu, '-');
}

/**
 * Anchors for the headings of one page, each made unique as GitHub makes them: a second heading of
 * the same text takes `-1`, a third `-2`.
 */
export class Slugger {
  readonly #seen = new Map<string, number>();

  slug(text: string): string {
    const base = slugOf(text);
    const count = this.#seen.get(base);
    this.#seen.set(base, (count ?? 0) + 1);
    return count === undefined ? base : `${base}-${String(count)}`;
  }
}

/** `value` as JSON that may stand inside a `<script>` element: no `<` closes it early. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', String.raw`\u003c`);
}

/** A link of Markdown, `[label](target)`, where it stands in a text. */
interface LinkAt {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly target: string;
}

/** The first link of `text` at or after `from`: a label with no bracket in it, a target with no space. */
function linkFrom(text: string, from: number): LinkAt | undefined {
  let open = text.indexOf('[', from);
  while (open !== -1) {
    const middle = text.indexOf('](', open + 1);
    const close = middle === -1 ? -1 : text.indexOf(')', middle + 2);
    if (close === -1) return undefined;
    const label = text.slice(open + 1, middle);
    const target = text.slice(middle + 2, close);
    if (label !== '' && target !== '' && !/[[\]]/u.test(label) && !/\s/u.test(target)) {
      return { start: open, end: close + 1, label, target };
    }
    open = text.indexOf('[', open + 1);
  }
  return undefined;
}

/** `text`, each Markdown link in it replaced by what `replace` makes of its label and target. */
export function replaceLinks(
  text: string,
  replace: (label: string, target: string) => string,
): string {
  let out = '';
  let at = 0;
  let link = linkFrom(text, at);
  while (link !== undefined) {
    out += text.slice(at, link.start) + replace(link.label, link.target);
    at = link.end;
    link = linkFrom(text, at);
  }
  return out + text.slice(at);
}

/** The plain text of a line of Markdown: its marks and its links' targets dropped. */
export function plainText(markdown: string): string {
  return replaceLinks(markdown, (label) => label)
    .replaceAll(/[`*]/gu, '')
    .replaceAll(/(^|[^\p{Letter}\p{Number}])_([^_]+)_(?![\p{Letter}\p{Number}])/gu, '$1$2')
    .replaceAll(String.raw`\|`, '|')
    .trim();
}
