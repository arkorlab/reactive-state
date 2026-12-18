import { describe, expect, it, vi } from 'vitest';

// This suite compiles the fixture's application of D1 (`reactiveDb` of a Drizzle schema of
// SQLite's tables), its own sources.
import { application, output, source, variant, variantSource } from './fixtures/application.ts';
import { BOARD_ROUTE, clientModule, file, HUB_ROUTE, routeJudgement } from './support/routes.ts';

/**
 * What a compile answers of code that reads a library — a package of no file of the application's
 * but React's, Next.js's, Drizzle's builders' and the framework's — each row a form, written into
 * the fixture's application, and the answers of every judgement it reaches, of one compile: whether
 * the board's document is shared (`/boards/[projectId]`), whether the hub keeps its shell
 * (`/hubs/[projectId]`), and whether the board's stats are a shared child
 * (`components/public-board-stats`), each with its reason word for word.
 *
 * They are the answers by the closed list of the exports the compiler has read (`README.md`, "What an
 * application may import of a package"): a listed
 * export, of a version read, is no library read. Before it was switched on, each read of a
 * listed package here was refused. A change of a verdict, or of a reason's words, changes a row
 * here, which is the record of the change.
 *
 * The compile reads a listed package's `package.json`, looked up as Node looks a package up: of a
 * copy of the application, which stands in this package, what this package installs
 * (`known-exports-installed.test.tsx`), but where a row writes one into the copy's own
 * `node_modules` (`installed`). Of a package the list does not name it reads none.
 */

/** Each case compiles the whole application: past the default, as a loaded machine takes it. */
vi.setConfig({ testTimeout: 60_000 });

type Files = Readonly<Record<string, string>>;

/** The board's shared child, by its id. */
const STATS = 'components/public-board-stats';
const STATS_FILE = `${STATS}.reactive.tsx`;
const ROOT_FILE = 'components/public-board.reactive.tsx';
const LAYOUT = 'app/layout.tsx';
const GUARD = 'app/boards/[projectId]/middleware.ts';

/**
 * What a row pins of a compile: why the board's document is private, why the hub has no shell, and
 * why the board's stats are no shared child — each none where it is shared, kept, or one.
 */
interface Answers {
  readonly board: string | undefined;
  readonly shell: string | undefined;
  readonly child: string | undefined;
}

/** A form, the files that write it into the fixture's application, and what a compile answers of it. */
interface Row extends Answers {
  readonly form: string;
  readonly files: () => Promise<Files>;
}

/** A judgement's answer where it shares, keeps or is one: no reason. */
const NONE = undefined;

/** Each answer none: the fixture's own, of every row that changes nothing a judgement reads. */
const UNCHANGED = { board: NONE, child: NONE, shell: NONE } as const;

/** Every judgement around the root layout refused for `reason`, the stats a shared child still. */
function aroundLayout(reason: string): Answers {
  return { board: reason, child: NONE, shell: reason };
}

/** The board and its stats refused for `reason`, the hub's shell, which renders neither, kept. */
function ofTheChild(reason: string): Answers {
  return { board: reason, child: reason, shell: NONE };
}

/** The file of the copy that installs `name` at `version`: its `package.json`, by its path in `src`. */
function installed(name: string, version: string): Files {
  return { [`../node_modules/${name}/package.json`]: JSON.stringify({ name, version }) };
}

/** A value a module holds at its top level: its name, the module, what it is and the code of it. */
interface Held {
  readonly name: string;
  readonly module: string;
  /** What the value is, as a reason says it: `what a call answers`, `an instance`. */
  readonly kind: string;
  readonly written: string;
}

/** Why the root layout is private that reaches `held`, which code may change between calls. */
function heldOf({ kind, module, name, written }: Held): string {
  return `\`${LAYOUT}\` reaches \`${name}\` of \`${module}\`, ${kind} (\`${written}\`), which code may change between calls: make it in the function that reads it`;
}

/**
 * The fixture's root layout, rendering `element` after its own controls, of what `imports` import
 * besides its own; where `awaited` is given, an async function that runs it ahead of what it
 * returns.
 */
async function rootLayout(
  element: string,
  imports: readonly string[],
  awaited?: string,
): Promise<string> {
  const own = "import { SessionButtons } from '@/fixture/session-buttons';";
  let text = variant(await source(LAYOUT), own, [...imports, own].join('\n'));
  text = variant(text, '<SessionButtons />', `<SessionButtons />\n          ${element}`);
  if (awaited !== undefined) {
    text = variant(
      text,
      'export default function RootLayout({ children }: { readonly children: ReactNode }): ReactNode {\n',
      `export default async function RootLayout({ children }: { readonly children: ReactNode }): Promise<ReactNode> {\n  ${awaited}\n`,
    );
  }
  return text;
}

