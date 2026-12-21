import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { rolldown } from 'rolldown';
import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, node, output, refusalOf } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

describe('dynamic imports inside a copied client hook module', () => {
  const { apps, compile } = compilerApplications();

  async function loaderApplication(loader: string) {
    const app = await application({
      'hooks/use-mixed.ts': [
        "'use client';",
        "import {useReactiveState} from '@arkorlab/reactive-state';",
        "import {useState} from 'react';",
        'export const identity = {};',
        'export type Label = string;',
        'export function useMixed(id: string) {const [saved] = useReactiveState(id); return useState(saved);}',
      ].join('\n'),
      'hooks/use-outer.ts': [
        "'use client';",
        "import {useMixed, identity} from '@/hooks/use-mixed';",
        'export function useOuter(id: string) {const [draft,setDraft] = useMixed(id); return {draft,setDraft};}',
        loader,
      ].join('\n'),
      'hooks/format.ts': "export const label = 'Loaded';",
      'hooks/barrel.ts': "export * from './use-mixed'; export const sibling = true;",
      'server/private.ts': "import 'server-only'; export const label = 'server';",
      'server/actions.ts': "'use server'; export async function update() {return 'saved';}",
      'components/editor.reactive.tsx': [
        "import {useOuter,load} from '@/hooks/use-outer';",
        'export default function Editor({id}:{id:string}) {',
        '  const {draft,setDraft} = useOuter(id);',
        '  return <button onClick={async () => setDraft(await load())}>{draft}</button>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    return { app, result: compile(app) };
  }

  it('loads the same module namespace when a rendered button invokes the sibling loader', async () => {
    const { app, result } = await loaderApplication(
      [
        "export type Label = import('@/hooks/use-mixed').Label;",
        "export const ordinary = () => import('@/hooks/format');",
        'const local = () => import((`./use-mixed` as const));',
        'export async function load() {',
        "  const mixed = await import('@/hooks/use-mixed');",
        "  const { label } = await import('./format');",
        "  const {version} = await import('react');",
        "  return version && mixed.identity === identity && mixed === await local() ? label : 'Original module';",
        '}',
      ].join('\n'),
    );

    expect(result.refusals).toStrictEqual([]);

    const copied = output(result, app, 'hooks/use-outer.ts');

    expect(copied).toContain("type Label = import('@/hooks/use-mixed').Label");
    expect(copied).toContain("() => import('@/hooks/format')");

    writeOutputs(result.outputs, app.out);
    const bundle = path.join(app.root, 'browser');
    const entry = path.join(app.root, 'mount.ts');
    await writeFile(
      entry,
      [
        "import {createElement} from 'react';",
        "import {flushSync} from 'react-dom';",
        "import {createRoot} from 'react-dom/client';",
        "import Editor from './.reactive/components/editor.client';",
        'export function mount(target, part) {',
        '  const root = createRoot(target);',
        '  flushSync(() => root.render(createElement(Editor, {part})));',
        '  return root;',
        '}',
      ].join('\n'),
    );
    await using build = await rolldown({
      cwd: app.root,
      input: entry,
      platform: 'browser',
      tsconfig: app.tsconfig,
      logLevel: 'silent',
    });
    const built = await build.write({
      dir: bundle,
      entryFileNames: 'editor.mjs',
      chunkFileNames: '[name]-[hash].mjs',
      format: 'esm',
    });
    const clicked = node(
      [
        "import { JSDOM } from 'jsdom';",
        "const dom = new JSDOM('<main></main>'); globalThis.window = dom.window; globalThis.document = dom.window.document;",
        "const {within, fireEvent} = await import('@testing-library/react/pure.js');",
        "const {evaluate} = await import('./.reactive/components/editor.authority.mts');",
        "const {mount} = await import('./browser/editor.mjs');",
        "const seed = evaluate({id:'Open'}, {client: part => part});",
        'const states = Object.fromEntries(Object.entries(seed.states).map(([key, value]) => [key, {value}]));',
        'const part = {...seed, states};',
        "const container = document.querySelector('main'); const root = mount(container, part); const view = within(container);",
        "fireEvent.click(view.getByRole('button', {name: 'Open'}));",
        "console.log((await view.findByRole('button', {name: 'Loaded'})).textContent);",
        'root.unmount(); dom.window.close();',
      ].join('\n'),
      app.root,
    );

    expect(clicked.status === 0 ? clicked.stdout : clicked.stderr).toBe('Loaded\n');

    const modules = built.output.flatMap((chunk) =>
      chunk.type === 'chunk' ? chunk.moduleIds : [],
    );

    expect(modules).toContain(path.join(app.out, 'hooks/use-mixed.ts'));
    expect(modules).not.toContain(path.join(app.src, 'hooks/use-mixed.ts'));
  });

  it.each([
    { load: "import('@/hooks/barrel')", reason: 'original module of a compiled hook' },
    { load: "import('@arkorlab/reactive-state')", reason: 'original module of a compiled hook' },
    { load: "import('node:fs/promises')", reason: 'a module only the authority runs' },
    { load: "import('cloudflare:workers')", reason: 'a module only the authority runs' },
    { load: "import('server-only')", reason: 'a module only the authority runs' },
    { load: "import('../server/private')", reason: 'a module only the authority runs' },
    {
      load: "import('../server/private?view')",
      reason: 'cannot resolve this relative dynamic import',
    },
    { load: "import('../server/actions')", reason: 'an operations module' },
    { load: "import('../components/editor.reactive')", reason: 'a reactive component' },
    { load: 'import(path)', reason: 'literal module specifier' },
  ])('reports an unverifiable loader $load', async ({ load, reason }) => {
    const { result } = await loaderApplication(
      `export const load = (path = '@/hooks/use-mixed') => ${load};`,
    );

    expect(refusalOf(result).reason).toContain(reason);
    expect(result.outputs.size).toBe(0);
  });
});
