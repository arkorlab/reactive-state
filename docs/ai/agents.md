# Build with an AI agent

These docs are written to be read by your coding agent as well as by you. Every page that asks you to
do something has a **Copy prompt** button: paste the prompt into the agent you use (Claude Code,
Cursor, Codex, Copilot, Windsurf, or any other), and it does the work in your repository, following
the page.

## How the prompts work

A prompt names the page it follows by its raw Markdown URL, so the agent reads the same text you do.
Each one:

- says what to build and in which order;
- states the rules the agent must keep, above all where permission checks go;
- tells the agent to ask you before decisions that are yours (which screen, which database, which
  sign-in);
- ends with a check to run (for most, `pnpm exec reactive dev` and two tabs) and what to report
  back.

Read a prompt before you paste it: open **Show prompt** under the button.

## Prompts in these docs

<!-- cards -->

- [Set up reactive-state](../getting-started/quickstart.md) — install, configure and run a first live component.
- [Build the tutorial app](../getting-started/tutorial.md) — a multi-user app with permissions and server operations.
- [Add to an existing app](../guides/adopt-in-existing-app.md) — convert one screen, leave the rest.
- [Set up your database](../guides/drizzle.md) — follow your own PostgreSQL or D1 schema with Drizzle.
- [Connect your sign-in](../guides/authentication.md) — a session source and sign-out.
- [Guard routes](../guides/route-middleware.md) — a route middleware the authority runs.
- [Handle errors and status](../guides/errors-and-status.md) — error boundaries, outcomes, the notice.
- [Prepare for deployment](../guides/deployment.md) — sessions, committed output, CI and secrets.
- [Run without an authority](../guides/no-authority.md) — let your framework render the components.
- [Fix compiler refusals](../guides/troubleshooting.md) — read each refusal and fix it safely.

<!-- /cards -->

## Give your agent standing instructions

Add this to your project's `AGENTS.md` (or `CLAUDE.md`, `.cursor/rules`, `.github/copilot-instructions.md`)
so every task your agent takes on keeps the framework's rules:

```markdown title="AGENTS.md"
## reactive-state

This app uses reactive-state: `.reactive.tsx` components whose state the server owns.
Docs: https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/README.md

- Run the app with `pnpm exec reactive dev`, never `next dev` alone.
- Import the hook as `import { useReactiveState } from '@arkorlab/reactive-state'`, by name. A
  component imports its own modules by `@/…`, never by a relative path.
- The data is the Drizzle schema in `src/schema.ts`; `src/db.ts` is `reactiveDb(schema)`. A component
  binds a column with `db.<table>.where(…).<column>` and reads and writes with `orm`, the app's own
  Drizzle.
- In a `.reactive.tsx` component, authorization goes in the server part, before the first client
  hook. A component with a setter checks that the user may change the data: the authority replays
  that check for every write.
- Server operations check permissions before they write, and write each change as one statement
  whose condition holds the permission.
- Never work around a compiler refusal (casts, renames, moving checks after the states). Read it,
  then fix the code as https://raw.githubusercontent.com/arkorlab/reactive-state/main/docs/guides/troubleshooting.md
  says.
- `.reactive/` and `src/app/api/reactive-state/[...path]/route.ts` are generated: commit them, never
  edit them by hand.
```

## llms.txt

The built site publishes two files for agents and tools that read documentation in bulk:

- **`llms.txt`**: an index of every page, with its title, a one-line summary and a link to its
  Markdown.
- **`llms-full.txt`**: every page's Markdown, in reading order, in one file.

Each page is also served as Markdown beside its HTML (`quickstart.md` beside `quickstart.html`), and
every page has a **Copy page** menu: copy it as Markdown, view the Markdown, or open it in Claude or
ChatGPT with a question about it.

In this repository, the same Markdown lives under [`docs/`](https://github.com/arkorlab/reactive-state/tree/main/docs).