/** The root layout rendering `<Badge />` of `controls/badge.tsx`, a Client Component of `lines`. */
async function layoutBadge(...lines: readonly string[]): Promise<Files> {
  return {
    'controls/badge.tsx': clientModule(...lines),
    [LAYOUT]: await rootLayout('<Badge />', ["import { Badge } from '@/controls/badge';"]),
  };
}

/**
 * The board's stats, of what `imports` import besides their own, showing what `shown` makes of the
 * counts their server part reads.
 */
async function statsShowing(imports: readonly string[], shown: string): Promise<string> {
  const own = "import { count, eq, sql } from 'drizzle-orm';";
  let text = variant(await source(STATS_FILE), own, [...imports, own].join('\n'));
  text = variant(
    text,
    '  const remaining = counts?.remaining ?? 0;\n',
    `  const remaining = counts?.remaining ?? 0;\n  const shown = ${shown};\n`,
  );
  return variant(
    text,
    'data-testid="public-stats"',
    'data-testid="public-stats" data-shown={shown}',
  );
}

/** A Client Component that calls `clsx` in its `onClick` alone. */
const HANDLER_CLSX = [
  "import { clsx } from 'clsx';",
  '',
  'export function Badge() {',
  "  return <button type=\"button\" onClick={() => console.log(clsx('badge', 'on'))}>badge</button>;",
  '}',
];

/** shadcn/ui's `cn`: `clsx` and `twMerge` of `tailwind-merge`. */
const CN = file(
  "import { clsx, type ClassValue } from 'clsx';",
  "import { twMerge } from 'tailwind-merge';",
  '',
  'export function cn(...inputs: ClassValue[]): string {',
  '  return twMerge(clsx(inputs));',
  '}',
);

/** A helper that joins class names, of what `imported` imports of `clsx`'s types. */
function joinOf(imported: string): string {
  return file(
    imported,
    '',
    'export function join(values: ClassValue[]): string {',
    "  return values.filter(Boolean).join(' ');",
    '}',
  );
}

/** A variant of class names `class-variance-authority` makes as the module loads, as shadcn/ui's are. */
const BADGE_VARIANTS = file(
  "import { cva } from 'class-variance-authority';",
  '',
  "export const badge = cva('badge', { variants: { tone: { on: 'on', off: 'off' } } });",
);

/** shadcn/ui's `Button`, as `asChild` makes it: its child, through `Slot` of `@radix-ui/react-slot`. */
const BUTTON = file(
  "import { Slot } from '@radix-ui/react-slot';",
  "import type { ComponentProps } from 'react';",
  '',
  "export function Button({ asChild = false, ...props }: ComponentProps<'button'> & { asChild?: boolean }) {",
  "  const Shown = asChild ? Slot : 'button';",
  '  return <Shown {...props} />;',
  '}',
);

/** A `cache` of React's, made as the module loads: one of the makers the closed rules know. */
const CACHED_LABEL = file(
  "import { cache } from 'react';",
  '',
  'export const label = cache((n: number) => String(n));',
);

