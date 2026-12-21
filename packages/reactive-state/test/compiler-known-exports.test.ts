import { createHash } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { KnownModule } from '../src/compiler/known-exports.ts';
import { compileProject, DIGEST_FILE } from '../src/next/compile-on-build.ts';
// This suite compiles the fixture's application of D1 (`reactiveDb` of a Drizzle schema of
// SQLite's tables), its own sources.
import {
  type Application,
  application,
  output,
  source,
  variant,
  variantSource,
} from './fixtures/application.ts';
import { BOARD_ROUTE, clientModule, file, HUB_ROUTE, routeJudgement } from './support/routes.ts';

/**
 * The mechanism of the closed list of the exports the compiler has read (`known-exports.ts`,
 * `known-reads.ts`), given entries here, whatever the list itself names — what it makes of an
 * application is `compiler-library-reads`' to pin — of packages written into the copy of the fixture's
 * application as installed: a `package.json` of a version under its `node_modules`, and no code,
 * which the compile does not read. Each row compiles once, and pins, as `compiler-library-reads`
 * does, whether the board's document is shared, whether the hub keeps its shell, and whether the
 * board's stats are a shared child, with each reason word for word: a listed export of a version
 * the list takes, whose package loads what the entry was read with, is no library read; any other
 * read of a listed module is one, and says why. What a listed maker answers, and what React's and
 * Next.js's do, a module may hold at its top level, whatever reaches it: the route, the shared
 * child and the shell. And the version read is among what the compile read, and so is each
 * package's it loads: a build of another version is another build, and a cached compile compiles
 * again when one is installed, upgraded or removed.
 */

const { ENTRIES } = vi.hoisted(() => {
  const entries: ReadonlyMap<string, KnownModule> = new Map<string, KnownModule>([
    // A package this repository installs nowhere: a copy of the application stands in this package,
    // whose own `node_modules` hold the others for the suite that reads their code
    // (`known-exports-installed.test.tsx`), and where a lookup up the tree would find them.
    ['absent-classes', { exports: { clsx: 'reads' }, package: 'absent-classes', version: '2.1.1' }],
    // One that loads such a package.
    [
      'absent-variants',
      {
        dependencies: { 'absent-classes': '2.1.1' },
        exports: { vary: 'reads' },
        package: 'absent-variants',
        version: '1.0.0',
      },
    ],
    [
      'class-variance-authority',
      {
        dependencies: { clsx: '2.1.1' },
        exports: { cva: 'maker', cx: 'reads' },
        package: 'class-variance-authority',
        version: '0.7.1',
      },
    ],
    ['client-only', { exports: {}, inert: true, package: 'client-only', version: '0.0.1' }],
    ['clsx', { exports: { clsx: 'reads', default: 'reads' }, package: 'clsx', version: '2.1.1' }],
    [
      'lucide-react',
      {
        exports: {},
        otherwise: { but: ['createLucideIcon', 'Icon', 'icons'], kind: 'component' },
        package: 'lucide-react',
        version: '0.577.0',
      },
    ],
    [
      'tailwind-merge',
      { exports: { twMerge: 'reads' }, package: 'tailwind-merge', version: '3.7.3' },
    ],
  ]);
  return { ENTRIES: entries };
});

vi.mock(import('../src/compiler/known-exports.ts'), () => ({ KNOWN_EXPORTS: ENTRIES }));

/** Each case compiles the whole application: past the default, as a loaded machine takes it. */
vi.setConfig({ testTimeout: 60_000 });

type Files = Readonly<Record<string, string>>;

const STATS = 'components/public-board-stats';
const STATS_FILE = `${STATS}.reactive.tsx`;
const LAYOUT = 'app/layout.tsx';
const GUARD = 'app/boards/[projectId]/middleware.ts';
/** A component of the hub's shell, and so of what its judgement reads by declaration alone. */
const CONTENTS = 'components/board-contents';
const CONTENTS_FILE = `${CONTENTS}.reactive.tsx`;

/** What a library refused for its code says, beside what is read of which. */
const UNREAD = 'a library whose code the compile does not read';
/** What a reason adds of a library a `'use client'` module reads. */
const IN_THE_BROWSER =
  'where only the browser runs it, load it by `import()` in the handler or the effect';

/** Why each of the board, the hub's shell and the board's stats is refused; none where it is not. */
interface Answers {
  readonly board: string | undefined;
  readonly shell: string | undefined;
  readonly child: string | undefined;
}

interface Row extends Answers {
  readonly form: string;
  readonly files: () => Promise<Files>;
}

const NONE = undefined;
const UNCHANGED = { board: NONE, child: NONE, shell: NONE } as const;

/** Every judgement around the root layout refused for `reason`, the stats a shared child still. */
function aroundLayout(reason: string): Answers {
  return { board: reason, child: NONE, shell: reason };
}

/** The file of the copy that installs `name` at `version`: its `package.json`, by its path in `src`. */
function installed(name: string, version?: string): Files {
  return {
    [`../node_modules/${name}/package.json`]: JSON.stringify({
      name,
      ...(version !== undefined && { version }),
    }),
  };
}

/** The fixture's root layout rendering `element` after its own controls, of what `imports` import. */
async function rootLayout(element: string, imports: readonly string[]): Promise<string> {
  const own = "import { SessionButtons } from '@/fixture/session-buttons';";
  const text = variant(await source(LAYOUT), own, [...imports, own].join('\n'));
  return variant(text, '<SessionButtons />', `<SessionButtons />\n          ${element}`);
}

/** The root layout rendering `<Badge />` of `controls/badge.tsx`, a Client Component of `lines`. */
async function layoutBadge(...lines: readonly string[]): Promise<Files> {
  return {
    'controls/badge.tsx': clientModule(...lines),
    [LAYOUT]: await rootLayout('<Badge />', ["import { Badge } from '@/controls/badge';"]),
  };
}

/** The root layout calling `clsx` of `specifier`, as `imported` imports it, of `clsx` `version`. */
async function layoutClsx(
  version: string,
  imported = "import { clsx } from 'clsx';",
): Promise<Files> {
  return {
    ...installed('clsx', version),
    [LAYOUT]: await rootLayout("<span className={clsx('demo', 'on')} />", [imported]),
  };
}

/** The root layout calling `join` of `lib/classes.ts`, which `brings` types alone, of `packages`. */
async function layoutTypes(brings: string, packages: Files): Promise<Files> {
  return {
    ...packages,
    [LAYOUT]: await rootLayout("<span className={join(['demo'])} />", [
      "import { join } from '@/lib/classes';",
    ]),
    'lib/classes.ts': file(
      brings,
      '',
      'export function join(values: readonly string[]): string {',
      "  return values.filter(Boolean).join(' ');",
      '}',
    ),
  };
}

/**
 * The board's stats, their server part calling `clsx` of `name`, `clsx` itself but where given, at
 * `version` of their counts, installed in the application's `node_modules`, or in one of the
 * directory `beside` of its sources.
 */
async function statsClsx(version: string, beside?: string, name = 'clsx'): Promise<Files> {
  const own = "import { count, eq, sql } from 'drizzle-orm';";
  let text = variant(await source(STATS_FILE), own, `import { clsx } from '${name}';\n${own}`);
  text = variant(
    text,
    '  const remaining = counts?.remaining ?? 0;\n',
    "  const remaining = counts?.remaining ?? 0;\n  const shown = clsx('n', total > 0 && 'some');\n",
  );
  const place = beside === undefined ? '../' : `${beside}/`;
  return {
    [`${place}node_modules/${name}/package.json`]: JSON.stringify({ name, version }),
    [STATS_FILE]: variant(
      text,
      'data-testid="public-stats"',
      'data-testid="public-stats" data-shown={shown}',
    ),
  };
}

