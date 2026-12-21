import { bundleDurableObjects } from '@stayingupwind/adapter';
import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, output, refusalOf, typeCheck } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const SOURCE = [
  "'use client';",
  "import {useState} from 'react';",
  'export const useDraft = (initial: string) => useState(initial);',
].join('\n');
const NESTED = [
  "import * as draft from './use-draft';",
  'export function useEditor(initial: string) { return draft["useDraft"](initial); }',
  'export function useLabel(initial: string) { return initial; }',
].join('\n');

describe('local custom hooks that own React state', () => {
  const { apps, compile } = compilerApplications();

  it('follows the called export before and after a reactive state, leaving an ordinary sibling on the authority', async () => {
    const app = await application({
      'hooks/use-draft.ts': SOURCE,
      'hooks/editor.ts': NESTED,
      'hooks/barrel.ts': "export {useEditor as useField, useLabel} from './editor';",
      'components/label.reactive.tsx': [
        "import {useLabel} from '@/hooks/barrel';",
        'export default function Label({id}:{id:string}) { const label = useLabel(id); return <p>{label}</p>; }',
      ].join('\n'),
      'components/editor.reactive.tsx': [
        "import {useField as useText} from '@/hooks/barrel';",
        "import {useReactiveState} from '@arkorlab/reactive-state';",
        'export default function Editor({id}:{id:string}) {',
        '  const [first] = useText(id);',
        '  const [shared] = useReactiveState(id);',
        '  const [second] = useText(first);',
        '  return <p>{first}{shared}{second}</p>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    const authority = output(result, app, 'components/editor.authority.mts');
    const client = output(result, app, 'components/editor.client.tsx');

    expect(output(result, app, 'components/label.authority.mts')).toContain(
      'const label = useLabel(id)',
    );
    expect(authority).not.toContain('useText');

    const positions = ['useText(id)', 'const [shared]', 'useText(first)'].map((call) =>
      client.indexOf(call),
    );

    expect(positions).not.toContain(-1);
    expect(positions).toStrictEqual(positions.toSorted((a, b) => a - b));
  });

  it.each(['', "'use client';"])(
    'allows a compiled hook with directive %s to return the native tuple directly',
    async (directive) => {
      const app = await application({
        'hooks/use-editor.ts': [
          directive,
          "import {useState} from 'react';",
          "import {useReactiveState} from '@arkorlab/reactive-state';",
          'export function useEditor(initial: string) {',
          '  const [enabled] = useReactiveState(true);',
          "  return useState(enabled ? initial : '');",
          '}',
        ].join('\n'),
        'components/editor.reactive.tsx': [
          "import {useEditor} from '@/hooks/use-editor';",
          'export default function Editor({id}:{id:string}) {',
          '  const [draft, setDraft] = useEditor(id);',
          '  return <button onClick={() => setDraft(id)}>{draft}</button>;',
          '}',
        ].join('\n'),
      });
      apps.push(app);
      const result = compile(app);

      expect(result.refusals).toStrictEqual([]);
      expect(output(result, app, 'hooks/use-editor.ts')).toContain(
        "return useState(enabled ? initial : '')",
      );
    },
  );

  it('keeps native wrapper values out of authority-rendered child inputs', async () => {
    const app = await application({
      'hooks/use-draft.ts': SOURCE,
      'components/editor.reactive.tsx': [
        "import {useDraft} from '@/hooks/use-draft';",
        "import Commands from '@/components/todo-commands.reactive';",
        'export default function Editor({id}:{id:string}) {',
        '  const [draft] = useDraft(id);',
        '  return <Commands projectId={id} id={draft}/>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);

    expect(refusalOf(compile(app)).reason).toContain('useReactiveState');
  });

  it('uses the same client module for mixed hooks, nested calls and component exports', async () => {
    const app = await application({
      'hooks/use-mixed.tsx': [
        "'use client';",
        "import {useState} from 'react';",
        "import {useReactiveState} from '@arkorlab/reactive-state';",
        'export function useMixed(initial:string) { const [enabled] = useReactiveState(true); return useState(enabled ? initial : ""); }',
        'export function Caption({value}:{value:string}) { return <span>{value}</span>; }',
      ].join('\n'),
      'hooks/forward.ts': [
        "'use client';",
        "import type { ReactNode } from 'react';",
        "import { type StateSetter } from '@arkorlab/reactive-state';",
        'export type Content = ReactNode;',
        'export type Update = StateSetter<string>;',
        "export { type StateSetter as Setter } from '@arkorlab/reactive-state';",
        "export {useMixed as useLocal, Caption as Label} from './use-mixed';",
      ].join('\n'),
      'hooks/use-outer.ts': [
        "import {useReactiveState} from '@arkorlab/reactive-state';",
        "import {useLocal} from '@/hooks/forward';",
        'export function useOuter(initial:string) { const [active] = useReactiveState(true); const [draft, setDraft] = useLocal(initial); return { active, draft, setDraft }; }',
      ].join('\n'),
      'components/editor.reactive.tsx': [
        "import {Caption, useMixed} from '@/hooks/use-mixed';",
        "import {useOuter} from '@/hooks/use-outer';",
        'export default function Editor({id}:{id:string}) { const [first] = useMixed(id); const {draft} = useOuter(id); return <Caption value={first + draft}/>; }',
      ].join('\n'),
      'components/caption.reactive.tsx': [
        "import {Label as Caption} from '@/hooks/forward';",
        'export default function Label({id}:{id:string}) { return <Caption value={id}/>; }',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    const client = output(result, app, 'components/editor.client.tsx');
    const outer = output(result, app, 'hooks/use-outer.ts');

    expect(output(result, app, 'hooks/use-mixed.tsx').split('\n', 2)[1]).toBe("'use client';");
    expect(client).toContain("import { Caption, useMixed } from '../hooks/use-mixed';");
    expect(output(result, app, 'elements.ts')).toMatch(
      /import \{ Caption as [\w$]+ \} from '\.\/hooks\/use-mixed'/u,
    );
    expect(output(result, app, 'components/caption.authority.mts')).toContain(
      'moduleRef("@/hooks/forward", "Label")',
    );
    expect(outer).toContain('useMixed');
    expect(outer).not.toContain("from '@/hooks/forward'");

    writeOutputs(result.outputs, app.out);
    const checked = typeCheck(app);

    expect(checked).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  async function wrapperExports(
    exports: string,
    forward = "export * from './use-mixed'; export const other = Boolean;",
  ) {
    const app = await application({
      'hooks/use-mixed.ts': [
        "'use client';",
        "import {useState} from 'react';",
        "import {useReactiveState} from '@arkorlab/reactive-state';",
        'export function useMixed(id: string) {const [saved] = useReactiveState(id); return useState(saved);}',
        'export const format = String; export type Options = {id: string};',
      ].join('\n'),
      'hooks/forward.ts': forward,
      'hooks/format.ts': 'export const ordinary = Number;',
      'hooks/use-outer.ts': [
        "'use client';",
        "import {useMixed} from '@/hooks/use-mixed';",
        'export function useOuter(id: string) {const [draft] = useMixed(id); return {draft};}',
        exports,
      ].join('\n'),
      'components/editor.reactive.tsx': [
        "import {useOuter} from '@/hooks/use-outer';",
        'export default function Editor({id}:{id:string}) {const {draft} = useOuter(id); return <p>{draft}</p>;}',
      ].join('\n'),
    });
    apps.push(app);
    return { app, result: compile(app) };
  }

  it('bundles runtime re-exports from the copies loaded by a wrapper', async () => {
    const { app, result } = await wrapperExports(
      [
        "export {format} from '@/hooks/use-mixed';",
        "export * from '@/hooks/use-mixed';",
        "export * as mixed from '@/hooks/use-mixed';",
        "export {type Options as Inline} from '@/hooks/use-mixed';",
        "export {type StateSetter} from '@arkorlab/reactive-state';",
        "export type {Options} from '@/hooks/forward';",
        "export {ordinary} from '@/hooks/format';",
      ].join('\n'),
    );

    expect(result.refusals).toStrictEqual([]);

    const outer = output(result, app, 'hooks/use-outer.ts');

    expect(outer.split('\n')).toStrictEqual(
      expect.arrayContaining([
        "export {format} from './use-mixed';",
        "export * from './use-mixed';",
        "export * as mixed from './use-mixed';",
        "export {type Options as Inline} from './use-mixed';",
        "export {type StateSetter} from '@arkorlab/reactive-state';",
        "export type {Options} from '@/hooks/forward';",
        "export {ordinary} from '@/hooks/format';",
      ]),
    );

    writeOutputs(result.outputs, app.out);
    const [bundle] = await bundleDurableObjects(app.root, [
      {
        // eslint-disable-next-line unicorn/no-keyword-prefix -- the platform's export selection
        className: 'format',
        module: '.reactive/hooks/use-outer.ts',
        name: 'FORMAT',
      },
    ]);

    expect(bundle?.inputs.some((file) => file.endsWith('/.reactive/hooks/use-mixed.ts'))).toBe(
      true,
    );
    expect(bundle?.inputs.some((file) => file.endsWith('/src/hooks/use-mixed.ts'))).toBe(false);
  });

  it.each([
    "export * from './use-mixed'; export const other = Boolean;",
    "export {useReactiveState} from '@arkorlab/reactive-state';",
    "import '@arkorlab/reactive-state'; export const format = String;",
    "export const load = () => require('@arkorlab/reactive-state');",
  ])(
    'refuses a wrapper re-export whose barrel would load application source: %s',
    async (forward) => {
      const { result } = await wrapperExports("export * from '@/hooks/forward';", forward);

      expect(refusalOf(result).reason).toContain('re-export loads the original module');
      expect(result.outputs.size).toBe(0);
    },
  );

  async function authorityHelper(from: string, useHook = true) {
    const app = await application({
      'hooks/use-mixed.ts': [
        "import {useState} from 'react';",
        "import {useReactiveState} from '@arkorlab/reactive-state';",
        'export function useMixed(id: string) { const [saved] = useReactiveState(id); return useState(saved); }',
        'export function format(id: string) { return id.toUpperCase(); }',
        'export type Options = {id: string};',
      ].join('\n'),
      'hooks/forward.ts': "export {format, useMixed} from './use-mixed';",
      'hooks/barrel.ts': "export * from './forward';",
      'hooks/format-barrel.ts': "export {format} from './format';",
      'hooks/format.ts': [
        "import type {Options} from './use-mixed';",
        "import {type StateSetter} from '@arkorlab/reactive-state';",
        "export {type StateSetter as Setter} from '@arkorlab/reactive-state';",
        'export type Update = StateSetter<string>;',
        "export function label(require: (s: string) => string) {return require('@arkorlab/reactive-state');}",
        'export function format(id: Options["id"]) { return id.toUpperCase(); }',
      ].join('\n'),
      'components/editor.reactive.tsx': [
        `import {format} from '@/hooks/${from}';`,
        "import type {Options} from '@/hooks/use-mixed';",
        ...(useHook
          ? [
              "import {useMixed} from '@/hooks/barrel';",
              "import Commands from '@/components/todo-commands.reactive';",
            ]
          : []),
        'export default function Editor({id}:Options) { const label = format(id);',
        useHook
          ? 'const [draft] = useMixed(id); return <section><Commands id={label} projectId={id}/><p>{draft}</p></section>; }'
          : 'return <p>{label}</p>; }',
      ].join('\n'),
    });
    apps.push(app);
    return { app, result: compile(app) };
  }

  it.each([
    ['use-mixed', true],
    ['forward', true],
    ['barrel', true],
    ['barrel', false],
  ] as const)(
    'refuses a helper loaded on the authority from %s (hook called: %s)',
    async (from, useHook) => {
      const { result } = await authorityHelper(from, useHook);

      expect(refusalOf(result).reason).toContain('separate module');
      expect(result.outputs.size).toBe(0);
    },
  );

  it.each(['format', 'format-barrel'])(
    'bundles the authority helper from %s with erased framework types and a local require alongside the client hook',
    async (from) => {
      const { app, result } = await authorityHelper(from);

      expect(result.refusals).toStrictEqual([]);
      expect(output(result, app, 'components/editor.authority.mts')).toContain(
        `from '@/hooks/${from}'`,
      );
      expect(output(result, app, 'components/editor.client.tsx')).toContain(
        "from '../hooks/use-mixed'",
      );

      writeOutputs(result.outputs, app.out);
      const [bundle] = await bundleDurableObjects(app.root, [
        {
          // eslint-disable-next-line unicorn/no-keyword-prefix -- the platform's export selection
          className: 'evaluate',
          module: '.reactive/components/editor.authority.mts',
          name: 'EDITOR',
        },
      ]);

      expect(bundle?.inputs.some((file) => file.endsWith('/hooks/format.ts'))).toBe(true);
      expect(bundle?.inputs.some((file) => file.endsWith('/framework/react.ts'))).toBe(false);
      expect(bundle?.inputs.some((file) => file.endsWith('/hooks/use-mixed.ts'))).toBe(false);
    },
  );

  async function clientSibling(barrel: string, imported: string, directive = "'use client';") {
    const format = imported.includes('import *') ? 'helpers.format' : 'format';
    const app = await application({
      'hooks/use-mixed.ts': [
        directive,
        "import {useState} from 'react';",
        "import {useReactiveState} from '@arkorlab/reactive-state';",
        'export function useMixed(initial:string){ const [enabled] = useReactiveState(true); return useState(enabled ? initial : ""); }',
        'export const format = String; export type Options = { initial: string };',
      ].join('\n'),
      'hooks/forward.ts': "export {format, useMixed as useDraft} from './use-mixed';",
      'hooks/barrel.ts': barrel,
      'hooks/cycle.ts': "export * from './barrel';",
      'components/editor.reactive.tsx': [
        "import {useMixed} from '@/hooks/use-mixed';",
        imported,
        'export default function Editor({id}:{id:string}) { const [draft,setDraft] = useMixed(id);',
        `return <button onClick={() => setDraft(${format}(draft))}>`,
        '{draft}</button>; }',
      ].join('\n'),
    });
    apps.push(app);
    return { app, result: compile(app) };
  }

  it.each([
    {
      barrel: "export {useMixed, format} from './use-mixed';",
      imported: "import * as helpers from '@/hooks/barrel';",
    },
    {
      barrel: "export * from './forward';",
      imported: "import * as helpers from '@/hooks/barrel';",
    },
    {
      barrel: "import './use-mixed'; export const format = String;",
      imported: "import * as helpers from '@/hooks/barrel';",
    },
    {
      barrel: "export {useMixed} from './use-mixed'; export const format = String;",
      imported: "import {format} from '@/hooks/barrel';",
    },
    {
      barrel: "export * from './cycle'; export {format} from './use-mixed';",
      imported: "import * as helpers from '@/hooks/barrel';",
    },
    {
      barrel:
        "export const format = (draft: string) => import('./use-mixed').then(m => m.format(draft));",
      imported: "import * as helpers from '@/hooks/barrel';",
    },
    {
      barrel: "export {useMixed, format} from './use-mixed';",
      imported: "import * as helpers from '@/hooks/barrel';",
      directive: '',
    },
  ])(
    'refuses a sibling import that loads the original module through $barrel',
    async ({ barrel, imported, directive }) => {
      const { result } = await clientSibling(barrel, imported, directive);

      expect(refusalOf(result).reason).toContain('loads the original module');
      expect(result.outputs.size).toBe(0);
    },
  );

  it.each([
    {
      barrel: "export type {Options} from './use-mixed'; export const format = String;",
      imported: "import * as helpers from '@/hooks/barrel';",
      keeps: "import * as helpers from '@/hooks/barrel'",
    },
    {
      barrel: "export * from './use-mixed';",
      imported: "import * as helpers from '@/hooks/use-mixed';",
      keeps: "import * as helpers from '../hooks/use-mixed'",
    },
    {
      barrel: "export * from './cycle'; export const format = String;",
      imported: "import * as helpers from '@/hooks/barrel';",
      keeps: "import * as helpers from '@/hooks/barrel'",
    },
  ])('preserves the namespace of $imported with $barrel', async ({ barrel, imported, keeps }) => {
    const { app, result } = await clientSibling(barrel, imported);

    expect(result.refusals).toStrictEqual([]);
    expect(output(result, app, 'components/editor.client.tsx')).toContain(keeps);
  });

  it('refuses an imported native state wrapper in a condition', async () => {
    const app = await application({
      'hooks/use-draft.ts': SOURCE,
      'components/editor.reactive.tsx': [
        "import {useDraft} from '@/hooks/use-draft';",
        'export default function Editor({id}:{id:string}) { if (id) { const [text] = useDraft(id); return <p>{text}</p>; } return <p/>; }',
      ].join('\n'),
    });
    apps.push(app);

    expect(refusalOf(compile(app)).reason).toContain('unconditionally');
  });

  it.each([
    {
      imported: "import * as editor from '@/hooks/use-editor';",
      call: 'editor.useEditor()',
      reason: 'directly by name',
    },
    {
      imported: "import {useEditor} from '@/hooks/effects';",
      call: 'useEditor()',
      reason: 're-export runs other module code',
    },
    {
      imported: "import {useEditor} from '@/hooks/inline-type';",
      call: 'useEditor()',
      reason: 're-export runs other module code',
    },
    {
      imported: "import {useEditor} from '@/hooks/inline-export';",
      call: 'useEditor()',
      reason: 're-export runs other module code',
    },
  ])(
    'refuses a mixed hook call that would load the wrong module: $call',
    async ({ imported, call, reason }) => {
      const app = await application({
        'hooks/use-editor.ts': [
          "'use client';",
          "import {useState} from 'react';",
          "import {useReactiveState} from '@arkorlab/reactive-state';",
          'export function useEditor() { const [saved] = useReactiveState(true); return useState(saved); }',
        ].join('\n'),
        'hooks/effects.ts':
          "export type Options = string; export {useEditor} from './use-editor'; console.info('module started');",
        'hooks/inline-type.ts':
          "import {type Options} from './effects'; export type Input = Options; export {useEditor} from './use-editor';",
        'hooks/inline-export.ts':
          "export {type Options} from './effects'; export {useEditor} from './use-editor';",
        'components/editor.reactive.tsx': [
          imported,
          `export default function Editor(){ const [draft] = ${call}; return <p>{String(draft)}</p>; }`,
        ].join('\n'),
      });
      apps.push(app);

      expect(refusalOf(compile(app)).reason).toContain(reason);
    },
  );
});