const LAYOUT_ROWS: readonly Row[] = [
  {
    files: () => Promise.resolve({}),
    form: 'the fixture as it is',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return layoutBadge(
        "import { clsx } from 'clsx';",
        '',
        'export function Badge() {',
        "  return <span className={clsx('badge', 'on')}>badge</span>;",
        '}',
      );
    },
    form: 'a Client Component the layout renders calls `clsx` as it renders',
    ...UNCHANGED,
  },
  {
    files: async () => layoutBadge(...HANDLER_CLSX),
    form: 'a Client Component the layout renders calls `clsx` in its `onClick` alone',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return layoutBadge(
        'export function Badge() {',
        "  return <button type=\"button\" onClick={async () => { const { clsx } = await import('clsx'); console.log(clsx('badge')); }}>badge</button>;",
        '}',
      );
    },
    form: "a Client Component the layout renders loads `clsx` by `import('clsx')` in its `onClick`",
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={cn('demo', 'on')} />", [
          "import { cn } from '@/lib/utils';",
        ]),
        'lib/utils.ts': CN,
      };
    },
    form: 'the layout, a Server Component, calls `cn` of `lib/utils.ts` (`clsx` and `twMerge` of `tailwind-merge`)',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout('<Check />', ["import { Check } from 'lucide-react';"]),
      };
    },
    form: 'the layout renders `<Check />` of `lucide-react`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout('<Icons.Check />', ["import * as Icons from 'lucide-react';"]),
      };
    },
    form: "the layout renders `<Icons.Check />` of `import * as Icons from 'lucide-react'`",
    ...aroundLayout(
      '`app/layout.tsx` reads the whole of `lucide-react`, a library whose exports the compile reads one by one: import each by its name',
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout('<Icons.Check />', ["import Icons from 'lucide-react';"]),
      };
    },
    form: "the layout renders `<Icons.Check />` of a default import, `import Icons from 'lucide-react'`",
    ...aroundLayout(
      '`app/layout.tsx` reads the default export of `lucide-react`, an export the compile has no reading of',
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout('<DynamicIcon name="check" />', [
          "import { DynamicIcon } from 'lucide-react/dynamic';",
        ]),
      };
    },
    form: 'the layout renders `<DynamicIcon />` of the subpath `lucide-react/dynamic`',
    ...aroundLayout(
      '`app/layout.tsx` reads `DynamicIcon` of `lucide-react/dynamic`, a library whose code the compile does not read',
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={join(['demo'])} />", [
          "import { join } from '@/lib/classes';",
        ]),
        'lib/classes.ts': joinOf("import { type ClassValue } from 'clsx';"),
      };
    },
    form: 'a helper the layout calls imports `{ type ClassValue }` of `clsx`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout('<span>{nameOf(Check)}</span>', [
          "import { Check } from 'lucide-react';",
          "import { nameOf } from '@/lib/icon';",
        ]),
        'lib/icon.ts': file(
          "import { type LucideIcon } from 'lucide-react';",
          '',
          'export function nameOf(icon: LucideIcon): string {',
          "  return icon.displayName ?? '';",
          '}',
        ),
      };
    },
    form: 'a helper the layout calls imports `{ type LucideIcon }` of `lucide-react`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={join(['demo'])} />", [
          "import { join } from '@/lib/classes';",
        ]),
        'lib/classes.ts': joinOf("import type { ClassValue } from 'clsx';"),
      };
    },
    form: 'a helper the layout calls imports `type { ClassValue }` of `clsx`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={badge({ tone: 'on' })} />", [
          "import { badge } from '@/lib/badge';",
        ]),
        'lib/badge.ts': BADGE_VARIANTS,
      };
    },
    form: 'the layout calls `badge`, `export const badge = cva(…)` of `class-variance-authority`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout('<Button asChild><a href="/">home</a></Button>', [
          "import { Button } from '@/components/ui/button';",
        ]),
        'components/ui/button.tsx': BUTTON,
      };
    },
    form: 'the layout renders a `Button` that renders `<Slot>` of `@radix-ui/react-slot`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span>{String(Slug.safeParse('demo').success)}</span>", [
          "import { Slug } from '@/lib/schema';",
        ]),
        'lib/schema.ts': file(
          "import { z } from 'zod';",
          '',
          'export const Slug = z.string().min(1);',
        ),
      };
    },
    form: 'the layout reads `Slug`, `export const Slug = z.string().min(1)` of `zod`',
    ...aroundLayout(
      heldOf({
        kind: 'what a call answers',
        module: 'lib/schema.ts',
        name: 'Slug',
        written: 'export const Slug = z.string().min(1)',
      }),
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={clsx('demo')} />", [
          "import { clsx } from '@/lib/utils';",
        ]),
        'lib/utils.ts': file("export { clsx } from 'clsx';"),
      };
    },
    form: "the layout calls `clsx` the application exports again, `export { clsx } from 'clsx'` in `lib/utils.ts`",
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={clsx('demo')} />", [
          "import { clsx } from '@/lib/utils';",
        ]),
        'lib/utils.ts': file("export * from 'clsx';"),
      };
    },
    form: "the layout calls `clsx` the application exports again whole, `export * from 'clsx'` in `lib/utils.ts`",
    ...aroundLayout(
      "`app/layout.tsx` reads the whole of `clsx` (exported again by `lib/utils.ts`), a library whose exports the compile reads one by one: write `export { clsx } from 'clsx'`",
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout(
          '<span className={joined} />',
          [],
          "const joined = (await import('clsx')).clsx('demo');",
        ),
      };
    },
    form: "the layout, a Server Component, loads `clsx` by `import('clsx')` as it renders",
    ...aroundLayout(
      '`app/layout.tsx` loads `clsx` by `import()`, a library whose exports the compile reads one by one: import each by its name',
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span>{todos === undefined ? '' : 'todos'}</span>", [
          "import { todos } from '@/schema';",
        ]),
      };
    },
    // Drizzle's builders are no library to what the authority evaluates; what Next.js renders, a
    // layout among it, holds no database, and is said so.
    form: 'the layout reads `todos` of the schema’s module, which imports Drizzle’s builders',
    ...aroundLayout(
      "`app/layout.tsx` reads `sql` of `drizzle-orm` (in `schema.ts`), one of Drizzle's builders, as Next.js renders it, which holds no database: read it in a reactive component's server part, which the authority runs",
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={join(['demo'])} />", [
          "import { join } from '@/lib/classes';",
        ]),
        'lib/classes.ts': file(
          "import { type InferSelectModel } from 'drizzle-orm';",
          '',
          'export type Row = InferSelectModel<never>;',
          'export function join(values: string[]): string {',
          "  return values.join(' ');",
          '}',
        ),
      };
    },
    form: 'a helper the layout calls imports `{ type InferSelectModel }` of `drizzle-orm`, a builder',
    ...aroundLayout(
      '`app/layout.tsx` imports types alone of `drizzle-orm` (in `lib/classes.ts`) by `import { type … }`, which loads it all the same, a library whose code the compile does not read: write `import type { InferSelectModel }`',
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={join(['demo'])} />", [
          "import { join } from '@/lib/classes';",
        ]),
        'lib/classes.ts': file(
          "import 'drizzle-orm';",
          '',
          'export function join(values: string[]): string {',
          "  return values.join(' ');",
          '}',
        ),
      };
    },
    form: 'a helper the layout calls imports `drizzle-orm`, a builder, for its effect alone',
    ...aroundLayout(
      '`app/layout.tsx` imports `drizzle-orm` for its effect alone (in `lib/classes.ts`), a library whose code the compile does not read',
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={join(['demo'])} />", [
          "import { join } from '@/lib/utils';",
        ]),
        'lib/utils.ts': file(
          "export { type ClassValue } from 'clsx';",
          '',
          'export function join(values: string[]): string {',
          "  return values.join(' ');",
          '}',
        ),
      };
    },
    form: "a helper the layout calls exports types alone of `clsx` again, `export { type ClassValue } from 'clsx'`",
    ...UNCHANGED,
  },
  {
    files: async () => {
      return layoutBadge(
        "import 'client-only';",
        '',
        'export function Badge() {',
        '  return <span>badge</span>;',
        '}',
      );
    },
    form: "a Client Component the layout renders imports `'client-only'` for its effect",
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout('<Doc />', ["import { Doc } from '@/docs-source';"]),
        'docs-source.ts': file(
          "export { default as Doc } from '../content/docs/a.mdx?collection=docs';",
        ),
      };
    },
    form: 'the layout renders what a module exports again of a relative specifier that resolves to no file (`../content/docs/a.mdx?collection=docs`)',
    ...aroundLayout(
      '`app/layout.tsx` reaches `../content/docs/a.mdx?collection=docs` (exported again by `docs-source.ts`), a module the compile resolves to no file, and so cannot read',
    ),
  },
];