/** The board's stats, showing what `shown` makes of the counts, of what `imported` imports. */
async function statsShowing(imported: string, shown: string): Promise<string> {
  const own = "import { count, eq, sql } from 'drizzle-orm';";
  const text = variant(
    variant(await source(STATS_FILE), own, `${imported}\n${own}`),
    '  const remaining = counts?.remaining ?? 0;\n',
    `  const remaining = counts?.remaining ?? 0;\n  const shown = ${shown};\n`,
  );
  return variant(
    text,
    'data-testid="public-stats"',
    'data-testid="public-stats" data-shown={shown}',
  );
}

/** The contents of the hub's shell, showing what `shown` makes, of what `imported` imports. */
async function contentsShowing(imported: string, shown: string): Promise<string> {
  const own = "import { orm } from '@/db';";
  const text = variant(
    variant(await source(CONTENTS_FILE), own, `${imported}\n${own}`),
    '  const total = counts?.total ?? 0;\n',
    `  const shown = ${shown};\n  const total = counts?.total ?? 0;\n`,
  );
  return variant(
    text,
    'data-testid="board-contents"',
    'data-testid="board-contents" data-shown={shown}',
  );
}

/** `class-variance-authority` at `version`, beside the `clsx` it loads, at `clsx`. */
function variants(version = '0.7.1', clsx = '2.1.1'): Files {
  return { ...installed('class-variance-authority', version), ...installed('clsx', clsx) };
}

/** shadcn/ui's way of a variant, `badge`, held at the top level of `lib/badge.ts`, with `more`. */
function badgeModule(...more: readonly string[]): Files {
  return {
    'lib/badge.ts': file(
      "import { cva } from 'class-variance-authority';",
      '',
      "export const badge = cva('badge', { variants: { tone: { on: 'on', off: 'off' } } });",
      ...more,
    ),
  };
}

/** The layout, the stats and the hub's contents alike calling `badge` of `lib/badge.ts`. */
async function badgeEverywhere(): Promise<Files> {
  const imported = "import { badge } from '@/lib/badge';";
  return {
    [CONTENTS_FILE]: await contentsShowing(imported, "badge({ tone: 'on' })"),
    [LAYOUT]: await rootLayout("<span className={badge({ tone: 'on' })} />", [imported]),
    [STATS_FILE]: await statsShowing(imported, "badge({ tone: total > 0 ? 'on' : 'off' })"),
  };
}

/** The stats and the hub's contents alike showing what `shown` makes of `lib/held.tsx`, of `lines`. */
async function heldBelow(shown: string, ...lines: readonly string[]): Promise<Files> {
  const imported = "import * as held from '@/lib/held';";
  return {
    [CONTENTS_FILE]: await contentsShowing(imported, shown),
    [STATS_FILE]: await statsShowing(imported, shown),
    'lib/held.tsx': file(...lines),
  };
}

/** Why each of the layout, the stats and the hub's contents is refused: `reason`, of its own name. */
function everywhere(reason: (party: string) => string): Answers {
  // The board's root renders the stats, which are read before the layout.
  return { board: reason(STATS), child: reason(STATS), shell: reason(CONTENTS) };
}

/** Why `party` is private that reaches `held` of `lib/held.tsx`, as a child's state by its declaration. */
function stateBelow(name: string): Answers {
  const reason = (party: string): string =>
    `\`${party}\` reaches \`${name}\` of \`lib/held.tsx\`, a module's state that what runs for another viewer may change`;
  return { board: NONE, child: reason(STATS), shell: reason(CONTENTS) };
}

/**
 * A layout that reads `SIZES` of `lib/sizes.ts`, which a route handler's module, no route's
 * judgement reads, hands to `clsx` of `version`.
 */
async function sizesHandedApart(version: string): Promise<Files> {
  return {
    ...installed('clsx', version),
    'app/api/sized/route.ts': file(
      "import { clsx } from 'clsx';",
      '',
      "import { SIZES } from '@/lib/sizes';",
      '',
      'export function GET(): Response {',
      '  return new Response(clsx(SIZES.lg));',
      '}',
    ),
    [LAYOUT]: await rootLayout("<span className={SIZES.sm.join(' ')} />", [
      "import { SIZES } from '@/lib/sizes';",
    ]),
    'lib/sizes.ts': file("export const SIZES = { lg: ['text-lg'], sm: ['text-sm'] };"),
  };
}

/** Why the layout is private that reads `clsx` of `clsx` at `version`, which the list has not read. */
function clsxVersion(version: string): string {
  return `\`${LAYOUT}\` reads \`clsx\` of \`clsx\` ${version}, a version the compile has not read (2.1.1 to 2.1.x)`;
}

/** Why the stats are private whose program, as the compile writes it, loads `clsx` 3.0.0. */
const OUTPUT_VERSION = `\`${STATS}\` reads \`clsx\` of \`clsx\` 3.0.0 where the compile's output loads it, a version the compile has not read (2.1.1 to 2.1.x)`;

