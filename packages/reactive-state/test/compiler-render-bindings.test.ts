import { describe, expect, it } from 'vitest';

import { choosePlansWith } from '../src/compiler/boundary-printing.ts';
import { bindingsOf } from '../src/compiler/component-bindings.ts';
import { ComponentDependencies } from '../src/compiler/component-dependencies.ts';
import { writeOutputs } from '../src/compiler/index.ts';
import { application, output, typeCheck } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const EDITOR = 'components/editor.reactive.tsx';
const OPEN = 'const [open, setOpen] = useState(false);';
const CLIENT = 'components/editor.client.tsx';

function editor(props: string, ...lines: readonly string[]): string {
  return [
    "import { useState } from 'react';",
    `export default function Editor(${props}) {`,
    ...lines,
    '}',
  ].join('\n');
}

describe('the bindings of a client render', () => {
  const { apps, compile } = compilerApplications();

  it.each([
    'if (!allowed) return null; return <b>{title}</b>;',
    'if (!allowed || !title) return null; return <b>{title}</b>;',
    'if (allowed && title) return <p>Available</p>; return null;',
    'if (!allowed) return null; return <button onClick={() => setTitle("")}>{title}</button>;',
    'const edit = () => setTitle(""); const show = allowed; if (show) return <button onClick={edit}>{title}</button>; else return <i>{title}</i>;',
    'const show = allowed, edit = () => setTitle(""); if (!show) return <i>{title}</i>; return <button onClick={edit}>{title}</button>;',
    'if (allowed) return <button onClick={() => setTitle(t => t + "!")}>{title}</button>; return <button onClick={() => setTitle(t => t.trim())}>{title}</button>;',
    'const edit = () => setTitle(t => t.trim()); if (!allowed) return <button onClick={edit}>{title}</button>; return <button onClick={() => {edit(); setTitle("");}}>{title}</button>;',
    'if (allowed) { if (title) return <i>{title}</i>; } return <b>Hidden</b>;',
  ])(
    'requires a server check before conditionally exposing a field or writer in %s',
    async (body) => {
      const app = await application({
        [EDITOR]: [
          "import { eq } from 'drizzle-orm';",
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          "import { db } from '@/db';",
          "import { todos } from '@/schema';",
          'export default function Editor({ id, allowed }: { id: string; allowed: boolean }) {',
          '  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);',
          body,
          '}',
        ].join('\n'),
      });
      apps.push(app);

      expect(compile(app).refusals[0]?.message).toContain('before the first client hook');
    },
  );

  it('permits one registered update behind different presentations', async () => {
    const app = await application({
      [EDITOR]: [
        "import { eq } from 'drizzle-orm';",
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import { db } from '@/db';",
        "import { todos } from '@/schema';",
        'export default function Editor({ id, compact }: { id: string; compact: boolean }) {',
        'const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);',
        'const trim = () => setTitle(previous => previous.trim());',
        'if (compact) return <button onClick={trim}>{title}</button>;',
        'return <section><button onClick={() => trim()}>{title}</button></section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });

  it('keeps a local toggle independent of a prop declared alongside it', async () => {
    const app = await application({
      [EDITOR]: editor(
        '{ title, detail }: { title: string; detail: string }',
        OPEN,
        'const show = open, headline = title;',
        'if (!show) return <button onClick={() => setOpen(true)}>{headline}</button>;',
        'return <b>{headline}{detail}</b>;',
      ),
    });
    apps.push(app);

    expect(compile(app).refusals).toStrictEqual([]);
  });

  it('keeps a qualified type-only read out of the input of a single return', async () => {
    const app = await application({
      [EDITOR]: editor(
        '{ data }: { data: { title: string } }',
        OPEN,
        "const title: typeof data.title = open ? 'Open' : 'Closed';",
        'return <button onClick={() => setOpen(!open)}>{title}</button>;',
      ),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(output(result, app, CLIENT)).not.toContain('typeof data');
    expect(output(result, app, 'components/editor.authority.mts')).not.toContain('props: { data }');

    writeOutputs(result.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('keeps all alternatives of a server refinement across exits and shorthand reads', async () => {
    const app = await application({
      [EDITOR]: editor(
        '{ label: text }: { label: string | number | null }',
        'if (typeof text !== "string") return null;',
        OPEN,
        'if (!open) return <button onClick={() => setOpen(true)}>{text.trim()}</button>;',
        'const info = { text };',
        'return <i>{info.text.toUpperCase()}</i>;',
      ),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);
    expect(output(result, app, CLIENT)).not.toContain('typeof text');

    writeOutputs(result.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('preserves the binding of a typed pattern in a guarded update', async () => {
    const app = await application({
      [EDITOR]: [
        "import { eq } from 'drizzle-orm';",
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import { db } from '@/db';",
        "import { todos } from '@/schema';",
        'export default function Editor({ id }: { id: string }) {',
        '  const [value] = useReactiveState<string | number>("hello");',
        '  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);',
        '  const { end: suffix }: { end: string } = { end: id };',
        '  if (typeof value !== "string") return null;',
        '  return <button onClick={() => setTitle(previous => previous + suffix.trim() + value.trim())}>{title}</button>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    writeOutputs(result.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it.each([
    {
      scope: 'a declaration after a join',
      setup: 'if (value) {} const end = value.trim();',
      read: 'end.trim()',
      guard: '',
      type: 'string',
    },
    {
      scope: 'an event handler after a join',
      setup: 'if (title) {}',
      read: 'value.trim()',
      guard: 'value && ',
      type: 'string | null',
    },
    {
      scope: 'an imported array behind a guard',
      setup: 'const [entries] = useReactiveState<Entry[] | null>([]); if (!entries) return null;',
      read: '(entries[0]?.title ?? "")',
      guard: '',
      type: 'Entry[] | null',
    },
  ])('preserves updater reads from $scope', async ({ setup, read, guard, type }) => {
    const app = await application({
      'types.ts': 'export type Entry = { title: string }',
      [EDITOR]: [
        "import { eq } from 'drizzle-orm';",
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import { db } from '@/db';",
        "import { todos } from '@/schema';",
        ...(type.includes('Entry') ? ["import type { Entry } from '@/types';"] : []),
        `export default function Editor({ id, value }: { id: string; value: ${type} }) {`,
        '  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);',
        setup,
        `  return <button onClick={() => ${guard}setTitle(prev => prev + ${read})}>` +
          '{title}</button>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    writeOutputs(result.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('preserves narrowed property access even when both union members are assignable', async () => {
    const app = await application({
      [EDITOR]: editor(
        '{ data }: { data: { label: string } | { label: string; suffix?: string } }',
        'if (!("suffix" in data)) return null;',
        OPEN,
        'if (!open) return <button onClick={() => setOpen(true)}>{data.suffix}</button>;',
        'return <b>{data.label}</b>;',
      ),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    writeOutputs(result.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('keeps a server refinement of a named type with nested references', async () => {
    const app = await application({
      'types.ts': 'export type Entry = { title: string; nested?: Entry }',
      [EDITOR]: [
        "import type { Entry } from '@/types';",
        editor(
          '{ data }: { data: Entry | null }',
          'if (!data) return null;',
          OPEN,
          'return <button onClick={() => setOpen(!open)}>{data.title}</button>;',
        ),
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    writeOutputs(result.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('preserves the type at a query before a more specific runtime read', async () => {
    const app = await application({
      'types.ts':
        'export type Props = { mode: "A"; data: string } | { mode: "B"; data: number } | { mode: null; data: string };',
      [EDITOR]: [
        "import type { Props } from '@/types';",
        editor(
          '{ mode, data }: Props',
          'if (!mode) return null;',
          OPEN,
          'const value: typeof data = 42;',
          'const display = mode === "B" ? value : data.trim();',
          'if (open) return <i>{display}</i>;',
          'return <button onClick={() => setOpen(!open)}>{display}</button>;',
        ),
      ].join('\n'),
    });
    apps.push(app);
    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    writeOutputs(result.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('follows the same imported hook through a destructured namespace and local alias', async () => {
    const app = await application({
      [EDITOR]: [
        "import * as Helpers from '@/helper';",
        editor(
          '',
          OPEN,
          'const { makeId: local } = Helpers;',
          'if (!open) return null;',
          'const make = local;',
          'return <b id={make()} />;',
        ),
      ].join('\n'),
      'helper.ts': "'use client'; export { useId as makeId } from 'react';",
    });
    apps.push(app);

    expect(compile(app).refusals[0]?.message).toContain('unconditionally');
  });

  it('links reads in sibling scopes to their own definitions and dependencies', async () => {
    const app = await application({
      [EDITOR]: editor(
        '{ first, last }: { first: string; last: string }',
        OPEN,
        'if (open) { const label = first; return <i>{label}</i>; }',
        'else { const label = last; return <b>{label}</b>; }',
      ),
    });
    apps.push(app);
    const exits: string[][] = [];
    choosePlansWith(({ input }, today) => {
      const { component, sides } = input;
      if (component.name === 'Editor' && component.render) {
        const bindings = bindingsOf(component);
        const graph = new ComponentDependencies(component, sides);
        for (const exit of component.render.exits) {
          const dependencies = graph.dependenciesOf(exit, 'browser');
          exits.push(
            [...bindings.definitions.keys()]
              .filter((binding) => dependencies.has(binding))
              .map((binding) => binding.text),
          );
        }
      }
      return today;
    });
    try {
      expect(compile(app).refusals).toStrictEqual([]);
      expect(exits).toContainEqual(expect.arrayContaining(['label', 'first']));
      expect(exits).toContainEqual(expect.arrayContaining(['label', 'last']));

      for (const exit of exits) expect(exit).toHaveLength(2);
    } finally {
      choosePlansWith(undefined);
    }
  });
});
