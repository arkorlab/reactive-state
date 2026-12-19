import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { compileProject } from '../src/next/compile-on-build.ts';
import { output, variant } from './fixtures/application.ts';
import { filterProject } from './fixtures/projected-hook.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const RAW = "const [draft, edit] = useReactiveState('');";
const NATIVE = "const [draft, edit] = useNativeLocalState('');";
const PROJECTED = "from '../hooks/use-todo-filter.projected'";
const CALL = 'const { filter, setFilter, effectiveFilter } = useTodoFilter(initial);';
const SITE = '<Result filter={effectiveFilter} />';
const SOURCE = [
  "import { useReactiveState } from '@arkorlab/reactive-state';",
  "import { useTodoFilter } from '@/hooks/use-todo-filter';",
  "import Result from '@/components/result.reactive';",
  "import type { TodoFilter } from '@/navigation';",
  'export default function Filter({ initial }: { initial: TodoFilter }) {',
  `  ${RAW}`,
  `  ${CALL}`,
  "return <section><button onClick={() => edit(draft + '!')}>{draft}</button>",
  "<button onClick={() => setFilter('done')}>{filter}</button>",
  SITE,
  '</section>;',
  '}',
].join('\n');

const SHADOW_PACKAGES = [
  {
    scenario: 'unrelated framework entry',
    directory: 'hooks',
    name: '@arkorlab/reactive-state',
    exports: { './react': './shim.js' },
    shim: 'export function useReactiveState() {}',
  },
  {
    scenario: 'different React package',
    directory: 'components',
    name: 'react',
    exports: { '.': './shim.js' },
    shim: 'export function useState() {}',
  },
  {
    scenario: 'canonical browser entry with a different Node export',
    directory: 'hooks',
    name: '@arkorlab/reactive-state',
    exports: {
      './react': { browser: './browser.tsx', node: './shim.js', default: './browser.tsx' },
    },
    shim: 'export function useReactiveState() {}',
    linkBrowser: true,
  },
] as const;

async function shadowPackage(
  outDir: string,
  mapping: (typeof SHADOW_PACKAGES)[number],
  directory: 'components' | 'hooks' = mapping.directory,
) {
  const issuer = path.join(outDir, directory);
  const shadow = path.join(issuer, 'node_modules', mapping.name);
  // A package below one generated importer leaves the framework used by the other untouched.
  await mkdir(shadow, { recursive: true });
  // Leave the original framework self-reference visible for the React-only case.
  if (mapping.name === '@arkorlab/reactive-state') {
    await writeFile(path.join(issuer, 'package.json'), JSON.stringify({ name: 'other-issuer' }));
  }
  await writeFile(
    path.join(shadow, 'package.json'),
    JSON.stringify({ name: mapping.name, exports: mapping.exports }),
  );
  await writeFile(path.join(shadow, 'shim.js'), mapping.shim);
  if ('linkBrowser' in mapping) {
    await symlink(
      new URL('../src/react/index.tsx', import.meta.url),
      path.join(shadow, 'browser.tsx'),
    );
  }
  return async () => {
    if (mapping.name === '@arkorlab/reactive-state') await rm(path.join(issuer, 'package.json'));
    await rm(shadow, { recursive: true });
  };
}

async function siteProject() {
  const app = await filterProject();
  await writeFile(path.join(app.src, 'components/filter.reactive.tsx'), SOURCE);
  await writeFile(
    path.join(app.src, 'components/result.reactive.tsx'),
    'export default function Result({ filter }: { filter: string }) { return <p>{filter}</p>; }',
  );
  return app;
}