const ROWS: readonly Row[] = [
  {
    files: async () => layoutClsx('2.1.1'),
    form: 'the layout calls `clsx` of `clsx` 2.1.1, the version read',
    ...UNCHANGED,
  },
  {
    files: async () => layoutClsx('2.1.9'),
    form: 'the layout calls `clsx` of `clsx` 2.1.9, a later patch',
    ...UNCHANGED,
  },
  {
    files: async () => layoutClsx('2.1.0'),
    form: 'the layout calls `clsx` of `clsx` 2.1.0, an earlier patch',
    ...aroundLayout(clsxVersion('2.1.0')),
  },
  {
    files: async () => layoutClsx('2.2.0'),
    form: 'the layout calls `clsx` of `clsx` 2.2.0, another minor',
    ...aroundLayout(clsxVersion('2.2.0')),
  },
  {
    files: async () => layoutClsx('3.1.1'),
    form: 'the layout calls `clsx` of `clsx` 3.1.1, another major',
    ...aroundLayout(clsxVersion('3.1.1')),
  },
  {
    files: async () => layoutClsx('2.1.2-beta.1'),
    form: 'the layout calls `clsx` of `clsx` 2.1.2-beta.1, a pre-release',
    ...aroundLayout(clsxVersion('2.1.2-beta.1')),
  },
  {
    files: async () => layoutClsx('2.1.1', "import clsx from 'clsx';"),
    form: 'the layout calls the default export of `clsx`, which the entry lists',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        ...installed('clsx', '2.1.1'),
        [LAYOUT]: await rootLayout("<span className={cx('demo')} />", [
          "import { cx } from 'clsx';",
        ]),
      };
    },
    form: 'the layout calls `cx` of `clsx`, an export the entry does not list',
    ...aroundLayout(
      `\`${LAYOUT}\` reads \`cx\` of \`clsx\`, an export the compile has no reading of`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('lucide-react', '0.577.0'),
        [LAYOUT]: await rootLayout('<Check />', ["import { Check } from 'lucide-react';"]),
      };
    },
    form: 'the layout renders `<Check />` of `lucide-react`, an export of the kind of every other',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        ...installed('lucide-react', '0.577.0'),
        [LAYOUT]: await rootLayout("<span>{String(createLucideIcon('x', []))}</span>", [
          "import { createLucideIcon } from 'lucide-react';",
        ]),
      };
    },
    form: 'the layout calls `createLucideIcon` of `lucide-react`, an export the entry leaves out',
    ...aroundLayout(
      `\`${LAYOUT}\` reads \`createLucideIcon\` of \`lucide-react\`, an export the compile has no reading of`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('lucide-react', '0.577.0'),
        [LAYOUT]: await rootLayout('<Icons.Check />', ["import * as Icons from 'lucide-react';"]),
      };
    },
    form: 'the layout renders `<Icons.Check />` of a namespace import of `lucide-react`',
    ...aroundLayout(
      `\`${LAYOUT}\` reads the whole of \`lucide-react\`, a library whose exports the compile reads one by one: import each by its name`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('lucide-react', '0.577.0'),
        [LAYOUT]: await rootLayout('<Icons.Check />', ["import Icons from 'lucide-react';"]),
      };
    },
    form: 'the layout renders `<Icons.Check />` of a default import of `lucide-react`, whose entry lists no default',
    ...aroundLayout(
      `\`${LAYOUT}\` reads the default export of \`lucide-react\`, an export the compile has no reading of`,
    ),
  },
  {
    files: async () => {
      return {
        [LAYOUT]: await rootLayout("<span className={clsx('a', 'b')} />", [
          "import { clsx } from 'absent-classes';",
        ]),
      };
    },
    form: 'the layout calls `clsx` of `absent-classes`, of a package not installed',
    ...aroundLayout(
      `\`${LAYOUT}\` reads \`clsx\` of \`absent-classes\`, a library whose installed version the compile cannot read`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('tailwind-merge'),
        [LAYOUT]: await rootLayout("<span className={twMerge('a', 'b')} />", [
          "import { twMerge } from 'tailwind-merge';",
        ]),
      };
    },
    form: 'the layout calls `twMerge` of `tailwind-merge`, of a package whose `package.json` gives no version',
    ...aroundLayout(
      `\`${LAYOUT}\` reads \`twMerge\` of \`tailwind-merge\`, a library whose installed version the compile cannot read`,
    ),
  },
  {
    files: async () => {
      return {
        '../node_modules/clsx/package.json': JSON.stringify({
          name: 'some-other-package',
          version: '2.1.1',
        }),
        [LAYOUT]: await rootLayout("<span className={clsx('demo')} />", [
          "import { clsx } from 'clsx';",
        ]),
      };
    },
    form: 'the layout calls `clsx` of `clsx`, by which another package is installed (`npm:some-other-package@2.1.1`)',
    ...aroundLayout(
      `\`${LAYOUT}\` reads \`clsx\` of \`clsx\`, by which the package \`some-other-package\` is installed, one the compile has no reading of`,
    ),
  },
  {
    files: async () => {
      return {
        '../node_modules/clsx/package.json': JSON.stringify({ version: '2.1.1' }),
        [LAYOUT]: await rootLayout("<span className={clsx('demo')} />", [
          "import { clsx } from 'clsx';",
        ]),
      };
    },
    form: 'the layout calls `clsx` of `clsx`, whose `package.json` names no package',
    ...aroundLayout(
      `\`${LAYOUT}\` reads \`clsx\` of \`clsx\`, a package whose \`package.json\` gives no name`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('clsx', '2.1.1'),
        ...(await layoutBadge(
          "import 'clsx';",
          '',
          'export function Badge() {',
          '  return <span>badge</span>;',
          '}',
        )),
      };
    },
    form: 'a Client Component the layout renders imports `clsx` for its effect alone, which the entry does not say is inert',
    ...aroundLayout(
      `\`${LAYOUT}\` imports \`clsx\` for its effect alone (in \`controls/badge.tsx\`), which the compile has no reading of`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('client-only', '0.0.1'),
        ...(await layoutBadge(
          "import 'client-only';",
          '',
          'export function Badge() {',
          '  return <span>badge</span>;',
          '}',
        )),
      };
    },
    form: "a Client Component the layout renders imports `'client-only'`, which the entry says is inert",
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        ...installed('client-only', '0.1.0'),
        ...(await layoutBadge(
          "import 'client-only';",
          '',
          'export function Badge() {',
          '  return <span>badge</span>;',
          '}',
        )),
      };
    },
    form: "a Client Component the layout renders imports `'client-only'` of another minor",
    ...aroundLayout(
      `\`${LAYOUT}\` imports \`client-only\` 0.1.0 for its effect alone (in \`controls/badge.tsx\`), a version the compile has not read (0.0.1 to 0.0.x)`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('clsx', '2.1.1'),
        ...(await layoutBadge(
          "import { clsx } from 'clsx';",
          '',
          'export function Badge() {',
          "  return <span className={clsx('badge', 'on')}>badge</span>;",
          '}',
        )),
      };
    },
    form: 'a Client Component the layout renders calls `clsx` as it renders',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        ...installed('clsx', '2.0.0'),
        ...(await layoutBadge(
          "import { clsx } from 'clsx';",
          '',
          'export function Badge() {',
          "  return <span className={clsx('badge', 'on')}>badge</span>;",
          '}',
        )),
      };
    },
    form: 'a Client Component the layout renders calls `clsx` of a version not read',
    ...aroundLayout(
      `\`${LAYOUT}\` reads \`clsx\` of \`clsx\` 2.0.0 (in \`controls/badge.tsx\`), a version the compile has not read (2.1.1 to 2.1.x): ${IN_THE_BROWSER}`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('clsx', '2.1.1'),
        ...installed('tailwind-merge', '3.7.4'),
        [LAYOUT]: await rootLayout("<span className={cn('demo', 'on')} />", [
          "import { cn } from '@/lib/utils';",
        ]),
        'lib/utils.ts': file(
          "import { clsx, type ClassValue } from 'clsx';",
          "import { twMerge } from 'tailwind-merge';",
          '',
          'export function cn(...inputs: ClassValue[]): string {',
          '  return twMerge(clsx(inputs));',
          '}',
        ),
      };
    },
    form: 'the layout calls `cn` of `lib/utils.ts`, of `clsx` and `twMerge` both listed',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        ...installed('clsx', '2.1.1'),
        [LAYOUT]: await rootLayout("<span className={cn('demo', 'on')} />", [
          "import { cn } from '@/lib/utils';",
        ]),
        'lib/utils.ts': file(
          "import { clsx } from 'clsx';",
          "import { format } from 'date-fns';",
          '',
          'export function cn(...inputs: string[]): string {',
          "  return clsx(inputs) + format(new Date(0), 'yyyy');",
          '}',
        ),
      };
    },
    form: 'the layout calls a helper of `clsx`, listed, and of `date-fns`, which the list does not name',
    ...aroundLayout(
      `\`${LAYOUT}\` reads \`format\` of \`date-fns\` (in \`lib/utils.ts\`), ${UNREAD}`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('clsx', '2.1.1'),
        [LAYOUT]: await rootLayout("<span className={clsx('demo')} />", [
          "import { clsx } from '@/lib/utils';",
        ]),
        'lib/utils.ts': file("export { clsx } from 'clsx';"),
      };
    },
    form: "the layout calls `clsx` the application exports again, `export { clsx } from 'clsx'`",
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        ...installed('clsx', '2.1.1'),
        [LAYOUT]: await rootLayout("<span className={clsx('demo')} />", [
          "import { clsx } from '@/lib/utils';",
        ]),
        'lib/utils.ts': file("export * from 'clsx';"),
      };
    },
    form: "the layout calls `clsx` the application exports again whole, `export * from 'clsx'`",
    ...aroundLayout(
      `\`${LAYOUT}\` reads the whole of \`clsx\` (exported again by \`lib/utils.ts\`), a library whose exports the compile reads one by one: write \`export { clsx } from 'clsx'\``,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('lucide-react', '0.577.0'),
        [LAYOUT]: await rootLayout('<Check />', ["import { Check } from '@/lib/icons';"]),
        'lib/icons.ts': file("export * from 'lucide-react';"),
      };
    },
    form: "the layout renders `<Check />` the application exports again whole, `export * from 'lucide-react'`, whose entry names no export",
    ...aroundLayout(
      `\`${LAYOUT}\` reads the whole of \`lucide-react\` (exported again by \`lib/icons.ts\`), a library whose exports the compile reads one by one: export each by its name`,
    ),
  },
  // Types alone, inline: what they name is read nowhere, and the module may be loaded all the same.
  {
    files: async () =>
      layoutTypes("import { type ClassValue } from 'clsx';", installed('clsx', '2.1.1')),
    form: 'a helper the layout calls imports `{ type ClassValue }` of `clsx`, listed',
    ...UNCHANGED,
  },
  {
    files: async () =>
      layoutTypes("export { type ClassValue } from 'clsx';", installed('clsx', '2.1.1')),
    form: 'a helper the layout calls exports `{ type ClassValue }` of `clsx`, listed, again',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return layoutTypes(
        "import { type ReactNode } from 'react';\nimport { type IconNode, type LucideProps } from 'lucide-react';",
        installed('lucide-react', '0.577.0'),
      );
    },
    form: 'a helper the layout calls imports types of `lucide-react`, listed, whose entry names none of them',
    ...UNCHANGED,
  },
  {
    files: async () =>
      layoutTypes("import { type ClassValue } from 'clsx';", installed('clsx', '2.2.0')),
    form: 'a helper the layout calls imports `{ type ClassValue }` of `clsx` of a version not read',
    ...aroundLayout(
      `\`${LAYOUT}\` imports types alone of \`clsx\` 2.2.0 (in \`lib/classes.ts\`) by \`import { type … }\`, which loads it all the same, a version the compile has not read (2.1.1 to 2.1.x): write \`import type { ClassValue }\``,
    ),
  },
  {
    files: async () =>
      layoutTypes("export { type ClassValue } from 'clsx';", installed('clsx', '2.2.0')),
    form: 'a helper the layout calls exports `{ type ClassValue }` of `clsx` of a version not read again',
    ...aroundLayout(
      `\`${LAYOUT}\` reaches types alone of \`clsx\` 2.2.0 (exported again by \`lib/classes.ts\`) by \`export { type … }\`, which loads it all the same, a version the compile has not read (2.1.1 to 2.1.x): write \`export type { ClassValue }\``,
    ),
  },
  {
    files: async () => {
      return layoutTypes(
        "import { type VariantProps } from 'class-variance-authority';",
        variants('0.7.1', '2.2.0'),
      );
    },
    form: 'a helper the layout calls imports `{ type VariantProps }` of `class-variance-authority`, which loads a `clsx` not read',
    ...aroundLayout(
      `\`${LAYOUT}\` imports types alone of \`class-variance-authority\` (in \`lib/classes.ts\`) by \`import { type … }\`, which loads it all the same, and with it \`clsx\` 2.2.0, a version the compile has not read (2.1.1 to 2.1.x): write \`import type { VariantProps }\``,
    ),
  },
  {
    files: async () => layoutTypes("import { type ClassValue } from 'absent-classes';", {}),
    form: 'a helper the layout calls imports `{ type ClassValue }` of `absent-classes`, of a package not installed',
    ...aroundLayout(
      `\`${LAYOUT}\` imports types alone of \`absent-classes\` (in \`lib/classes.ts\`) by \`import { type … }\`, which loads it all the same, a library whose installed version the compile cannot read: write \`import type { ClassValue }\``,
    ),
  },
  {
    files: async () =>
      layoutTypes("import { type Locale } from 'date-fns';", installed('date-fns', '4.4.0')),
    form: 'a helper the layout calls imports `{ type Locale }` of `date-fns`, which the list does not name',
    ...aroundLayout(
      `\`${LAYOUT}\` imports types alone of \`date-fns\` (in \`lib/classes.ts\`) by \`import { type … }\`, which loads it all the same, ${UNREAD}: write \`import type { Locale }\``,
    ),
  },
  {
    files: async () => statsClsx('2.1.1'),
    form: 'a shared child’s server part calls `clsx`, listed',
    ...UNCHANGED,
  },
  {
    // Its `package.json` nearest the source is in range, and the one the program the compile
    // writes into `.reactive` loads is not.
    files: async () => {
      return {
        ...installed('clsx', '3.0.0'),
        ...(await statsClsx('2.1.1', 'components')),
      };
    },
    form: 'a shared child’s server part calls `clsx`, read beside its source, and not where the output loads it',
    board: OUTPUT_VERSION,
    child: OUTPUT_VERSION,
    shell: NONE,
  },
  {
    files: async () => statsClsx('2.1.1', 'components', 'absent-classes'),
    form: 'a shared child’s server part calls `clsx` of `absent-classes`, installed beside its source alone, and nowhere the output loads it',
    board: `\`${STATS}\` reads \`clsx\` of \`absent-classes\` where the compile's output loads it, a library whose installed version the compile cannot read`,
    child: `\`${STATS}\` reads \`clsx\` of \`absent-classes\` where the compile's output loads it, a library whose installed version the compile cannot read`,
    shell: NONE,
  },
  {
    // The copy the output loads is in range, and the one the source's own imports resolve to is
    // not: each copy a place of the code's resolves to must be one the list takes.
    files: async () => {
      return {
        ...(await statsClsx('3.0.0', 'components')),
        ...installed('clsx', '2.1.1'),
      };
    },
    form: 'a shared child’s server part calls `clsx`, read where the output loads it, and not beside its source',
    board: `\`${STATS}\` reads \`clsx\` of \`clsx\` 3.0.0, a version the compile has not read (2.1.1 to 2.1.x)`,
    child: `\`${STATS}\` reads \`clsx\` of \`clsx\` 3.0.0, a version the compile has not read (2.1.1 to 2.1.x)`,
    shell: NONE,
  },
  {
    files: async () => {
      return {
        'lib/node_modules/clsx/package.json': JSON.stringify({ name: 'clsx', version: '2.1.1' }),
        [LAYOUT]: await rootLayout("<span className={clsx('demo')} />", [
          "import { clsx } from '@/lib/utils';",
        ]),
        'lib/utils.ts': file("export { clsx } from 'clsx';"),
      };
    },
    // A module of the application's is loaded from its own place, not the output's: none found
    // there is no reason.
    form: 'the layout calls `clsx` `lib/utils.ts` exports again, installed beside that module alone',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        ...installed('clsx', '3.0.0'),
        'lib/node_modules/clsx/package.json': JSON.stringify({ name: 'clsx', version: '2.1.1' }),
        [LAYOUT]: await rootLayout("<span className={clsx('demo')} />", [
          "import { clsx } from '@/lib/utils';",
        ]),
        'lib/utils.ts': file("export { clsx } from 'clsx';"),
      };
    },
    // Where the output would load it there is another, and that must be one the list takes too.
    form: 'the layout calls `clsx` `lib/utils.ts` exports again, read beside that module, and not where the output loads it',
    ...aroundLayout(
      `\`${LAYOUT}\` reads \`clsx\` of \`clsx\` 3.0.0 where the compile's output loads it (exported again by \`lib/utils.ts\`), a version the compile has not read (2.1.1 to 2.1.x)`,
    ),
  },
  {
    files: async () => statsClsx('2.2.0'),
    form: 'a shared child’s server part calls `clsx` of a version not read',
    board: `\`${STATS}\` reads \`clsx\` of \`clsx\` 2.2.0, a version the compile has not read (2.1.1 to 2.1.x)`,
    child: `\`${STATS}\` reads \`clsx\` of \`clsx\` 2.2.0, a version the compile has not read (2.1.1 to 2.1.x)`,
    shell: NONE,
  },
  {
    files: async () => {
      const guard = await variantSource('v4-middleware', GUARD);
      return {
        ...installed('clsx', '2.1.1'),
        [GUARD]: variant(
          variant(
            guard,
            "import { requirePublishedProject } from '@/publication';",
            "import { clsx } from 'clsx';\nimport { requirePublishedProject } from '@/publication';",
          ),
          'await requirePublishedProject(params.projectId);',
          'await requirePublishedProject(clsx(params.projectId));',
        ),
      };
    },
    form: 'the boards’ route middleware’s guard calls `clsx`, listed',
    ...UNCHANGED,
  },
];

