import { describe, expect, it, vi } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output, refusalOf, source, variant } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * What the authority would load, as the application wrote it, of a module of custom hooks — one
 * that imports `useReactiveState` of `@arkorlab/reactive-state` as a value, which exports nothing at run
 * time, so that no runtime links the module: a guard of a route middleware and what it imports, and
 * a module of server operations the authority registers, imported or named `*.operations.ts`. Each
 * is refused as a component's server part is (`checkAuthorityHookImport`), with what to do: the
 * helper the authority needs moves into a module of no hooks. A type a module of hooks declares, a
 * helper of a module of no hooks the hook imports too, and a `'use client'` module are no such
 * load, and the board stays shared.
 */

/** Each case compiles a whole application: past the default, as a loaded machine takes them. */
vi.setConfig({ testTimeout: 60_000 });

/** A source file of `lines`. */
function file(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

const BOARD = '/boards/[projectId]';
const GUARD = 'app/boards/[projectId]/middleware.ts';

/** What the compile says of an authority's import that loads a module of custom hooks. */
const RELOADS =
  'This authority import loads a source module that uses `useReactiveState`. Move the authority helper into a separate module and import it directly.';

const FRAMEWORK = "import { useReactiveState } from '@arkorlab/reactive-state';";

/** A custom hook a module of hooks holds beside its other functions. */
const HOOK = [
  '',
  'export function useCount(initial: number) {',
  '  const [count, setCount] = useReactiveState(initial);',
  '  const bump = () => {',
  '    setCount((current) => current + 1);',
  '  };',
  '  return { bump, count };',
  '}',
];

/** A module of custom hooks of `imports` and `lines`, its hook after them. */
function hooksOf(imports: readonly string[], lines: readonly string[]): string {
  return file(...imports, FRAMEWORK, '', ...lines, ...HOOK);
}

const STAMPING = hooksOf([], ['export function stampNow(): number {', '  return Date.now();', '}']);

/** A guard of the board's route that reads the project of what `checked` of `module` answers. */
function guardOf(module: string): string {
  return file(
    "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
    "import { requirePublishedProject } from '@/publication';",
    `import { checked } from '${module}';`,
    '',
    'export default (async ({ params }, next) => {',
    '  await requirePublishedProject(await checked(params.projectId));',
    '  return next();',
    '}) satisfies RouteMiddleware<{ projectId: string }>;',
  );
}

/** A helper of no directive the guard calls, of `imports` and `lines`, which answers `''` where `condition` holds. */
function checksOf(
  imports: readonly string[],
  condition: string,
  ...lines: readonly string[]
): string {
  return file(
    ...imports,
    '',
    ...lines,
    'export function checked(id: string): string {',
    `  return ${condition} ? '' : id;`,
    '}',
  );
}

/** Where the compile refuses the guard's import of its helper. */
const AT_GUARD = { column: 10, fileName: GUARD, line: 3, reason: RELOADS } as const;

/** The operations module `actions/stamped.ts`, which calls `stampNow` of `@/stamping`. */
const STAMPED = file(
  "'use server';",
  '',
  "import { stampNow } from '@/stamping';",
  '',
  'export async function stamped(id: string): Promise<number> {',
  "  return id === '' ? 0 : stampNow();",
  '}',
);

/** Where the compile refuses an operations module's import of `@/stamping`. */
function atOperations(fileName: string): Record<string, unknown> {
  return { column: 10, fileName, line: 3, reason: RELOADS };
}

/** The root's import of its helper of authorization, which a case writes more after. */
const PUBLICATION_IMPORT = "import { requirePublishedProject } from '@/publication';";

describe('a module of custom hooks the authority would load as it is written', () => {
  const { apps, compile } = compilerApplications();

  async function compiledWith(files: Readonly<Record<string, string>>) {
    const app = await application(files);
    apps.push(app);
    return { app, compiled: compile(app) };
  }

  /** The board's registration, of a compile of `files` that refuses nothing. */
  async function boardWith(
    files: Readonly<Record<string, string>>,
  ): Promise<RouteRegistration | undefined> {
    const { app, compiled } = await compiledWith(files);

    expect(compiled.refusals.map((each) => each.message)).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    return manifest.routes.find((each) => each.route === BOARD);
  }

  it.each([
    {
      checks: checksOf(["import { stampNow } from '@/stamping';"], 'stampNow() < 0'),
      held: { 'stamping.ts': STAMPING },
      what: 'a function that reads the clock',
    },
    {
      checks: checksOf(["import { mark } from '@/marking';"], 'mark(id) < 0'),
      held: {
        'marking.ts': hooksOf(
          [],
          [
            'const marked = new Map<string, number>();',
            '',
            'export function mark(id: string): number {',
            '  marked.set(id, (marked.get(id) ?? 0) + 1);',
            '  return marked.get(id) ?? 0;',
            '}',
          ],
        ),
      },
      what: 'a function that writes a `Map` it keeps',
    },
    {
      checks: checksOf(
        [
          "import { eq } from 'drizzle-orm';",
          "import { projects } from '@/schema';",
          "import { base } from '@/queries';",
        ],
        "id === ''",
        'export const publishedOf = (projectId: string) => base.where(eq(projects.id, projectId));',
        '',
      ),
      held: {
        'queries.ts': hooksOf(
          [
            "import { QueryBuilder } from 'drizzle-orm/sqlite-core';",
            "import { projects } from '@/schema';",
          ],
          [
            'export const base = new QueryBuilder()',
            '  .select({ id: projects.id, title: projects.title })',
            '  .from(projects)',
            '  .$dynamic();',
          ],
        ),
      },
      what: 'a builder it made as it loaded',
    },
    {
      checks: checksOf(["import { stampNow } from '@/stamped';"], 'stampNow() < 0'),
      held: { 'stamped.ts': "export { stampNow } from './stamping';\n", 'stamping.ts': STAMPING },
      what: 'a function of it through a module that exports it again',
    },
  ])(
    'refuses a guard whose helper reaches $what of a module of custom hooks',
    async ({ checks, held }) => {
      const { compiled } = await compiledWith({
        [GUARD]: guardOf('@/checks'),
        'checks.ts': checks,
        ...held,
      });

      expect(refusalOf(compiled)).toMatchObject(AT_GUARD);
    },
  );

  it('refuses a guard that calls an operation whose module calls a function of a module of custom hooks', async () => {
    const { compiled } = await compiledWith({
      [GUARD]: guardOf('@/actions/checked'),
      'actions/checked.ts': file(
        "'use server';",
        '',
        "import { stampNow } from '@/stamping';",
        '',
        'export async function checked(id: string): Promise<string> {',
        "  return stampNow() < 0 ? '' : id;",
        '}',
      ),
      'stamping.ts': STAMPING,
    });

    expect(refusalOf(compiled)).toMatchObject(AT_GUARD);
  });

  it('refuses a guard whose helper calls an ordinary function a module of hooks exports beside its hook, and says what to do', async () => {
    const panels = `${await source('hooks/use-todo-panels.ts')}\nexport function panelLabel(todoId: string): string {\n  return \`#\${todoId}\`;\n}\n`;
    const { compiled } = await compiledWith({
      [GUARD]: guardOf('@/checks'),
      'checks.ts': checksOf(
        ["import { panelLabel } from '@/hooks/use-todo-panels';"],
        "panelLabel(id) === ''",
      ),
      'hooks/use-todo-panels.ts': panels,
    });

    expect(refusalOf(compiled).message).toBe(`${GUARD}:3:10: ${RELOADS}`);
  });

  it.each([
    {
      edits: [
        [
          PUBLICATION_IMPORT,
          `${PUBLICATION_IMPORT}\nimport { stamped } from '@/actions/stamped';\nimport { invoke } from '@/invoke';`,
        ],
        [
          '  const project = await requirePublishedProject(projectId);\n',
          '  const project = await requirePublishedProject(projectId);\n  const stamp = await invoke(stamped, projectId);\n',
        ],
        [
          '<PublicBoardLayout title={project.title}>',
          `<PublicBoardLayout title={\`\${project.title}\${stamp}\`}>`,
        ],
      ],
      what: 'hands to a helper that calls it',
    },
    {
      edits: [
        [PUBLICATION_IMPORT, `${PUBLICATION_IMPORT}\nimport { stamped } from '@/actions/stamped';`],
        [
          '<PublicBoardStats projectId={projectId} />',
          '<PublicBoardStats projectId={projectId} />\n      <form action={stamped.bind(null, projectId)} />',
        ],
      ],
      what: 'hands to a form',
    },
  ])(
    'refuses a module of server operations a component $what, which imports a module of custom hooks',
    async ({ edits }) => {
      let root = await source('components/public-board.reactive.tsx');
      for (const [from = '', to = ''] of edits) {
        root = variant(root, from, to);
      }
      const { compiled } = await compiledWith({
        'actions/stamped.ts': STAMPED,
        'components/public-board.reactive.tsx': root,
        'invoke.ts': file(
          'export async function invoke<R>(',
          '  run: (id: string) => Promise<R>,',
          '  id: string,',
          '): Promise<R> {',
          '  return run(id);',
          '}',
        ),
        'stamping.ts': STAMPING,
      });

      expect(refusalOf(compiled)).toMatchObject(atOperations('actions/stamped.ts'));
    },
  );

  it('refuses a module of server operations registered by its name that imports a module of custom hooks', async () => {
    const { compiled } = await compiledWith({
      'actions/stamp.operations.ts': STAMPED.replace('stamped(', 'stamp('),
      'stamping.ts': STAMPING,
    });

    expect(refusalOf(compiled)).toMatchObject(atOperations('actions/stamp.operations.ts'));
  });

  it('refuses one that imports it by an alias whose first target is a declaration', async () => {
    const { compiled } = await compiledWith({
      '../tsconfig.json': JSON.stringify({
        compilerOptions: {
          jsx: 'react-jsx',
          paths: { '@/*': ['./src/*'], stamping: ['./src/stamping.d.ts', './src/stamping.ts'] },
        },
      }),
      'actions/stamp.operations.ts': STAMPED.replace('stamped(', 'stamp(').replace(
        '@/stamping',
        'stamping',
      ),
      'stamping.d.ts': 'export declare function stampNow(): number;\n',
      'stamping.ts': STAMPING,
    });

    expect(refusalOf(compiled)).toMatchObject(atOperations('actions/stamp.operations.ts'));
  });

  it('registers a module of server operations by its name that imports a type alone of a module of custom hooks', async () => {
    const { compiled } = await compiledWith({
      'actions/stamp.operations.ts': file(
        "'use server';",
        '',
        "import type { Stamp } from '@/stamping';",
        '',
        'export async function stamp(id: string): Promise<Stamp> {',
        "  return id === '' ? 0 : 1;",
        '}',
      ),
      'stamping.ts': hooksOf([], ['export type Stamp = number;']),
    });

    expect(compiled.refusals).toStrictEqual([]);
  });

  it.each([
    {
      files: {
        'checks.ts': checksOf(["import type { Stamp } from '@/stamping';"], '(0 as Stamp) < 0'),
        'stamping.ts': hooksOf([], ['export type Stamp = number;']),
      },
      what: 'imports a type alone of a module of custom hooks',
    },
    {
      files: {
        'checks.ts': checksOf(["import { labelOf } from '@/labels';"], "labelOf(id) === ''"),
        'hooks/use-label.ts': file(
          FRAMEWORK,
          "import { labelOf } from '@/labels';",
          '',
          'export function useLabel(initial: string) {',
          '  const [label, setLabel] = useReactiveState(initial);',
          '  const shown = labelOf(label);',
          '  return { setLabel, shown };',
          '}',
        ),
        'labels.ts': file(
          'export function labelOf(title: string): string {',
          '  return title.trim();',
          '}',
        ),
      },
      what: 'calls a function of a module of no hooks, which a module of custom hooks imports too',
    },
    {
      // A known limit: React refuses server code's call of a client module's function.
      files: {
        'checks.ts': checksOf(["import { stampNow } from '@/stamping';"], 'stampNow() < 0'),
        'stamping.ts': file(
          "'use client';",
          '',
          'export function stampNow(): number {',
          '  return Date.now();',
          '}',
        ),
      },
      what: "calls a function of a `'use client'` module",
    },
  ])('compiles and shares the board whose guard’s helper $what', async ({ files }) => {
    await expect(boardWith({ [GUARD]: guardOf('@/checks'), ...files })).resolves.toMatchObject({
      shared: true,
    });
  });

  it('compiles and shares the board whose root’s browser part calls a custom hook of a module of hooks', async () => {
    const root = file(
      "import { requirePublishedProject } from '@/publication';",
      "import { useCount } from '@/counting';",
      '',
      'export default async function PublicBoard({ projectId }: { projectId: string }) {',
      '  await requirePublishedProject(projectId);',
      '  const { count, bump } = useCount(0);',
      '  return <button onClick={() => { bump(); }}>{count}</button>;',
      '}',
    );

    await expect(
      boardWith({
        'components/public-board.reactive.tsx': root,
        'counting.ts': hooksOf(
          [],
          ['export function labelOf(title: string): string {', '  return title.trim();', '}'],
        ),
      }),
    ).resolves.toMatchObject({ shared: true });
  });
});