/** The board's root, its server part calling `clsx` of the project's title, which it shows. */
async function rootCalling(): Promise<string> {
  let text = variant(
    await source(ROOT_FILE),
    "import { requirePublishedProject } from '@/publication';",
    "import { clsx } from 'clsx';\nimport { requirePublishedProject } from '@/publication';",
  );
  text = variant(
    text,
    '  const project = await requirePublishedProject(projectId);\n',
    '  const project = await requirePublishedProject(projectId);\n  const title = clsx(project.title);\n',
  );
  return variant(
    text,
    '<PublicBoardLayout title={project.title}>',
    '<PublicBoardLayout title={title}>',
  );
}

const CHILD_ROWS: readonly Row[] = [
  {
    files: async () => {
      return {
        [STATS_FILE]: await statsShowing(
          ["import { type Locale } from 'date-fns';"],
          "(String(total) satisfies Locale['code'])",
        ),
      };
    },
    // The compile writes the component's imports anew, types alone as `import type`.
    form: 'a shared child imports `{ type Locale }` of `date-fns` in its own file',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [STATS_FILE]: await statsShowing(
          ["import { clsx } from 'clsx';"],
          "clsx('n', total > 0 && 'some')",
        ),
      };
    },
    form: 'a shared child’s server part calls `clsx`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        'controls/badge.tsx': clientModule(...HANDLER_CLSX),
        [STATS_FILE]: variant(
          variant(
            await source(STATS_FILE),
            "import { count, eq, sql } from 'drizzle-orm';",
            "import { Badge } from '@/controls/badge';\nimport { count, eq, sql } from 'drizzle-orm';",
          ),
          '      </p>\n    </section>',
          '      </p>\n      <Badge />\n    </section>',
        ),
      };
    },
    form: 'a shared child renders a Client Component that calls `clsx` in its `onClick` alone',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [ROOT_FILE]: await rootCalling(),
      };
    },
    form: 'the root’s server part calls `clsx`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        'lib/badge.ts': BADGE_VARIANTS,
        [STATS_FILE]: await statsShowing(
          ["import { badge } from '@/lib/badge';"],
          "badge({ tone: total > 0 ? 'on' : 'off' })",
        ),
      };
    },
    form: 'a shared child calls `badge`, `export const badge = cva(…)` of `class-variance-authority`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        'lib/label.ts': CACHED_LABEL,
        [STATS_FILE]: await statsShowing(["import { label } from '@/lib/label';"], 'label(total)'),
      };
    },
    // What a maker of React's answers is no state to the route's view (`MAKERS`), nor, since the
    // makers are read by a declaration too (`module-state.ts`), to a shared child and a shell.
    form: 'a shared child calls `label`, `export const label = cache(…)` of React',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        [STATS_FILE]: variant(
          await source(STATS_FILE),
          "import { count, eq, sql } from 'drizzle-orm';",
          "import { count, eq, sql } from 'drizzle-orm';\nimport { asc } from 'drizzle-orm';",
        ),
      };
    },
    // An import the server part reads nowhere is judged with what Next.js renders, where a builder
    // of Drizzle's is a library, though neither the authority's program nor the root's entry the
    // compile writes imports it: a refusal more than the code needs, pinned as it stands.
    form: 'a shared child imports `asc` of `drizzle-orm` and reads it nowhere',
    ...ofTheChild(
      "`components/public-board-stats` reads `asc` of `drizzle-orm`, one of Drizzle's builders, as Next.js renders it, which holds no database: read it in a reactive component's server part, which the authority runs",
    ),
  },
];

