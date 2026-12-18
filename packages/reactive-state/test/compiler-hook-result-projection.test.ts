import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { compileComponent } from '../src/compiler/compile.ts';
import { injectedNames } from '../src/compiler/hook-result-demands.ts';
import { HookModules } from '../src/compiler/hooks.ts';
import type { Compiled } from '../src/compiler/index.ts';
import { Modules } from '../src/compiler/modules.ts';
import { openTypeScript } from '../src/compiler/typescript.ts';
import { compileProject } from '../src/next/compile-on-build.ts';
import {
  type Application,
  application,
  output,
  source,
  variantApplication,
} from './fixtures/application.ts';
import { filterProject } from './fixtures/projected-hook.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const WORKSPACE = 'components/project-workspace.reactive.tsx';
const CLIENT = 'components/project-workspace.client.tsx';
const HOOK = 'hooks/use-todo-filter.ts';
const PROJECTED = 'hooks/use-todo-filter.projected.ts';
const DOMAIN = 'domain/todo-filter.ts';

const FULL_RESULT = 'return { filter, setFilter, effectiveFilter }';

function fullHook(compiled: Compiled, app: Application): string {
  expect(compiled.refusals).toStrictEqual([]);
  expect(compiled.outputs.has(path.join(app.out, PROJECTED))).toBe(false);
  expect(output(compiled, app, CLIENT)).toContain("from '../hooks/use-todo-filter'");

  return output(compiled, app, HOOK);
}