/** Why `party` is private that reads `cva` of `lib/badge.ts`, whose package is `refused`. */
function cvaRefused(refused: string): Answers {
  return everywhere(
    (party) =>
      `\`${party}\` reads \`cva\` of \`class-variance-authority\`${refused.replace('%', ' (in `lib/badge.ts`)')}`,
  );
}

/** What a module holds at its top level of what a maker answers, and what it hands a listed export. */
const MAKER_ROWS: readonly Row[] = [
  {
    files: async () => ({ ...variants(), ...badgeModule(), ...(await badgeEverywhere()) }),
    form: 'the layout, a shared child and the shell’s contents call `badge`, `export const badge = cva(…)`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return {
        ...variants(),
        ...(await badgeEverywhere()),
        'lib/badge.ts': file(
          "import { make } from '@/lib/make';",
          '',
          "export const badge = make('badge', { variants: { tone: { on: 'on', off: 'off' } } });",
        ),
        'lib/make.ts': file("export { cva as make } from 'class-variance-authority';"),
      };
    },
    form: 'the same, of `cva` a module of the application’s exports again by another name',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return heldBelow(
        'String(held.Button.displayName)',
        "import * as React from 'react';",
        '',
        'export const Button = React.forwardRef<HTMLButtonElement>((props, ref) => (',
        '  <button ref={ref} {...props} />',
        '));',
        "Button.displayName = 'Button';",
      );
    },
    form: 'a shared child and the shell’s contents reach `const Button = React.forwardRef(…)`, named as shadcn/ui names it',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return heldBelow(
        'held.label(total)',
        "import { cache } from 'react';",
        '',
        'export const label = cache((n: number) => String(n));',
      );
    },
    form: 'a shared child and the shell’s contents call `label`, `export const label = cache(…)`',
    ...UNCHANGED,
  },
  {
    files: async () => {
      return heldBelow(
        'String(held.Theme !== undefined)',
        "import { createContext } from 'react';",
        '',
        "export const Theme = createContext({ tone: 'on' });",
      );
    },
    // The object is one the module holds, which whoever reads the context under no provider is
    // given.
    form: 'a shared child and the shell’s contents reach a context of a default value written as an object',
    ...stateBelow('Theme'),
  },
  {
    files: async () => {
      return heldBelow(
        'String(held.Rows !== undefined)',
        "import { lazy } from 'react';",
        "import { orm } from '@/db';",
        "import { projects } from '@/schema';",
        '',
        'export const Rows = lazy(async () => {',
        '  const rows = await orm.select().from(projects);',
        '  return { default: () => <p>{rows.length}</p> };',
        '});',
      );
    },
    // What the first render read is what each after it is given, whatever is written since.
    form: 'a shared child and the shell’s contents reach a `lazy` of rows its function reads',
    ...stateBelow('Rows'),
  },
  {
    files: async () => {
      return heldBelow(
        'String(held.Rows !== undefined)',
        "import { lazy } from 'react';",
        "import { db } from '@/db';",
        '',
        'export const Rows = lazy(async () => {',
        '  const rows = db.projects;',
        "  return { default: () => <p>{rows === undefined ? '' : 'rows'}</p> };",
        '});',
      );
    },
    // It calls nothing, and reads the database all the same.
    form: 'a shared child and the shell’s contents reach a `lazy` whose function reads a name of the module’s',
    ...stateBelow('Rows'),
  },
  {
    files: async () => {
      return {
        ...(await heldBelow(
          'String((held.inter.style as unknown as { seen: string[] }).seen)',
          "import { Inter } from 'next/font/google';",
          '',
          "export const inter = Inter({ subsets: ['latin'] });",
          '',
          'function attach(style: object): void {',
          '  Object.assign(style, { seen: [] });',
          '}',
          'attach(inter.style);',
        )),
        'app/api/mark/route.ts': file(
          "import { inter } from '@/lib/held';",
          '',
          'function remember(seen: string[], id: string): void {',
          '  seen.push(id);',
          '}',
          '',
          'export function GET(request: Request): Response {',
          '  remember((inter.style as unknown as { seen: string[] }).seen, request.url);',
          '  return new Response(null);',
          '}',
        ),
      };
    },
    // The one object of a font's: its other names are text.
    form: 'a shared child and the shell’s contents read a list a font’s `style` was given as its module loaded, which a route handler writes',
    ...everywhere(
      (party) =>
        `\`${party}\` reaches \`inter\` of \`lib/held.tsx\`, which it hands on (\`attach(inter.style)\`), so that other code may write it between calls: declare it \`as const\`, or make it in the function that reads it`,
    ),
  },
  {
    files: async () => {
      return {
        ...variants(),
        ...badgeModule('', 'export function mark(id: string) {', '  badge.displayName = id;', '}'),
        ...(await badgeEverywhere()),
      };
    },
    form: 'a function writes a member of `badge`',
    ...everywhere(
      (party) =>
        `\`${party}\` reaches \`badge\` of \`lib/badge.ts\`, which a function of its writes between calls (\`badge.displayName = id\`): keep what changes in the database or in a state`,
    ),
  },
  {
    files: async () => {
      return {
        ...installed('tailwind-variants', '1.0.0'),
        ...(await badgeEverywhere()),
        'lib/badge.ts': file(
          "import { tv } from 'tailwind-variants';",
          '',
          "export const badge = tv({ base: 'badge' });",
        ),
      };
    },
    form: 'the layout, a shared child and the shell’s contents call what a maker of a package the list does not name answers',
    ...everywhere(
      (party) =>
        `\`${party}\` reaches \`badge\` of \`lib/badge.ts\`, what a call answers (\`export const badge = tv({ base: 'badge' })\`), which code may change between calls: make it in the function that reads it`,
    ),
  },
  {
    files: async () => {
      return {
        ...(await badgeEverywhere()),
        '../tsconfig.json': JSON.stringify({
          compilerOptions: {
            jsx: 'react-jsx',
            paths: {
              '@/*': ['./src/*'],
              'class-variance-authority': ['./src/lib/variants.ts'],
            },
          },
        }),
        ...badgeModule(),
        'lib/variants.ts': file(
          'export function cva(base: string, _options: object) {',
          '  const seen: string[] = [];',
          '  return (_props: object): string => {',
          '    seen.push(base);',
          "    return seen.join(' ');",
          '  };',
          '}',
        ),
      };
    },
    form: 'the same of `cva` an alias of the application’s leads to a module of its own',
    ...everywhere(
      (party) =>
        `\`${party}\` reaches \`badge\` of \`lib/badge.ts\`, what a call answers (\`export const badge = cva('badge', { variants: { tone: { on: …\`), which code may change between calls: make it in the function that reads it`,
    ),
  },
  {
    files: async () => {
      return {
        ...variants('0.8.0'),
        ...badgeModule(),
        ...(await badgeEverywhere()),
      };
    },
    // The version, which is what to change, before what the module holds by it.
    form: 'the same of `class-variance-authority` of a version not read',
    ...cvaRefused(' 0.8.0%, a version the compile has not read (0.7.1 to 0.7.x)'),
  },
  {
    files: async () => {
      return {
        ...variants('0.7.1', '2.2.0'),
        ...badgeModule(),
        ...(await badgeEverywhere()),
      };
    },
    form: 'the same of a `class-variance-authority` that loads `clsx` of a version not read with it',
    ...cvaRefused(
      '%, which loads `clsx` 2.2.0, a version the compile has not read (2.1.1 to 2.1.x)',
    ),
  },
  {
    files: async () => {
      return {
        ...variants(),
        ...badgeModule(),
        ...(await badgeEverywhere()),
        '../node_modules/class-variance-authority/node_modules/clsx/package.json': JSON.stringify({
          name: 'clsx',
          version: '3.0.0',
        }),
      };
    },
    // Not the application's own, 2.1.1, which its code does not load.
    form: 'the same of one that loads a `clsx` of its own, of a version not read with it',
    ...cvaRefused(
      '%, which loads `clsx` 3.0.0, a version the compile has not read (2.1.1 to 2.1.x)',
    ),
  },
  {
    files: async () => {
      return {
        ...variants(),
        ...badgeModule(),
        ...(await badgeEverywhere()),
        '../node_modules/clsx/package.json': JSON.stringify({
          name: 'some-other-package',
          version: '2.1.1',
        }),
      };
    },
    form: 'the same of one that loads another package by the name',
    ...cvaRefused(
      '%, which loads `clsx`, by which the package `some-other-package` is installed, one the compile has no reading of',
    ),
  },
  {
    files: async () => {
      return {
        ...installed('absent-variants', '1.0.0'),
        [LAYOUT]: await rootLayout("<span className={vary('a')} />", [
          "import { vary } from 'absent-variants';",
        ]),
      };
    },
    form: 'the layout calls an export whose package loads one that is not installed',
    ...aroundLayout(
      `\`${LAYOUT}\` reads \`vary\` of \`absent-variants\`, which loads \`absent-classes\`, a library whose installed version the compile cannot read`,
    ),
  },
  {
    files: () => {
      return Promise.resolve({
        ...variants(),
        'app/hubs/[projectId]/layout.tsx': file(
          "import { cva } from 'class-variance-authority';",
          "import { clsx } from 'clsx';",
          "import type { ReactNode } from 'react';",
          '',
          "const BASE = ['frame', { on: true }];",
          "const OPTIONS = { variants: { size: { lg: 'lg' } } };",
          '',
          'export default function L({ children }: { children: ReactNode }) {',
          "  const frame = cva(BASE, OPTIONS)({ size: 'lg' });",
          '  return <section className={clsx(BASE, ...BASE, frame)}>{children}</section>;',
          '}',
        ),
      });
    },
    form: 'a layout hands constants to `clsx` and to `cva` as it renders, which hands them on to no one',
    ...UNCHANGED,
  },
  {
    files: async () => sizesHandedApart('2.1.1'),
    form: 'a route handler hands `SIZES`, which the layout reads, to `clsx` of the version read',
    ...UNCHANGED,
  },
  {
    // No route's judgement reads the handler's imports: the version is read where it hands it on.
    files: async () => sizesHandedApart('3.0.0'),
    form: 'a route handler hands `SIZES`, which the layout reads, to `clsx` of a version not read',
    ...aroundLayout(
      'reads `SIZES` of `lib/sizes.ts`, which `app/api/sized/route.ts` hands on (`return new Response(clsx(SIZES.lg))`), so that other code may write it between calls: declare it `as const`, or make it in the function that reads it',
    ),
  },
];