/**
 * The guard of the boards' route middleware, as the fixture's variant `v4-middleware` writes it,
 * its project's id first made by `clsx`.
 */
async function guardCalling(): Promise<string> {
  const text = await variantSource('v4-middleware', GUARD);
  return variant(
    variant(
      text,
      "import { requirePublishedProject } from '@/publication';",
      "import { clsx } from 'clsx';\nimport { requirePublishedProject } from '@/publication';",
    ),
    'await requirePublishedProject(params.projectId);',
    'await requirePublishedProject(clsx(params.projectId));',
  );
}

const GUARD_ROWS: readonly Row[] = [
  {
    files: async () => ({ [GUARD]: await variantSource('v4-middleware', GUARD) }),
    form: 'the boards’ route middleware’s guard of the variant `v4-middleware`, as it is',
    ...UNCHANGED,
  },
  {
    files: async () => ({ [GUARD]: await guardCalling() }),
    form: 'the boards’ route middleware’s guard calls `clsx`',
    ...UNCHANGED,
  },
];

/** Why a read of a package of `version` is refused, past the patches of the minor read: `range`. */
function unreadVersion(range: string): string {
  return `a version the compile has not read (${range})`;
}

/**
 * What stays a library read of a package the list names, or beside one: another version than the
 * one read, of the package or of one it loads, an export that was not read, and a package read and
 * held back. `compiler-known-exports.test.ts` pins the mechanism, of entries of its own; these are
 * of the list as it is, so an entry moved to another version, or given an export, moves them.
 */
