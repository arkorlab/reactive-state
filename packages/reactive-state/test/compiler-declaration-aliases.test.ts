import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { application, output, source, variant } from './fixtures/application.ts';
import { BOARD_ROUTE, file, HUB_ROUTE, routeJudgement } from './support/routes.ts';

/**
 * A package an application gives its types by an alias of `tsconfig.json` to a declaration,
 * `"untyped-clock": ["./src/types/untyped-clock.d.ts"]`: the code that imports it loads the package,
 * as both of Next.js's bundlers pass over such a target, or the module a later target names. So what
 * the compile judges reads that, and so does the authority, as it loads one (`resolveAlias`).
 */

/** Each case compiles the whole application: past the default, as a loaded machine takes it. */
vi.setConfig({ testTimeout: 60_000 });

type Files = Readonly<Record<string, string>>;

const LAYOUT = 'app/layout.tsx';
const UNREAD = 'a library whose code the compile does not read';

/** The `tsconfig.json` of the copy, by its path in `src`, with `paths` beside the application's. */
function aliasing(paths: Readonly<Record<string, readonly string[]>>): Files {
  return {
    '../tsconfig.json': JSON.stringify({
      compilerOptions: { jsx: 'react-jsx', paths: { '@/*': ['./src/*'], ...paths } },
    }),
  };
}

/** The types of a package that has none, where the application holds them. */
const TYPES: Files = {
  'types/untyped-clock.d.ts': file(
    'export type Stamp = string;',
    'export declare function now(): Stamp;',
  ),
};

/** The root layout that shows `shown` after its own controls, of what `line` imports. */
async function layoutShowing(shown: string, line: string): Promise<Files> {
  const own = "import { SessionButtons } from '@/fixture/session-buttons';";
  const imported = variant(await source(LAYOUT), own, [line, own].join('\n'));
  return {
    [LAYOUT]: variant(imported, '<SessionButtons />', `<SessionButtons />\n          ${shown}`),
  };
}

describe('a package an alias gives its types alone', () => {
  const { apps, compile } = routeJudgement();

  /** Why the board's document is private and the hub has no shell, of a compile of `files`. */
  async function answersOf(files: Files): Promise<readonly (string | undefined)[]> {
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const { routes } = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly {
        readonly private?: string;
        readonly route: string;
        readonly unshelled?: string;
      }[];
    };
    const of = (route: string) => routes.find((each) => each.route === route);
    return [of(BOARD_ROUTE.route)?.private, of(HUB_ROUTE.route)?.unshelled];
  }

  it.each([
    { paths: { 'untyped-clock': ['./src/types/untyped-clock.d.ts'] }, way: 'its own name' },
    { paths: { '*': ['./src/types/*.d.ts'] }, way: 'every name' },
  ])('is a library to the layout that calls it, aliased by $way', async ({ paths }) => {
    const reason = `\`${LAYOUT}\` reads \`now\` of \`untyped-clock\`, ${UNREAD}`;

    await expect(
      answersOf({
        ...aliasing(paths),
        ...TYPES,
        ...(await layoutShowing('<i>{now()}</i>', "import { now } from 'untyped-clock';")),
      }),
    ).resolves.toStrictEqual([reason, reason]);
  });

  it('is one to a helper the layout calls, which names it', async () => {
    const reason = `\`${LAYOUT}\` reads \`now\` of \`untyped-clock\` (in \`lib/clock.ts\`), ${UNREAD}`;

    await expect(
      answersOf({
        ...aliasing({ 'untyped-clock': ['./src/types/untyped-clock.d.ts'] }),
        ...TYPES,
        'lib/clock.ts': file(
          "import { now } from 'untyped-clock';",
          '',
          'export function clock(): string {',
          '  return now();',
          '}',
        ),
        ...(await layoutShowing('<i>{clock()}</i>', "import { clock } from '@/lib/clock';")),
      }),
    ).resolves.toStrictEqual([reason, reason]);
  });

  it.each([
    { code: "return 'noon';", reason: undefined, what: 'that reads nothing' },
    {
      code: 'return String(Date.now());',
      reason: `\`${LAYOUT}\` reads \`Date\`, an input nothing tracks`,
      what: 'that reads the clock',
    },
  ])('is read of a later target, a module of the application’s $what', async ({ code, reason }) => {
    await expect(
      answersOf({
        ...aliasing({
          'untyped-clock': ['./src/types/untyped-clock.d.ts', './src/lib/clock.ts'],
        }),
        ...TYPES,
        'lib/clock.ts': file('export function now(): string {', `  ${code}`, '}'),
        ...(await layoutShowing('<i>{now()}</i>', "import { now } from 'untyped-clock';")),
      }),
    ).resolves.toStrictEqual([reason, reason]);
  });

  it.each([
    {
      line: "import type { Stamp } from 'untyped-clock';",
      what: 'an import of its types, by `import type`',
    },
    {
      line: "import '@/types/untyped-clock.d.ts';\ntype Stamp = string;",
      what: 'a declaration of the application’s, imported as itself',
    },
  ])('takes $what', async ({ line }) => {
    await expect(
      answersOf({
        ...aliasing({ 'untyped-clock': ['./src/types/untyped-clock.d.ts'] }),
        ...TYPES,
        ...(await layoutShowing("<i>{'now' satisfies Stamp}</i>", line)),
      }),
    ).resolves.toStrictEqual([undefined, undefined]);
  });
});