describe('a local draft before a projected site hook', () => {
  const { apps, compile } = compilerApplications();

  it('keeps the original call order and requires a neighboring projected hook and a retained site', async () => {
    const app = await siteProject();
    apps.push(app);
    const hook = [
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      "import type { TodoFilter } from '@/navigation';",
      'export function usePlain(initial: TodoFilter) {',
      '  const [selected, choose] = useReactiveState(initial);',
      '  return { selected, choose };',
      '}',
    ].join('\n');
    await writeFile(path.join(app.src, 'hooks/use-plain.ts'), hook);
    const sources = {
      'with-effect': [
        "import { useEffect } from 'react';",
        variant(SOURCE, CALL, `useEffect(() => {}, [draft.trim()]);\n  ${CALL}`),
      ].join('\n'),
      'with-statement': variant(
        variant(SOURCE, CALL, `const change = () => edit(draft + '!');\n${CALL}`),
        "onClick={() => edit(draft + '!')}",
        'onClick={change}',
      ),
      'with-other-hook': [
        "import { usePlain } from '@/hooks/use-plain';",
        variant(
          variant(SOURCE, CALL, `const { selected, choose } = usePlain(initial);\n  ${CALL}`),
          SITE,
          ['<button onClick={() => choose(selected)}>{selected}</button>', SITE].join(''),
        ),
      ].join('\n'),
      'without-site': variant(SOURCE, SITE, ''),
    };
    for (const [name, source] of Object.entries(sources)) {
      await writeFile(path.join(app.src, 'components', `${name}.reactive.tsx`), source);
    }
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    const client = output(built, app, 'components/filter.client.tsx');

    for (const name of Object.keys(sources)) {
      const retained = output(built, app, `components/${name}.client.tsx`);

      expect(retained).toContain(PROJECTED);
      expect(retained).toContain(RAW);
      expect(retained).not.toContain('useNativeLocalState');
    }

    expect(client).toContain(PROJECTED);
    expect(client).toContain(
      [
        NATIVE,
        '  const { filter, setFilter } = useTodoFilter(localOf<States["useTodoFilter#0.filter"]>(part, "useTodoFilter#0.filter"));',
        '  const sites = useSites(part);',
      ].join('\n'),
    );
  });

  it('retains the intrinsic import for a computed binding in a function type', async () => {
    const app = await siteProject();
    apps.push(app);
    const computed = '[Symbol.for(useReactiveState.name)]: value';
    const handler = [
      `() => { type Extract = ({ ${computed} }: Record<symbol, string>) => typeof value;`,
      "const current: Extract = () => draft; edit(current({}) + '!'); }",
    ].join(' ');
    await writeFile(
      path.join(app.src, 'components/filter.reactive.tsx'),
      variant(SOURCE, "() => edit(draft + '!')", handler),
    );
    const built = compile(app);

    expect(built.refusals).toStrictEqual([]);

    const typed = output(built, app, 'components/filter.client.tsx');

    expect(typed).toContain(PROJECTED);
    expect(typed).toContain(computed);
    expect(
      typed.split('\n').find((line) => line.endsWith("from '@arkorlab/reactive-state/react';")),
    ).toContain('useReactiveState');
  });

  it('keeps the framework draft when the React or framework import can resolve to an application shim', async () => {
    const app = await siteProject();
    apps.push(app);
    const original = await readFile(app.tsconfig, 'utf8');
    await writeFile(path.join(app.src, 'shim.d.ts'), 'export declare function useState(): never;');
    for (const specifier of ['react', '@arkorlab/reactive-state/react']) {
      await writeFile(
        app.tsconfig,
        variant(original, '"paths":{', `"paths":{${JSON.stringify(specifier)}:["./src/shim"],`),
      );
      const built = compile(app);

      expect(built.refusals).toStrictEqual([]);

      const client = output(built, app, 'components/filter.client.tsx');

      expect(client).toContain(RAW);
      expect(client.includes(PROJECTED)).toBe(specifier === 'react');
    }
  });

  it.each(SHADOW_PACKAGES)(
    'rechecks $scenario under emitted $directory on warm builds',
    async (mapping) => {
      const app = await siteProject();
      apps.push(app);
      async function build() {
        const { compiled } = await compileProject({ projectDir: app.root, share: false });
        const client = await readFile(app.client, 'utf8');
        return { compiled, native: client.includes(NATIVE) };
      }

      await expect(build()).resolves.toStrictEqual({ compiled: true, native: true });
      await expect(build()).resolves.toStrictEqual({ compiled: false, native: true });

      const removeShadow = await shadowPackage(app.out, mapping);
      const warm = await build();
      const cold = compile(app);

      expect(cold.refusals).toStrictEqual([]);
      expect({
        warm,
        coldNative: output(cold, app, 'components/filter.client.tsx').includes(NATIVE),
      }).toStrictEqual({ warm: { compiled: true, native: false }, coldNative: false });
      await expect(build()).resolves.toStrictEqual({ compiled: false, native: false });

      await removeShadow();

      await expect(build()).resolves.toStrictEqual({ compiled: true, native: true });
    },
  );
});