const LISTED_ROWS: readonly Row[] = [
  {
    files: async () => {
      return {
        ...installed('clsx', '2.2.0'),
        [LAYOUT]: await rootLayout("<span className={clsx('demo')} />", [
          "import { clsx } from 'clsx';",
        ]),
      };
    },
    form: 'the layout calls `clsx`, installed at 2.2.0, another minor than was read',
    ...aroundLayout(
      `\`app/layout.tsx\` reads \`clsx\` of \`clsx\` 2.2.0, ${unreadVersion('2.1.1 to 2.1.x')}`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('lucide-react', '1.92.0'),
        [LAYOUT]: await rootLayout('<Check />', ["import { Check } from 'lucide-react';"]),
      };
    },
    // The package publishes a minor every few days, and next to no patch: its entry takes one release.
    form: 'the layout renders `<Check />` of `lucide-react`, installed at 1.92.0, the minor after the one read',
    ...aroundLayout(
      `\`app/layout.tsx\` reads \`Check\` of \`lucide-react\` 1.92.0, ${unreadVersion('1.91.0 to 1.91.x')}`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('class-variance-authority', '0.7.1'),
        ...installed('clsx', '2.2.0'),
        'lib/badge.ts': BADGE_VARIANTS,
        [STATS_FILE]: await statsShowing(
          ["import { badge } from '@/lib/badge';"],
          "badge({ tone: total > 0 ? 'on' : 'off' })",
        ),
      };
    },
    form: 'a shared child calls `badge`, `export const badge = cva(…)`, where `class-variance-authority` loads `clsx` 2.2.0',
    ...ofTheChild(
      `\`${STATS}\` reads \`cva\` of \`class-variance-authority\` (in \`lib/badge.ts\`), which loads \`clsx\` 2.2.0, ${unreadVersion('2.1.1 to 2.1.x')}`,
    ),
  },
  {
    files: async () => {
      return await layoutBadge(
        "import { clsx } from 'clsx';",
        '',
        "const ITEM = clsx('rounded', 'border');",
        '',
        'export function Badge() {',
        '  return <span className={ITEM} />;',
        '}',
      );
    },
    // What a listed export that only reads answers is held as any call's answer is: an over-refusal.
    form: 'a Client Component of the layout holds `const ITEM = clsx(…)` at its module’s top level',
    ...aroundLayout(
      heldOf({
        kind: 'what a call answers',
        module: 'controls/badge.tsx',
        name: 'ITEM',
        written: "const ITEM = clsx('rounded', 'border')",
      }),
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={merge('p-1 p-2')} />", [
          "import { merge } from '@/lib/merge';",
        ]),
        'lib/merge.ts': file(
          "import { extendTailwindMerge } from 'tailwind-merge';",
          '',
          "export const merge = extendTailwindMerge({ prefix: 'tw' });",
        ),
      };
    },
    // What it answers keeps a memo of the application's own configuration: an export not read.
    form: 'the layout calls `merge`, `export const merge = extendTailwindMerge(…)` of `tailwind-merge`',
    ...aroundLayout(
      '`app/layout.tsx` reads `extendTailwindMerge` of `tailwind-merge` (in `lib/merge.ts`), an export the compile has no reading of',
    ),
  },
  {
    files: async () => {
      return {
        'components/ui/button.tsx': variant(
          BUTTON,
          "import { Slot } from '@radix-ui/react-slot';",
          "import { Slot as Slots } from 'radix-ui';\nconst Slot = Slots.Root;",
        ),
        [LAYOUT]: await rootLayout('<Button asChild><a href="/">home</a></Button>', [
          "import { Button } from '@/components/ui/button';",
        ]),
      };
    },
    form: 'the layout renders a `Button` of `Slot.Root` of `radix-ui`, read and held back',
    ...aroundLayout(
      '`app/layout.tsx` reads `Slot` of `radix-ui` (in `components/ui/button.tsx`), a library whose code the compile does not read',
    ),
  },
];

/**
 * What must stay refused whatever list of exports is added: what reads the clock, the time zone or
 * the locale, chance, a cache a data client keeps, the session through an authentication library,
 * and an ORM other than Drizzle, whose queries the authority does not follow. No entry may ever
 * change one of these rows to shared. Each is asked twice: its package installed nowhere a copy
 * finds it, and installed in the copy (`REFUSED_PACKAGES`), so that none is refused for the lack of
 * it alone.
 */