/** Each of `rows` beside its form, which titles its test whole: `%s` keeps it, `$form` cuts it. */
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

/** The digest the record of a cached compile keeps of a file read as `text`. */
function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** What the record of the last cached compile of `root` keeps of the files it read, by their paths. */
function recordedReads(root: string): Readonly<Record<string, string>> {
  const record = JSON.parse(readFileSync(path.join(root, '.reactive', DIGEST_FILE), 'utf8')) as {
    readonly reads: Readonly<Record<string, string>>;
  };
  return record.reads;
}

/**
 * A copy calling `clsx` of `clsx` 2.1.1, compiled by the cached build and compiled again to
 * nothing, kept among `apps` to be removed: its root, and its `package.json` of `clsx`.
 */
async function cached(
  apps: Application[],
): Promise<{ readonly root: string; readonly manifest: string }> {
  const app = await application(await layoutClsx('2.1.1'));
  apps.push(app);
  const manifest = path.join(app.root, 'node_modules/clsx/package.json');

  await expect(compileProject({ projectDir: app.root })).resolves.toMatchObject({ compiled: true });
  await expect(compileProject({ projectDir: app.root })).resolves.toMatchObject({
    compiled: false,
  });

  return { manifest, root: app.root };
}

/** `file` written whole with `text`, its directory made where there is none. */
function written(target: string, text: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
}

