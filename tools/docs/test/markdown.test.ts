import { describe, expect, it } from 'vitest';

import { parseMarkdown } from '../src/blocks.ts';
import { highlight } from '../src/highlight.ts';
import { renderInline } from '../src/inline.ts';
import { plainText, slugOf, Slugger } from '../src/text.ts';

function asIs(target: string): { href: string; external: boolean } {
  return { href: target, external: target.startsWith('https:') };
}

describe('the block reader', () => {
  it('reads a fence with its language and title', () => {
    const [block] = parseMarkdown('```ts title="src/db.ts"\nconst a = 1;\n```');

    expect(block).toStrictEqual({
      kind: 'code',
      lang: 'ts',
      title: 'src/db.ts',
      code: 'const a = 1;',
    });
  });

  it('reads an alert as a callout of its type', () => {
    const [block] = parseMarkdown('> [!WARNING]\n> Mind the token.');

    expect(block).toStrictEqual({
      kind: 'callout',
      type: 'warning',
      blocks: [{ kind: 'paragraph', text: 'Mind the token.' }],
    });
  });

  it('reads the comments that mark a component', () => {
    const blocks = parseMarkdown('<!-- steps -->\n\n### One\n\nText.\n\n<!-- /steps -->');

    expect(blocks.map((block) => block.kind)).toStrictEqual([
      'directive',
      'heading',
      'paragraph',
      'directive',
    ]);
  });

  it('reads a table, its escaped bars kept in their cell as bars', () => {
    const [block] = parseMarkdown('| A | B |\n| --- | ---: |\n| `x \\| y` | 2 |');

    expect(block).toStrictEqual({
      kind: 'table',
      head: ['A', 'B'],
      align: [undefined, 'right'],
      rows: [['`x | y`', '2']],
    });
  });

  it('reads an item of a list across its indented lines and nested list', () => {
    const [block] = parseMarkdown('1. First line\n   goes on.\n   - nested\n2. Second');

    expect(block).toMatchObject({ kind: 'list', ordered: true, start: 1 });
    expect(block?.kind === 'list' ? block.items[0] : []).toStrictEqual([
      { kind: 'paragraph', text: 'First line\ngoes on.' },
      { kind: 'list', ordered: false, start: 1, items: [[{ kind: 'paragraph', text: 'nested' }]] },
    ]);
  });

  it('ends a paragraph where a heading begins', () => {
    const blocks = parseMarkdown('Some text\n## A heading');

    expect(blocks).toStrictEqual([
      { kind: 'paragraph', text: 'Some text' },
      { kind: 'heading', level: 2, text: 'A heading' },
    ]);
  });
});

describe('inline Markdown', () => {
  it('writes code, links and emphasis', () => {
    expect(renderInline('Use `a <b>` in [the guide](g.md), **now** or _later_.', asIs)).toBe(
      'Use <code>a &lt;b&gt;</code> in <a href="g.md">the guide</a>, <strong>now</strong> or <em>later</em>.',
    );
  });

  it('reads nothing inside a code span as a mark', () => {
    expect(renderInline('`[x](y) **z** _w_`', asIs)).toBe('<code>[x](y) **z** _w_</code>');
  });

  it('keeps a span of two backticks whole around one', () => {
    expect(renderInline('`` a ` b ``', asIs)).toBe('<code>a ` b</code>');
  });

  it('leaves underscores inside a name alone', () => {
    expect(renderInline('VIEW_LIMITS and snake_case_name', asIs)).toBe(
      'VIEW_LIMITS and snake_case_name',
    );
  });

  it('marks an external link to open nothing of the page', () => {
    expect(renderInline('[site](https://example.com)', asIs)).toBe(
      '<a href="https://example.com" rel="noopener">site</a>',
    );
  });

  it('takes the label of a link with brackets before it', () => {
    expect(renderInline('[x] then [y](z.md)', asIs)).toBe('[x] then <a href="z.md">y</a>');
  });
});

describe('text', () => {
  it('makes anchors as GitHub does', () => {
    const slugger = new Slugger();

    expect(slugOf('`withReactiveState` options')).toBe('withreactivestate-options');
    expect(slugOf('Writes and operations (REQUEST_LIMITS)')).toBe(
      'writes-and-operations-request_limits',
    );
    expect([slugger.slug('Steps'), slugger.slug('Steps'), slugger.slug('Steps')]).toStrictEqual([
      'steps',
      'steps-1',
      'steps-2',
    ]);
  });

  it("drops a line's marks and its links' targets", () => {
    expect(plainText('See [the `api`](api.md) and **this**.')).toBe('See the api and this.');
  });
});

describe('highlighting', () => {
  it('marks keywords, strings and comments, and escapes the rest', () => {
    expect(highlight("const a = '<b>'; // note", 'ts')).toBe(
      '<span class="tok-k">const</span> a = <span class="tok-s">&#39;&lt;b&gt;&#39;</span>; <span class="tok-c">// note</span>',
    );
  });

  it("reads no keyword in JSX's text", () => {
    expect(highlight('<p>\n  Sign in as Alice\n</p>', 'tsx')).toBe(
      '&lt;p&gt;\n  Sign in as Alice\n&lt;/p&gt;',
    );
    expect(highlight('const m: Map<string, number> = new Map();', 'tsx')).toContain(
      '<span class="tok-k">new</span>',
    );
  });

  it('reads no keyword inside a longer word', () => {
    expect(highlight('constant imports', 'ts')).toBe('constant imports');
  });

  it('leaves a language it does not know as it is, escaped', () => {
    expect(highlight('<x> & y', 'prompt')).toBe('&lt;x&gt; &amp; y');
  });
});