describe('the types an alias’s declaration gives', () => {
  const { apps, compile } = routeJudgement();

  it.each([
    { id: 'string', refusals: [], what: 'takes a list’s key of text' },
    {
      id: 'string | undefined',
      refusals: [expect.stringContaining("The key of a list's item")],
      what: 'refuses one that may be undefined',
    },
  ])(
    'are read of it, ahead of the module a later target names: $what',
    async ({ id, refusals }) => {
      const app = await application({
        ...aliasing({ panels: ['./src/types/panels.d.ts', './src/lib/panels.ts'] }),
        'components/panels.reactive.tsx': file(
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          "import type { Panel } from 'panels';",
          "import TodoCommands from '@/components/todo-commands.reactive';",
          'export default function Panels({ projectId, first }: {',
          '  projectId: string;',
          '  first: readonly Panel[];',
          '}) {',
          '  const [selected, setSelected] = useReactiveState(first);',
          '  return (',
          '    <section>',
          '      <button onClick={() => setSelected(first)}>reset</button>',
          '      {selected.map((panel) => (',
          '        <TodoCommands key={panel.id} projectId={projectId} id="t1" />',
          '      ))}',
          '    </section>',
          '  );',
          '}',
        ),
        'lib/panels.ts': 'export interface Panel { readonly [key: string]: unknown }\n',
        'types/panels.d.ts': `export interface Panel { readonly id: ${id} }\n`,
      });
      apps.push(app);

      expect(compile(app).refusals.map((each) => each.reason)).toStrictEqual(refusals);
    },
  );
});

describe('what the authority loads of one', () => {
  it.each([
    { loaded: 'the package', more: [], said: 'noon' },
    { loaded: 'the module a later target names', more: ['./lib/clock.ts'], said: 'midnight' },
  ])('is $loaded, where an alias names its declaration first', async ({ more, said }) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'reactive-declaration-aliases-'));
    onTestFinished(async () => {
      await rm(directory, { force: true, recursive: true });
    });
    const paths = fileURLToPath(new URL('../src/authority/paths.ts', import.meta.url));
    const tsconfig = path.join(directory, 'tsconfig.json');
    const files: Files = {
      'lib/clock.ts': "export function now(): string { return 'midnight'; }\n",
      'main.mts': "import { now } from 'untyped-clock';\nconsole.log(now());\n",
      'node_modules/untyped-clock/index.js': "export function now() { return 'noon'; }\n",
      'node_modules/untyped-clock/package.json': JSON.stringify({
        exports: './index.js',
        name: 'untyped-clock',
        type: 'module',
      }),
      'register.mts': `import { registerPaths } from ${JSON.stringify(paths)};\nregisterPaths(${JSON.stringify(tsconfig)});\n`,
      'tsconfig.json': JSON.stringify({
        compilerOptions: { paths: { 'untyped-clock': ['./types/untyped-clock.d.ts', ...more] } },
      }),
      'types/untyped-clock.d.ts': 'export declare function now(): string;\n',
    };
    for (const [name, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(directory, name)), { recursive: true });
      await writeFile(path.join(directory, name), text);
    }

    await expect(
      promisify(execFile)(process.execPath, ['--import', './register.mts', 'main.mts'], {
        cwd: directory,
      }),
    ).resolves.toMatchObject({ stdout: `${said}\n` });
  });
});