describe('client projections of custom hook results', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    { first: 'filter: left,', second: 'filter: right,', walks: 0, injected: [] },
    { first: '', second: '', walks: 1, injected: ['filter$2', 'filter$3'] },
  ])(
    'walks the source $walks times for two hook calls sent to sites',
    async ({ first, second, walks, injected }) => {
      const file = 'components/filter-sites.reactive.tsx';
      const app = await application({
        [file]: [
          "import { useTodoFilter } from '@/hooks/use-todo-filter';",
          "import TodoResults from '@/components/todo-results.reactive';",
          'export default function FilterSites() {',
          `  const { ${first} effectiveFilter: first } = useTodoFilter('all');`,
          `  const { ${second} effectiveFilter: second } = useTodoFilter('done');`,
          '  return <><TodoResults projectId="first" filter={first} />',
          '    <TodoResults projectId="second" filter={second} /></>;',
          '}',
        ].join('\n'),
      });
      apps.push(app);
      using api = openTypeScript();
      using modules = new Modules(api, app.src);
      const { component, sides } = compileComponent(path.join(app.src, file), {
        authority: true,
        database: undefined,
        hooks: new HookModules(modules),
        modules,
        reactJsx: true,
      });

      expect(sides.sites).toHaveLength(2);

      using walk = vi.spyOn(component.sourceFile, 'forEachChild');
      const names = injectedNames(component, sides);

      expect(walk).toHaveBeenCalledTimes(walks);
      expect([...names.values()].map((items) => items.get('filter'))).toStrictEqual(injected);
    },
  );

  it.each(['standard', 'aliases'])(
    'projects the %s workspace hook and keeps its authority derivation',
    async (variant) => {
      const app = await variantApplication(variant === 'standard' ? [] : [variant]);
      apps.push(app);
      const compiled = compile(app);

      expect(compiled.refusals).toStrictEqual([]);

      const client = output(compiled, app, CLIENT);

      expect(client).toMatch(
        /import '\.\.\/hooks\/use-todo-filter';\s*import \{ useTodoFilter \} from '\.\.\/hooks\/use-todo-filter\.projected'/u,
      );

      const projected = output(compiled, app, PROJECTED);

      expect(projected).toContain('useReactiveState<TodoFilter>(initialFilter)');
      expect(projected).toContain('return { filter, setFilter };');
      expect(projected).not.toMatch(/normalizeFilter|effectiveFilter/u);

      const full = output(compiled, app, HOOK);

      expect(full).toContain(
        `const effectiveFilter = normalizeFilter(filter);\n\n  ${FULL_RESULT}`,
      );
      expect(client).toContain('sites.of("d0", { "useTodoFilter#0.filter": filter })');

      const authority = output(compiled, app, 'components/project-workspace.authority.mts');

      expect(authority).toContain('$.counted(normalizeFilter(filter))');
    },
  );

  it('projects a renamed hook with a state value bound only to update a site', async () => {
    const workspace = await source(WORKSPACE);
    const app = await application({
      [WORKSPACE]: workspace
        .replace('import { useTodoFilter }', 'import { useTodoFilter as useBoardFilter }')
        .replace(
          'const { filter, setFilter, effectiveFilter } = useTodoFilter(initialFilter);',
          "const { setFilter, effectiveFilter } = useBoardFilter(initialFilter);\n  const filter = 'all';",
        ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, CLIENT);

    expect(client).toContain(
      "import { useTodoFilter as useBoardFilter } from '../hooks/use-todo-filter.projected'",
    );
    expect(client).toContain('const { setFilter, filter: filter$2 } = useBoardFilter(');
    expect(client).toMatch(/sites\.of\("d0", \{ "[^"]+\.filter": filter\$2 \}\)/u);
  });

  it('keeps the full hook for every caller when another client reads the derived result', async () => {
    const app = await application({
      'components/filter-reader.reactive.tsx': [
        "import { useTodoFilter } from '@/hooks/use-todo-filter';",
        'export default function FilterReader() {',
        "  const { effectiveFilter } = useTodoFilter('done');",
        '  return <span>{effectiveFilter}</span>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(fullHook(compiled, app)).toContain(FULL_RESULT);
    expect(output(compiled, app, 'components/filter-reader.client.tsx')).toContain(
      'const { effectiveFilter } = useTodoFilter(',
    );
  });

  it('uses the Next project directory for both admission and cache replay with a nested app directory', async () => {
    const app = await filterProject();
    apps.push(app);
    const routes = path.join(app.root, 'routes');
    await mkdir(routes);
    await rename(app.appDir, path.join(routes, 'app'));
    const nestedConfig = path.join(routes, '.babelrc');
    const rootConfig = path.join(app.root, '.babelrc');
    await writeFile(nestedConfig, '{}');
    async function build() {
      const { compiled } = await compileProject({
        projectDir: app.root,
        app: 'routes/app',
        share: false,
      });
      const client = await readFile(app.client, 'utf8');
      return { compiled, projected: client.includes("from '../hooks/use-todo-filter.projected'") };
    }

    await expect(build()).resolves.toStrictEqual({ compiled: true, projected: true });

    await rm(nestedConfig);

    await expect(build()).resolves.toStrictEqual({ compiled: false, projected: true });

    await writeFile(rootConfig, '{}');

    await expect(build()).resolves.toStrictEqual({ compiled: true, projected: false });
    await expect(build()).resolves.toStrictEqual({ compiled: false, projected: false });

    await rm(rootConfig);

    await expect(build()).resolves.toStrictEqual({ compiled: true, projected: true });
  });

  it.each([
    ["import * as hooks from '@/hooks/use-todo-filter';", 'hooks.useTodoFilter'],
    ["import { useTodoFilter } from '@/hooks/use-todo-filter';", 'useTodoFilter'],
  ])('keeps the full contract for an ordinary consumer of %s', async (declaration, hook) => {
    const app = await application({
      'ui/filter.ts': `'use client';\n${declaration}\nexport function useWholeFilter() { return ${hook}('active'); }\n`,
    });
    apps.push(app);

    expect(fullHook(compile(app), app)).toContain(FULL_RESULT);
  });

  it('keeps the public shape observed in a retained type query', async () => {
    const original = await source(WORKSPACE);
    const app = await application({
      [WORKSPACE]: original
        .replace(
          'const renderedFilter = effectiveFilter;',
          `const renderedFilter = effectiveFilter;
  const show = (value: ReturnType<typeof useTodoFilter>['effectiveFilter']) => value;`,
        )
        .replace('filter={filter}', 'filter={show(filter)}'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(fullHook(compiled, app)).toContain(FULL_RESULT);
    expect(output(compiled, app, CLIENT)).toContain(
      "ReturnType<typeof useTodoFilter>['effectiveFilter']",
    );
  });

  it('imports a derived annotation only in the hook that still declares it', async () => {
    const hook = await source(HOOK);
    const app = await application({
      [HOOK]: hook
        .replace(
          'import type { TodoFilter }',
          'import type { TodoFilter, TodoFilter as NormalizedFilter }',
        )
        .replace('const effectiveFilter =', 'const effectiveFilter: NormalizedFilter ='),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, HOOK)).toContain('const effectiveFilter: NormalizedFilter =');

    const projected = output(compiled, app, PROJECTED);

    expect(projected).toContain("import type { TodoFilter } from '@/navigation'");
    expect(projected).not.toContain('NormalizedFilter');
  });

  it('preserves a helper that can throw when its return value is used by the authority alone', async () => {
    const helper = await source(DOMAIN);
    const app = await application({
      [DOMAIN]: helper.replace(
        '  return value',
        "  if (value === 'done') throw new Error('unsupported filter');\n  return value",
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(fullHook(compiled, app)).toContain('normalizeFilter(filter)');
  });

  it('keeps a call with an observable effect in the custom hook', async () => {
    const hook = await source(HOOK);
    const app = await application({
      [HOOK]: hook.replace(
        '  const effectiveFilter =',
        '  const observed = console.log(filter);\n  const effectiveFilter =',
      ),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(fullHook(compiled, app)).toContain('console.log(filter)');
  });

  it('keeps the helper call when its browser import can select a different source', async () => {
    const app = await application();
    apps.push(app);
    const config = await readFile(app.tsconfig, 'utf8');
    await writeFile(
      app.tsconfig,
      config.replace(
        '"@/*": [',
        '"@/domain/todo-filter": ["./src/domain/todo-filter.ts", "./alternate/filter.ts"], "@/*": [',
      ),
    );

    expect(fullHook(compile(app), app)).toContain(FULL_RESULT);
  });

  it.each([
    {
      blocker: 'an application-owned sibling',
      file: 'use-todo-filter.projected.js',
      content: 'export const marker = true;',
    },
    {
      blocker: 'a browser mapping in the output package',
      file: 'package.json',
      content: JSON.stringify({ browser: { '@/domain/todo-filter': './alternative.js' } }),
    },
  ])('rechecks $blocker in a warm build', async ({ file, content }) => {
    const app = await filterProject();
    apps.push(app);
    const blocker = path.join(app.out, 'hooks', file);
    async function build() {
      const { compiled } = await compileProject({ projectDir: app.root, share: false });
      const client = await readFile(app.client, 'utf8');
      return {
        compiled,
        importsProjected: client.includes("from '../hooks/use-todo-filter.projected'"),
        wroteProjected: existsSync(path.join(app.out, PROJECTED)),
      };
    }
    const privateHook = { importsProjected: true, wroteProjected: true };
    const original = { importsProjected: false, wroteProjected: false };

    await expect(build()).resolves.toStrictEqual({ compiled: true, ...privateHook });
    await expect(build()).resolves.toStrictEqual({ compiled: false, ...privateHook });

    await writeFile(blocker, content);

    await expect(build()).resolves.toStrictEqual({ compiled: true, ...original });
    await expect(readFile(blocker, 'utf8')).resolves.toBe(content);
    await expect(build()).resolves.toStrictEqual({ compiled: false, ...original });

    await rm(blocker);

    await expect(build()).resolves.toStrictEqual({ compiled: true, ...privateHook });
  });
});