/**
 * An application whose components are another package's beside it, `shared`, each package with a
 * `clsx` of its own: a board whose one component calls `clsx`. The component the compile writes
 * loads the application's; its source's imports resolve to `shared`'s.
 */
function besideComponents(): { readonly root: string; readonly project: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'reactive-known-exports-'));
  const project = path.join(root, 'project');
  const shared = path.join(root, 'shared');
  written(path.join(project, 'package.json'), JSON.stringify({ name: 'project', private: true }));
  written(
    path.join(project, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { jsx: 'react-jsx' } }),
  );
  written(
    path.join(shared, 'components/hello.reactive.tsx'),
    file(
      "import { clsx } from 'clsx';",
      '',
      'export default function Hello({ projectId }: { projectId: string }) {',
      "  const shown = clsx('hello', projectId);",
      '  return <p className={shown}>{projectId}</p>;',
      '}',
    ),
  );
  written(
    path.join(project, 'app/boards/[projectId]/page.tsx'),
    file(
      "import Root from '../../../../shared/components/hello.reactive';",
      '',
      'export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {',
      '  const { projectId } = await params;',
      '  return <Root projectId={projectId} />;',
      '}',
    ),
  );
  for (const [place, version] of [
    [shared, '2.1.1'],
    [project, '2.1.5'],
  ] as const) {
    written(
      path.join(place, 'node_modules/clsx/package.json'),
      JSON.stringify({ name: 'clsx', version }),
    );
  }
  return { project, root };
}

/** What the board says of a layout that calls `clsx` 2.1.1, by how `clsx` is in `node_modules`. */
const PLACED = {
  installed: { private: undefined, shared: true },
  linked: {
    private: `\`${LAYOUT}\` reads \`clsx\` of \`clsx\`, a package linked from \`../workspace/clsx\`, whose code the compile cannot tell by its version`,
    shared: false,
  },
} as const;