const REFUSED_ROWS: readonly Row[] = [
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span>{format(new Date(0), 'yyyy-MM-dd')}</span>", [
          "import { format } from 'date-fns';",
        ]),
      };
    },
    form: "the layout renders `format(new Date(0), 'yyyy-MM-dd')` of `date-fns`, of the time zone",
    ...aroundLayout(
      '`app/layout.tsx` reads `format` of `date-fns`, a library whose code the compile does not read',
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout('<span>{formatDistanceToNow(new Date(0))}</span>', [
          "import { formatDistanceToNow } from 'date-fns';",
        ]),
      };
    },
    form: 'the layout renders `formatDistanceToNow(new Date(0))` of `date-fns`, of the clock',
    ...aroundLayout(
      '`app/layout.tsx` reads `formatDistanceToNow` of `date-fns`, a library whose code the compile does not read',
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout('<span data-id={nanoid()} />', [
          "import { nanoid } from 'nanoid';",
        ]),
      };
    },
    form: 'the layout renders `nanoid()`, of chance',
    ...aroundLayout(
      '`app/layout.tsx` reads `nanoid` of `nanoid`, a library whose code the compile does not read',
    ),
  },
  {
    files: async () => {
      return {
        'controls/providers.tsx': clientModule(
          "import { QueryClient, QueryClientProvider } from '@tanstack/react-query';",
          "import type { ReactNode } from 'react';",
          '',
          'const client = new QueryClient();',
          '',
          'export function Providers({ children }: { readonly children?: ReactNode }) {',
          '  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;',
          '}',
        ),
        [LAYOUT]: await rootLayout('<Providers />', [
          "import { Providers } from '@/controls/providers';",
        ]),
      };
    },
    // Refused by what the module holds, before the library is asked.
    form: 'a Client Component’s module the layout renders makes `const client = new QueryClient()` of `@tanstack/react-query`',
    ...aroundLayout(
      heldOf({
        kind: 'an instance',
        module: 'controls/providers.tsx',
        name: 'client',
        written: 'const client = new QueryClient()',
      }),
    ),
  },
  {
    files: async () => {
      return {
        'controls/providers.tsx': clientModule(
          "import { QueryClient, QueryClientProvider } from '@tanstack/react-query';",
          "import { type ReactNode, useState } from 'react';",
          '',
          'export function Providers({ children }: { readonly children?: ReactNode }) {',
          '  const [client] = useState(() => new QueryClient());',
          '  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;',
          '}',
        ),
        [LAYOUT]: await rootLayout('<Providers />', [
          "import { Providers } from '@/controls/providers';",
        ]),
      };
    },
    form: 'a Client Component the layout renders makes its `QueryClient` of `@tanstack/react-query` in a state’s initializer',
    ...aroundLayout(
      '`app/layout.tsx` reads `QueryClient` and `QueryClientProvider` of `@tanstack/react-query` (in `controls/providers.tsx`), a library whose code the compile does not read: where only the browser runs it, load it by `import()` in the handler or the effect',
    ),
  },
  {
    files: async () => {
      return layoutBadge(
        "import useSWR from 'swr';",
        '',
        'export function Badge() {',
        "  const { data } = useSWR<string>('/api/badge');",
        '  return <span>{data}</span>;',
        '}',
      );
    },
    // Of a key alone, its fetcher an `SWRConfig`'s: a fetcher written beside it that calls `fetch`
    // is refused for `fetch` first.
    form: "a Client Component the layout renders reads `useSWR('/api/badge')` of `swr`",
    ...aroundLayout(
      '`app/layout.tsx` reads the default export of `swr` (in `controls/badge.tsx`), a library whose code the compile does not read: where only the browser runs it, load it by `import()` in the handler or the effect',
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout(
          '<span>{session?.user.name}</span>',
          ["import { headers } from 'next/headers';", "import { auth } from '@/lib/auth';"],
          'const session = await auth.api.getSession({ headers: await headers() });',
        ),
        'lib/auth.ts': file(
          "import { betterAuth } from 'better-auth';",
          '',
          'export const auth = betterAuth({});',
        ),
      };
    },
    // Refused by what the module holds, before the library or the request is asked.
    form: 'the layout calls `auth.api.getSession({ headers: await headers() })`, `auth` of a module that imports `better-auth`',
    ...aroundLayout(
      heldOf({
        kind: 'what a call answers',
        module: 'lib/auth.ts',
        name: 'auth',
        written: 'export const auth = betterAuth({})',
      }),
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout(
          '<span>{session?.user.name}</span>',
          ["import { headers } from 'next/headers';", "import { sessionOf } from '@/lib/session';"],
          'const session = await sessionOf(await headers());',
        ),
        'lib/session.ts': file(
          "import { betterAuth } from 'better-auth';",
          '',
          'export async function sessionOf(headers: Headers) {',
          '  return betterAuth({}).api.getSession({ headers });',
          '}',
        ),
      };
    },
    form: 'the layout calls a helper that asks `better-auth` for the session of the request’s headers, its module holding nothing',
    ...aroundLayout(
      '`app/layout.tsx` reads `betterAuth` of `better-auth` (in `lib/session.ts`), a library whose code the compile does not read',
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout(
          '<span>{projects}</span>',
          ["import { prisma } from '@/lib/prisma';"],
          'const projects = await prisma.project.count();',
        ),
        'lib/prisma.ts': file(
          "import { PrismaClient } from '@prisma/client';",
          '',
          'export const prisma = new PrismaClient();',
        ),
      };
    },
    // Refused by what the module holds, before the library is asked.
    form: 'the layout counts through `new PrismaClient()` of `@prisma/client`, an ORM other than Drizzle',
    ...aroundLayout(
      heldOf({
        kind: 'an instance',
        module: 'lib/prisma.ts',
        name: 'prisma',
        written: 'export const prisma = new PrismaClient()',
      }),
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout(
          '<span>{projects}</span>',
          ["import { PrismaClient } from '@prisma/client';"],
          'const projects = await new PrismaClient().project.count();',
        ),
      };
    },
    form: 'the layout counts through a `new PrismaClient()` of `@prisma/client` it makes as it renders',
    ...aroundLayout(
      '`app/layout.tsx` reads `PrismaClient` of `@prisma/client`, a library whose code the compile does not read',
    ),
  },
];

