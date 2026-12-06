# docs

Builds the documentation site from the Markdown in [`docs/`](../../docs/README.md).

```bash
pnpm docs:build                 # into dist/docs
pnpm docs:build --out <dir>     # anywhere else
```

A build clears its directory first, so it writes only into a new or empty directory, or one an
earlier build wrote (which holds the `.docs-build` file every build leaves). Any other directory is
refused, its files kept.

The pages link to each other relatively, so the built site opens from the file system
(`dist/docs/index.html`) as well as from any static server. Nothing is fetched, at build time or
when a page is read: search loads its index as a script, and the fonts are the site's own files.

## What it writes

- Each page as HTML, at the path it has under `docs/` (`README.md` is `index.html`), with a copy of
  its Markdown beside it, which the page's **View as Markdown** opens.
- `search-index.js`: every section of every page, which the search dialog (`⌘K`, `Ctrl K` or `/`)
  loads the first time it opens.
- `llms.txt`, which lists each page's Markdown for an agent, and `llms-full.txt`, every page in one
  file.
- `assets/site.css`, `assets/site.js` (the TypeScript in `client/`, its types taken out) and
  `assets/fonts/`: Geist and Geist Mono as variable fonts, the same files the design system's own
  site serves, with their SIL Open Font License (`OFL.txt`).

## Writing a page

A page is GitHub's Markdown, and reads the same on GitHub as on the site. Its `# Title` is the
page's title, and the paragraph right under it is its description: the line under the title, the
page's `<meta name="description">`, and what `llms.txt` says of it. Every page is listed in
`src/nav.ts`; a page under `docs/` that is not, or a link that leads to no page or to no heading of
one, fails the build and names what it found.

The site's components are written so that GitHub shows something sensible for each:

| In the Markdown                                                      | On the site                                                                        |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| ` ```prompt title="…" ` fence                                        | A card with **Copy prompt**, which copies the prompt for the reader's coding agent |
| ` ```ts title="src/db.ts" ` fence                                    | A code block headed by the file's name, with **Copy**                              |
| `<!-- steps -->` … `<!-- /steps -->`                                 | Numbered steps; each `###` inside begins one                                       |
| `<!-- tabs -->` … `<!-- /tabs -->` around titled fences              | Tabs, one per fence, named by its title; the reader's choice is kept across pages  |
| `<!-- cards -->` … `<!-- /cards -->` around `- [Title](link) — text` | A grid of link cards                                                               |
| `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`    | A callout                                                                          |

A prompt is written for an agent that has not read the page: it says what the reader's project is,
links the page's Markdown on `raw.githubusercontent.com` for the agent to read, lists the steps and
the rules it must keep (stop and ask rather than guess, never work around a refusal of the
compiler), and says what to report when it is done.

## The design

The colours, radii and type follow the design system the organization's other sites use: greys of
no chroma, a 0.5rem radius for controls and 0.25rem for what sits inside them, Geist and Geist
Mono, black primary buttons, a 2px outline for focus. Code is highlighted in that one colour, by
weight and by shades of grey (`src/highlight.ts`). The light and dark themes follow the reader's
system until they choose one.

## Checks

`test/` builds the real `docs/` into a temporary directory and checks that every page is written,
every prompt is a card with a copy button, every internal link and anchor resolves, and that
`llms.txt` and `llms-full.txt` hold every page. `pnpm exec tsc --noEmit -p tools/docs` and
`-p tools/docs/client` check the generator and the browser's script.