/**
 * Puts `clsx` 2.1.1 in the `node_modules` of `root`, installed, or linked to a workspace's, of the
 * same bytes. The workspace's is there either way: one added is a change the cached build sees.
 */
function placed(root: string, how: keyof typeof PLACED): void {
  const place = path.join(root, 'node_modules/clsx');
  const workspace = path.join(root, 'workspace/clsx');
  const manifest = JSON.stringify({ name: 'clsx', version: '2.1.1' });
  written(path.join(workspace, 'package.json'), manifest);
  rmSync(place, { force: true, recursive: true });
  if (how === 'linked') {
    symlinkSync(workspace, place, 'dir');
  } else {
    written(path.join(place, 'package.json'), manifest);
  }
}

/** The id of the last cached build of `project`. */
function buildIdOf(project: string): string {
  const manifest = JSON.parse(
    readFileSync(path.join(project, '.reactive/manifest.json'), 'utf8'),
  ) as { readonly buildId: string };
  return manifest.buildId;
}

/** What the last cached compile of `project` says of the board's route. */
function boardOf(project: string): {
  readonly private: string | undefined;
  readonly shared: boolean | undefined;
} {
  const manifest = JSON.parse(
    readFileSync(path.join(project, '.reactive/manifest.json'), 'utf8'),
  ) as Manifested;
  const board = manifest.routes.find((each) => each.route === BOARD_ROUTE.route);
  return { private: board?.private, shared: board?.shared };
}

/** What the board says of a `badge` whose package loads `clsx` at `version`, none read with it. */
function dependencyRefused(version: string): ReturnType<typeof boardOf> {
  return {
    private: `\`${STATS}\` reads \`cva\` of \`class-variance-authority\` (in \`lib/badge.ts\`), which loads \`clsx\` ${version}, a version the compile has not read (2.1.1 to 2.1.x)`,
    shared: false,
  };
}