async function shadowFrameworkPath(tsconfig: string) {
  const original = await readFile(tsconfig, 'utf8');
  const mapped = variant(
    original,
    '"paths":{',
    '"paths":{"@arkorlab/reactive-state/react":["./src/shim"],',
  );
  await writeFile(tsconfig, mapped);
  return async () => writeFile(tsconfig, original);
}

async function ownerProject(issuer: 'components' | 'hooks') {
  const app = await filterProject();
  await writeFile(path.join(app.src, 'shim.ts'), SHADOW_PACKAGES[0].shim);
  const control = '    <button onClick={() => bump(child + 1)}>{child}</button></section>;';
  if (issuer === 'components') {
    await writeFile(
      path.join(app.src, 'components/result.reactive.tsx'),
      'export default function Result({ value }: { value: number }) { return <p>{value}</p>; }',
    );
    await writeFile(
      path.join(app.src, 'components/filter.reactive.tsx'),
      [
        "import { useState } from 'react';",
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import Result from '@/components/result.reactive';",
        'export default function Filter() {',
        '  const [left, add] = useReactiveState(1);',
        '  const [right, subtract] = useReactiveState(2);',
        '  const [child, bump] = useState(0);',
        '  return <section><button onClick={() => add(left + 1)}>{left}</button>',
        '    <Result value={left + right} /><button onClick={() => subtract(right - 1)}>{right}</button>',
        control,
        '}',
      ].join('\n'),
    );
    return { ...app, runtimeFile: app.client, parentRead: 'sites.of("d0", { left, right })' };
  }
  await writeFile(
    path.join(app.src, 'hooks/use-count.ts'),
    [
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      'export function useCount(seed: number) {',
      '  const [value, setValue] = useReactiveState(seed);',
      '  return [value, setValue] as const;',
      '}',
    ].join('\n'),
  );
  await writeFile(
    path.join(app.src, 'components/filter.reactive.tsx'),
    [
      "import { useState } from 'react';",
      "import { useCount } from '@/hooks/use-count';",
      'export default function Filter() {',
      '  const [parent, update] = useCount(1);',
      '  const [child, bump] = useState(0);',
      '  return <section><button onClick={() => update(parent + 1)}>{parent}</button>',
      control,
      '}',
    ].join('\n'),
  );
  return {
    ...app,
    runtimeFile: path.join(app.out, 'hooks/use-count.ts'),
    parentRead: "from '../hooks/use-count'",
  };
}

describe('an independent control beside retained framework state', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    { issuer: 'hooks', shadow: 'nested package' },
    { issuer: 'hooks', shadow: 'tsconfig path' },
    { issuer: 'components', shadow: 'nested package' },
  ] as const)(
    'rechecks a $shadow from emitted $issuer on warm builds',
    async ({ issuer, shadow }) => {
      const app = await ownerProject(issuer);
      apps.push(app);
      async function build() {
        const { compiled } = await compileProject({ projectDir: app.root, share: false });
        const client = await readFile(app.client, 'utf8');
        return { compiled, separate: client.includes('function ClientRegion(') };
      }

      await expect(build()).resolves.toStrictEqual({ compiled: true, separate: true });
      await expect(build()).resolves.toStrictEqual({ compiled: false, separate: true });
      await expect(readFile(app.client, 'utf8')).resolves.toContain(app.parentRead);
      await expect(readFile(app.runtimeFile, 'utf8')).resolves.toContain(
        "from '@arkorlab/reactive-state/react'",
      );

      const removeShadow =
        shadow === 'tsconfig path'
          ? await shadowFrameworkPath(app.tsconfig)
          : await shadowPackage(app.out, SHADOW_PACKAGES[0], issuer);
      const warm = await build();
      const cold = compile(app);

      expect(cold.refusals).toStrictEqual([]);
      expect({
        warm,
        coldSeparate: output(cold, app, 'components/filter.client.tsx').includes(
          'function ClientRegion(',
        ),
      }).toStrictEqual({ warm: { compiled: true, separate: false }, coldSeparate: false });
      await expect(build()).resolves.toStrictEqual({ compiled: false, separate: false });

      await removeShadow();

      await expect(build()).resolves.toStrictEqual({ compiled: true, separate: true });
    },
  );
});