/** Each package those rows read, as a copy would have it installed. */
const REFUSED_PACKAGES: Files = {
  ...installed('@prisma/client', '7.0.0'),
  ...installed('@tanstack/react-query', '5.90.0'),
  ...installed('better-auth', '1.7.23'),
  ...installed('date-fns', '4.4.0'),
  ...installed('nanoid', '5.1.16'),
  ...installed('swr', '2.5.1'),
};

/**
 * Each of `rows` beside its form, which titles its test whole: `%s` keeps it, where `$form` would
 * cut it.
 */
function titled(rows: readonly Row[]): (readonly [string, Row])[] {
  return rows.map((row) => [row.form, row] as const);
}

/** The route and component entries of a manifest a row reads. */
interface Manifested {
  readonly routes: readonly {
    readonly route: string;
    readonly shared?: boolean;
    readonly private?: string;
    readonly shell?: unknown;
    readonly unshelled?: string;
  }[];
  readonly components: Readonly<
    Record<string, { readonly shareable: boolean; readonly unshared?: string }>
  >;
}

/** What `answersOf` answers where a compile answers `row`. */
function expected(row: Answers): unknown {
  return {
    board: { private: row.board, shared: row.board === NONE },
    child: { shareable: row.child === NONE, unshared: row.child },
    shell: {
      shell: row.shell === NONE ? HUB_ROUTE.shell : undefined,
      unshelled: row.shell,
    },
  };
}

describe('what a compile answers of code that reads a library', () => {
  const { apps, compile } = routeJudgement();

  /**
   * What one compile of `files` answers: the board's route, shared or why not; the hub's shell, of
   * its contents or why none; and the board's stats, a shared child or why not — each judgement
   * whole, its verdict and its reason, so that a verdict and its reason never part.
   */
  async function answersOf(files: Files): Promise<unknown> {
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals.map((refusal) => refusal.message)).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifested;
    const board = manifest.routes.find((each) => each.route === BOARD_ROUTE.route);
    const hub = manifest.routes.find((each) => each.route === HUB_ROUTE.route);
    const stats = manifest.components[STATS];
    return {
      board: { private: board?.private, shared: board?.shared },
      child: { shareable: stats?.shareable, unshared: stats?.unshared },
      shell: { shell: hub?.shell, unshelled: hub?.unshelled },
    };
  }

  describe('read by the root layout', () => {
    it.each(titled(LAYOUT_ROWS))('%s', async (_form, row) => {
      await expect(answersOf(await row.files())).resolves.toStrictEqual(expected(row));
    });
  });

  describe('read by a shared child or the root', () => {
    it.each(titled(CHILD_ROWS))('%s', async (_form, row) => {
      await expect(answersOf(await row.files())).resolves.toStrictEqual(expected(row));
    });
  });

  describe('read by a route middleware’s guard', () => {
    it.each(titled(GUARD_ROWS))('%s', async (_form, row) => {
      await expect(answersOf(await row.files())).resolves.toStrictEqual(expected(row));
    });
  });

  describe('of a package the list names, refused still', () => {
    it.each(titled(LISTED_ROWS))('%s', async (_form, row) => {
      await expect(answersOf(await row.files())).resolves.toStrictEqual(expected(row));
    });
  });

  // These must stay refused whatever list of exports is added, of any package, at any version:
  // a row here that becomes shared is a leak, never an improvement.
  describe('what must stay refused', () => {
    it.each(titled(REFUSED_ROWS))('%s', async (_form, row) => {
      await expect(answersOf(await row.files())).resolves.toStrictEqual(expected(row));
    });

    it.each(titled(REFUSED_ROWS))('%s, its package installed', async (_form, row) => {
      const files = { ...REFUSED_PACKAGES, ...(await row.files()) };

      await expect(answersOf(files)).resolves.toStrictEqual(expected(row));
    });
  });
});