describe('the closed list of the exports the compiler has read, given entries', () => {
  const { apps, compile } = routeJudgement();

  /** What one compile of `files` answers of the board, the hub's shell and the board's stats. */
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

  describe('of what a route, a guard, a shared child and a shell read', () => {
    it.each(titled(ROWS))('%s', async (_form, row) => {
      await expect(answersOf(await row.files())).resolves.toStrictEqual(expected(row));
    });
  });

  describe('of what a module holds that a maker made, and what it hands a listed export', () => {
    it.each(titled(MAKER_ROWS))('%s', async (_form, row) => {
      await expect(answersOf(await row.files())).resolves.toStrictEqual(expected(row));
    });
  });

  describe('of where the code loads the package', () => {
    it('reads the version where the copy of a custom hook the compile writes loads it', async () => {
      const app = await application({
        ...installed('clsx', '3.0.0'),
        'components/toggle-badge.reactive.tsx': file(
          "import { useToggleLabel } from '@/hooks/use-toggle-label';",
          '',
          'export default function ToggleBadge({ projectId }: { projectId: string }) {',
          '  const [label, toggle] = useToggleLabel(false);',
          '  return <button type="button" className={label} onClick={toggle}>{projectId}</button>;',
          '}',
        ),
        'hooks/node_modules/clsx/package.json': JSON.stringify({ name: 'clsx', version: '2.1.1' }),
        'hooks/use-toggle-label.ts': file(
          "import { clsx } from 'clsx';",
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          '',
          'export function useToggleLabel(initial: boolean) {',
          '  const [on, setOn] = useReactiveState(initial);',
          '  const toggle = () => {',
          '    setOn((value) => !value);',
          '  };',
          "  return [clsx('toggle', on && 'on'), toggle] as const;",
          '}',
        ),
      });
      apps.push(app);
      const compiled = compile(app);

      expect(compiled.refusals.map((refusal) => refusal.message)).toStrictEqual([]);

      const { components } = JSON.parse(output(compiled, app, 'manifest.json')) as Manifested;

      expect(components['components/toggle-badge']).toMatchObject({
        shareable: false,
        unshared: `\`components/toggle-badge\` reads \`clsx\` of \`clsx\` 3.0.0 where the compile's output loads it (in \`hooks/use-toggle-label.ts\`), a version the compile has not read (2.1.1 to 2.1.x)`,
      });
    });

    it('refuses a package linked into `node_modules`, and takes one a package manager stores beside it', async () => {
      const files = await layoutClsx('2.1.1');
      const app = await application(files);
      apps.push(app);
      const place = path.join(app.root, 'node_modules/clsx');
      const manifest = files['../node_modules/clsx/package.json'] ?? '';
      /** The board's reason where `real`, a directory, is what `node_modules/clsx` links to. */
      const linkedTo = (real: string): string | undefined => {
        rmSync(place, { force: true, recursive: true });
        mkdirSync(path.join(app.root, real), { recursive: true });
        writeFileSync(path.join(app.root, real, 'package.json'), manifest);
        symlinkSync(path.join(app.root, real), place, 'dir');
        const compiled = compile(app);
        const { routes } = JSON.parse(output(compiled, app, 'manifest.json')) as Manifested;
        return routes.find((each) => each.route === BOARD_ROUTE.route)?.private;
      };

      expect(linkedTo('node_modules/.pnpm/clsx@2.1.1/node_modules/clsx')).toBeUndefined();
      expect(linkedTo('workspace/clsx')).toBe(
        `\`${LAYOUT}\` reads \`clsx\` of \`clsx\`, a package linked from \`../workspace/clsx\`, whose code the compile cannot tell by its version`,
      );
    });

    it('refuses an import of types alone of a package linked into `node_modules`', async () => {
      const app = await application(
        await layoutTypes("import { type ClassValue } from 'clsx';", installed('clsx', '2.1.1')),
      );
      apps.push(app);
      placed(app.root, 'linked');
      const { routes } = JSON.parse(output(compile(app), app, 'manifest.json')) as Manifested;

      expect(routes.find((each) => each.route === BOARD_ROUTE.route)?.private).toBe(
        `\`${LAYOUT}\` imports types alone of \`clsx\` (in \`lib/classes.ts\`) by \`import { type … }\`, which loads it all the same, a package linked from \`../workspace/clsx\`, whose code the compile cannot tell by its version: write \`import type { ClassValue }\``,
      );
    });

    it('refuses a package that loads one linked into `node_modules`', async () => {
      const app = await application({
        ...variants(),
        ...badgeModule(),
        ...(await badgeEverywhere()),
      });
      apps.push(app);
      placed(app.root, 'linked');
      const { routes } = JSON.parse(output(compile(app), app, 'manifest.json')) as Manifested;

      expect(routes.find((each) => each.route === BOARD_ROUTE.route)?.private).toBe(
        `\`${STATS}\` reads \`cva\` of \`class-variance-authority\` (in \`lib/badge.ts\`), which loads \`clsx\`, a package linked from \`../workspace/clsx\`, whose code the compile cannot tell by its version`,
      );
    });

    it.skipIf(process.getuid?.() === 0)(
      'says a `package.json` it may not read as one whose version it cannot',
      async () => {
        const app = await application(await layoutClsx('2.1.1'));
        apps.push(app);
        const manifest = path.join(app.root, 'node_modules/clsx/package.json');
        chmodSync(manifest, 0o000);
        try {
          const compiled = compile(app);
          const { routes } = JSON.parse(output(compiled, app, 'manifest.json')) as Manifested;

          expect(routes.find((each) => each.route === BOARD_ROUTE.route)?.private).toBe(
            `\`${LAYOUT}\` reads \`clsx\` of \`clsx\`, a library whose installed version the compile cannot read`,
          );
        } finally {
          chmodSync(manifest, 0o644);
        }
      },
    );
  });

  describe('of what the compile reads of the version', () => {
    it('reads the `package.json` of a listed package as a source: another version is another build', async () => {
      const app = await application(await layoutClsx('2.1.1'));
      apps.push(app);
      const manifest = path.join(app.root, 'node_modules/clsx/package.json');
      const first = compile(app);

      expect(first.reads.get(manifest)).toBe(readFileSync(manifest, 'utf8'));

      writeFileSync(manifest, JSON.stringify({ name: 'clsx', version: '2.1.2' }));
      const second = compile(app);

      expect(second.reads.get(manifest)).toBe(readFileSync(manifest, 'utf8'));
      expect(second.buildId).not.toBe(first.buildId);
      expect(second.manifest?.routes).toStrictEqual(first.manifest?.routes);
    });

    it('reads no `package.json` of a module the application imports none of', async () => {
      const app = await application(installed('clsx', '2.1.1'));
      apps.push(app);
      const compiled = compile(app);

      expect(
        [...compiled.reads.keys()].filter((each) =>
          each.endsWith(path.join('clsx', 'package.json')),
        ),
      ).toStrictEqual([]);
    });

    /** The record's path of the `package.json` read. */
    const RECORDED = 'node_modules/clsx/package.json';

    it('compiles a cached build again as the package is upgraded, and records the version read', async () => {
      const { manifest, root } = await cached(apps);

      expect(recordedReads(root)[RECORDED]).toBe(digestOf(readFileSync(manifest, 'utf8')));

      writeFileSync(manifest, JSON.stringify({ name: 'clsx', version: '2.2.0' }));

      await expect(compileProject({ projectDir: root })).resolves.toMatchObject({ compiled: true });
      expect(recordedReads(root)[RECORDED]).toBe(digestOf(readFileSync(manifest, 'utf8')));
    });

    it('compiles a cached build again as the package is removed, and as it is installed again', async () => {
      const { manifest, root } = await cached(apps);
      rmSync(path.dirname(manifest), { force: true, recursive: true });

      await expect(compileProject({ projectDir: root })).resolves.toMatchObject({ compiled: true });
      expect(recordedReads(root)).not.toHaveProperty(RECORDED);

      mkdirSync(path.dirname(manifest), { recursive: true });
      writeFileSync(manifest, JSON.stringify({ name: 'clsx', version: '2.1.1' }));

      await expect(compileProject({ projectDir: root })).resolves.toMatchObject({ compiled: true });
      expect(recordedReads(root)[RECORDED]).toBe(digestOf(readFileSync(manifest, 'utf8')));
    });

    it.each([
      { from: 'installed', to: 'linked' },
      { from: 'linked', to: 'installed' },
    ] as const)(
      'compiles a cached build again as a package $from is one $to, of the same `package.json`',
      async ({ from, to }) => {
        const app = await application(await layoutClsx('2.1.1'));
        apps.push(app);
        const given = { projectDir: app.root };
        placed(app.root, from);

        await expect(compileProject(given)).resolves.toMatchObject({ compiled: true });
        await expect(compileProject(given)).resolves.toMatchObject({ compiled: false });

        const before = buildIdOf(app.root);

        expect(boardOf(app.root)).toStrictEqual(PLACED[from]);

        placed(app.root, to);

        await expect(compileProject(given)).resolves.toMatchObject({ compiled: true });
        expect(boardOf(app.root)).toStrictEqual(PLACED[to]);
        expect(buildIdOf(app.root)).not.toBe(before);
      },
    );

    it('reads the `package.json` of what a listed package loads as a source too', async () => {
      const app = await application({
        ...variants(),
        ...badgeModule(),
        ...(await badgeEverywhere()),
      });
      apps.push(app);
      const loaded = path.join(app.root, 'node_modules/clsx/package.json');
      const first = compile(app);

      expect(first.reads.get(loaded)).toBe(readFileSync(loaded, 'utf8'));

      writeFileSync(loaded, JSON.stringify({ name: 'clsx', version: '2.1.7' }));
      const second = compile(app);

      expect(second.buildId).not.toBe(first.buildId);
      expect(second.manifest?.routes).toStrictEqual(first.manifest?.routes);
    });

    it('compiles a cached build again as what a listed package loads is upgraded, or is another by a link of a store’s', async () => {
      const app = await application({ ...badgeModule(), ...(await badgeEverywhere()) });
      apps.push(app);
      const given = { projectDir: app.root };
      const place = path.join(app.root, 'node_modules/class-variance-authority');
      /** A store's copy of the package, as pnpm keeps one for each `clsx` it loads: its directory. */
      const stored = (copy: string, clsx: string): string => {
        const directory = path.join(app.root, 'node_modules/.pnpm', copy, 'node_modules');
        const packages = { 'class-variance-authority': '0.7.1', clsx };
        for (const [name, version] of Object.entries(packages)) {
          written(path.join(directory, name, 'package.json'), JSON.stringify({ name, version }));
        }
        return path.join(directory, 'class-variance-authority');
      };
      const [read, other] = [stored('cva_read', '2.1.1'), stored('cva_other', '2.2.0')];
      symlinkSync(read, place, 'dir');

      await expect(compileProject(given)).resolves.toMatchObject({ compiled: true });
      await expect(compileProject(given)).resolves.toMatchObject({ compiled: false });
      expect(boardOf(app.root)).toStrictEqual({ private: undefined, shared: true });

      // The `package.json` at each path the first build read is as it was: the link leads
      // elsewhere.
      rmSync(place);
      symlinkSync(other, place, 'dir');

      await expect(compileProject(given)).resolves.toMatchObject({ compiled: true });
      expect(boardOf(app.root)).toStrictEqual(dependencyRefused('2.2.0'));

      writeFileSync(
        path.join(other, '../clsx/package.json'),
        JSON.stringify({ name: 'clsx', version: '2.3.0' }),
      );

      await expect(compileProject(given)).resolves.toMatchObject({ compiled: true });
      expect(boardOf(app.root)).toStrictEqual(dependencyRefused('2.3.0'));
    });

    it('compiles a cached build again as the copy its output loads is upgraded, where its components are another package’s', async () => {
      const { project, root } = besideComponents();
      onTestFinished(() => {
        rmSync(root, { force: true, recursive: true });
      });
      const given = { projectDir: project, src: '../shared/components' };

      await expect(compileProject(given)).resolves.toMatchObject({ compiled: true });
      await expect(compileProject(given)).resolves.toMatchObject({ compiled: false });
      expect(boardOf(project)).toStrictEqual({ private: undefined, shared: true });

      const loaded = path.join(project, 'node_modules/clsx/package.json');
      const reads = recordedReads(project);

      expect(reads['../shared/node_modules/clsx/package.json']).toBeDefined();
      expect(reads['node_modules/clsx/package.json']).toBe(digestOf(readFileSync(loaded, 'utf8')));

      writeFileSync(loaded, JSON.stringify({ name: 'clsx', version: '3.0.0' }));

      await expect(compileProject(given)).resolves.toMatchObject({ compiled: true });
      expect(boardOf(project)).toStrictEqual({
        private:
          "`hello` reads `clsx` of `clsx` 3.0.0 where the compile's output loads it, a version the compile has not read (2.1.1 to 2.1.x)",
        shared: false,
      });
    });
  });
});
