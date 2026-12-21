import path from 'node:path';

import { rolldown } from 'rolldown';
import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { node, output, refusalOf, variantApplication } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

function registration(name: string): string {
  return `import { loaded } from '@/ui/registry'; export const count = loaded.push('${name}'); export type Registration = string;`;
}

describe('client module imports beside a native hook', () => {
  const { apps, compile } = compilerApplications();
  const reactive = [
    "import {useReactiveState} from '@arkorlab/reactive-state';",
    'export function useSaved(id: string) { const [saved] = useReactiveState(id); return saved; }',
  ].join('\n');
  const typed =
    "import {type StateSetter} from '@arkorlab/reactive-state'; export type Setter = StateSetter<string>;";
  const plainEditor = {
    // The inline fixture and this editor leave no other custom hook registered for copying.
    'components/todo-editor.reactive.tsx':
      'export default function TodoEditor({id,projectId}:{id:string;projectId:string}) { return <p>{projectId}{id}</p>; }',
  };

  it.each([
    { from: 'panel', sibling: reactive, copied: true },
    { from: 'forward', sibling: reactive, copied: true },
    { from: 'panel', sibling: reactive.replace('export function', 'function'), copied: true },
    { from: 'panel', sibling: typed, copied: false },
    { from: 'panel', sibling: '', copied: false },
  ])('bundles $from with $sibling (copied: $copied)', async ({ from, sibling, copied }) => {
    const app = await variantApplication(['inline'], {
      ...plainEditor,
      'ui/panel.tsx': [
        "'use client';",
        "import {useState} from 'react';",
        sibling,
        'export function useDraft(id: string) { return useState(id); }',
      ].join('\n'),
      'ui/forward.ts': "export {useDraft} from './panel';",
      'components/editor.reactive.tsx': [
        `import {useDraft} from '@/ui/${from}';`,
        'export default function Editor({id}:{id:string}) {',
        '  const [draft,setDraft] = useDraft(id);',
        '  return <button onClick={() => setDraft(id)}>{draft}</button>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    writeOutputs(result.outputs, app.out);
    await using build = await rolldown({
      cwd: app.root,
      input: path.join(app.out, 'components/editor.client.tsx'),
      platform: 'browser',
      tsconfig: app.tsconfig,
      logLevel: 'silent',
    });
    const generated = await build.generate({ format: 'esm' });
    const [chunk] = generated.output;

    expect(chunk.moduleIds).toContain(path.join(copied ? app.out : app.src, 'ui/panel.tsx'));
    expect(chunk.moduleIds.some((file) => file.endsWith('/src/framework/react.ts'))).toBe(false);
  });

  it('evaluates the copied module’s runtime imports and re-exports in source order', async () => {
    const app = await variantApplication(['inline'], {
      ...plainEditor,
      'ui/registry.ts': 'export const loaded: string[] = [];',
      'ui/first.ts': registration('first'),
      'ui/inline.ts': registration('inline'),
      'ui/unused.ts': registration('unused'),
      'ui/erased.ts': `${registration('erased')}\n${reactive}`,
      'ui/snapshot.ts': [
        "import { loaded } from '@/ui/registry';",
        "export const seed = loaded.join(','); console.log('snapshot=' + seed);",
      ].join('\n'),
      'ui/panel.ts': [
        "'use client';",
        "export { count } from '@/ui/first';",
        "import { type Registration } from '@/ui/inline';",
        "import { count as unused } from '@/ui/unused';",
        "import type { Registration as Erased } from '@/ui/erased';",
        "import { seed } from '@/ui/snapshot';",
        "import { useState } from 'react';",
        reactive,
        'export function useDraft() { return useState<Registration | Erased>(seed); }',
      ].join('\n'),
      'components/editor.reactive.tsx': [
        "import {useDraft} from '@/ui/panel';",
        'export default function Editor() { const [draft] = useDraft(); return <p>{draft}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(output(result, app, 'ui/panel.ts')).toContain("from '@/ui/erased'");

    writeOutputs(result.outputs, app.out);
    await using build = await rolldown({
      cwd: app.root,
      input: path.join(app.out, 'components/editor.client.tsx'),
      platform: 'browser',
      tsconfig: app.tsconfig,
      logLevel: 'silent',
    });
    await build.write({ file: path.join(app.root, 'editor.mjs'), format: 'esm' });
    const executed = node("await import('./editor.mjs');", app.root);

    expect(executed.status).toBe(0);
    expect(executed.stdout.trim()).toBe('snapshot=first,inline,unused');
  });

  it('resolves a static component from the same client module without calling a hook', async () => {
    const app = await variantApplication(['inline'], {
      ...plainEditor,
      'ui/panel.tsx': [
        "'use client';",
        reactive,
        'export function Caption({id}:{id:string}) { return <span>{id}</span>; }',
      ].join('\n'),
      'components/editor.reactive.tsx': [
        "import {Caption} from '@/ui/panel';",
        'export default function Editor({id}:{id:string}) { return <Caption id={id}/>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(output(result, app, 'elements.ts')).toMatch(/from '\.\/ui\/panel'/u);
  });

  it.each([
    {
      name: 'ui/server',
      source: "import 'server-only';",
      reason: 'a module only the authority runs',
    },
    { name: 'ui/hook', source: reactive, reason: 'loads the original module of a compiled hook' },
    {
      name: '../lib/hook',
      source: reactive,
      reason: 'loads the original module of a compiled hook',
    },
  ])('checks an inline type import that evaluates $name', async ({ name, source, reason }) => {
    const app = await variantApplication(['inline'], {
      ...plainEditor,
      [`${name}.ts`]: `${source}\nexport type Registration = string;`,
      'ui/panel.ts': [
        "'use client';",
        `import {type Registration} from '@/${name}';`,
        "import {useState} from 'react';",
        reactive,
        "export function useDraft() { return useState<Registration>('draft'); }",
      ].join('\n'),
      'components/editor.reactive.tsx': [
        "import {useDraft} from '@/ui/panel';",
        'export default function Editor() { const [draft] = useDraft(); return <p>{draft}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(refusalOf(result).reason).toContain(reason);
    expect(result.outputs.size).toBe(0);
  });

  it('reports a barrel whose runtime work prevents the native hook from loading the copy', async () => {
    const app = await variantApplication(['inline'], {
      ...plainEditor,
      'ui/panel.ts': [
        "'use client';",
        "import {useState} from 'react';",
        reactive,
        'export function useDraft() { return useState(0); }',
      ].join('\n'),
      'ui/barrel.ts': "export {useDraft} from './panel'; console.info('panel loaded');",
      'components/editor.reactive.tsx': [
        "import {useDraft} from '@/ui/barrel';",
        'export default function Editor() { const [draft] = useDraft(); return <p>{draft}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(refusalOf(result).reason).toContain('move independent helpers into a separate module');
    expect(result.outputs.size).toBe(0);
  });
});
