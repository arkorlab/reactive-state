import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { application, output, typeCheck } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const EDITOR = `import { eq } from 'drizzle-orm';
import { useState } from 'react';
import { useReactiveState } from '@arkorlab/reactive-state';
import { db } from '@/db';
import type { Draft } from '@/draft';
import { todos } from '@/schema';

export default function Editor({ id, seed, initial }: { id: string; seed: string; initial: Draft }) {
  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);
  const [draft] = useState(title);
  const [prefix] = useState(seed);
  const [suffix] = useState(() => '!');
  const [form] = useState({ text: seed, edits: [1] });
  const [named] = useState(initial);
  const [point] = useState(() => [seed, 1] as const);
  const [choice] = useState(() => seed ? { text: seed } : null);
  const tuple = useState(seed);
  const [label] = tuple;
  const prefixAlias = prefix;
  const indexed = tuple[0];
  const selected = useState(() => seed)[0];
  return <button onClick={() => setTitle(previous =>
    previous + prefix + draft + form.text + form.edits.length + named.title + point[0] + (choice?.text ?? '') +
      suffix + label + prefixAlias + indexed + selected
  )}>{String(title)}</button>;
}
`;

const INNER = `import { useState } from 'react';
import { useReactiveState } from '@arkorlab/reactive-state';
import type { FieldRef } from '@arkorlab/reactive-state/program';

export function useEditor(ref: FieldRef<string>, seed: string) {
  const [title, setTitle] = useReactiveState(ref);
  const [draft] = useState(() => seed);
  const append = () => setTitle(previous => previous + draft);
  const alias = draft;
  return { title, setTitle, draft: alias, append };
}`;

const OUTER = `import { useReactiveState } from '@arkorlab/reactive-state';
import type { FieldRef } from '@arkorlab/reactive-state/program';
import { useEditor } from '@/hooks/use-editor';

export function useOuter(ref: FieldRef<string>, seed: string) {
  const { title, setTitle, draft, append } = useEditor(ref, seed);
  const [open] = useReactiveState(true);
  return { title, setTitle, draft, append, open };
}`;

function refusedEditor(declaration: string): string {
  return `import { eq } from 'drizzle-orm';
import { useState } from 'react';
import { useReactiveState } from '@arkorlab/reactive-state';
import { db } from '@/db';
import { todos } from '@/schema';
export default function Editor({ id }: { id: string }) {
  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);
  const ${declaration};
  return <button onClick={() => setTitle(previous => previous + String(draft))}>{String(title)}</button>;
}`;
}

describe('inferred native React state in persistent updaters', () => {
  const { apps, compile } = compilerApplications();

  it('keeps type-only prop queries in render blocks without shipping the prop', async () => {
    const app = await application({
      'components/editor.reactive.tsx': [
        "import { useState } from 'react';",
        'export default function Editor({ label }: { label: string }) {',
        '  const [open, setOpen] = useState(false);',
        '  if (open) {',
        "    const empty: typeof label = '';",
        '    return <div><b>{empty}</b></div>;',
        '  }',
        '  return <div><button onClick={() => setOpen(true)}>Open</button></div>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'components/editor.authority.mts')).not.toContain(
      'props: { label }',
    );

    writeOutputs(compiled.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('keeps a server guard on a prop used in the native initializer and a later branch', async () => {
    const app = await application({
      'components/editor.reactive.tsx': [
        "import { useState } from 'react';",
        "export default function Editor({ text }: { text: 'left' | 'right' | null }) {",
        '  if (text === null) return null;',
        '  const initial = text.trim();',
        '  const [value] = useState(initial);',
        '  if (!initial) return null;',
        '  const label = { text };',
        "  if (text === 'left') return <i>{value}</i>;",
        '  return <p>{initial}{text.trim()}{label.text.trim()}</p>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'components/editor.client.tsx')).not.toContain('text === null');

    writeOutputs(compiled.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('types a capture at its use after a client guard', async () => {
    const app = await application({
      'components/editor.reactive.tsx': [
        "import { eq } from 'drizzle-orm';",
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import { db } from '@/db';",
        "import { todos } from '@/schema';",
        '',
        'export default function Editor({ id }: { id: string }) {',
        '  const [suffix] = useReactiveState<string | null>("!");',
        '  const [labels] = useReactiveState<Record<string, string> | null>({text:"ok"});',
        '  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);',
        '  const { end }: { end: string | null } = { end: suffix };',
        '  const [start]: [string | null] = [suffix];',
        '  if (suffix === null || !labels || !start || !end) return null;',
        "  return <button onClick={() => setTitle(previous => previous + suffix.trim() + start.trim() + end.trim() + (labels['text'] ?? ''))}>{title}</button>;",
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it.each([
    {
      source: 'an annotated pattern',
      type: '{ suffix?: string }',
      declaration: 'const { suffix }: { suffix?: string } = value;',
      guard: 'suffix !== undefined',
      edit: 'suffix.trim()',
    },
    {
      source: 'inferred native state',
      type: '{ suffix?: string }',
      declaration: 'const [suffix] = useState(value.suffix);',
      guard: 'suffix !== undefined',
      edit: 'suffix.trim()',
    },
    {
      source: 'a union with an optional member',
      type: '{ id: string; title?: string } | { id: string }',
      declaration: '',
      guard: '"title" in value',
      edit: 'value.title',
    },
  ])(
    'preserves an event guard on a capture from $source',
    async ({ type, declaration, guard, edit }) => {
      const app = await application({
        'components/editor.reactive.tsx': `import { eq } from 'drizzle-orm';
import { useState } from 'react';
import { useReactiveState } from '@arkorlab/reactive-state';
import { db } from '@/db';
import { todos } from '@/schema';
export default function Editor({ id, value }: { id: string; value: ${type} }) {
  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);
  ${declaration}
  return <button onClick={() => {
    if (${guard}) setTitle(previous => previous + ${edit});
  }}>Save</button>;
}`,
      });
      apps.push(app);
      const compiled = compile(app);

      expect(compiled.refusals).toStrictEqual([]);
      expect(output(compiled, app, 'components/editor.authority.mts')).toContain(
        `previous + ${edit}`,
      );

      writeOutputs(compiled.outputs, app.out);

      expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
    },
  );

  it('carries drafts initialized from a prop, a field, a lazy value and a JSON record', async () => {
    const app = await application({
      'components/editor.reactive.tsx': EDITOR,
      'draft.ts': 'export type Draft = { title: string; edits: number[] };',
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const authority = output(compiled, app, 'components/editor.authority.mts');

    expect(authority).toContain('draft: string');
    expect(authority).toContain('prefix: string');
    expect(authority).toContain('suffix: string');
    expect(authority).not.toContain('useState');

    writeOutputs(compiled.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('carries an inferred draft through a hook and a second hook returning it', async () => {
    const app = await application({
      'components/editor.reactive.tsx': `import { eq } from 'drizzle-orm';
import { useOuter } from '@/hooks/use-outer';
import { db } from '@/db';
import { todos } from '@/schema';
export default function Editor({ id, seed }: { id: string; seed: string }) {
  const { title, setTitle, draft, append } = useOuter(db.todos.where(eq(todos.id, id)).title, seed);
  return <section><button onClick={() => append()}>{String(title)}</button>
    <button onClick={() => setTitle(previous => previous + draft)}>Save</button></section>;
}`,
      'hooks/use-editor.ts': INNER,
      'hooks/use-outer.ts': OUTER,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const authority = output(compiled, app, 'components/editor.authority.mts');

    expect(authority.match(/\{ draft \}: \{ draft: string \}/gu)).toHaveLength(2);

    writeOutputs(compiled.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('captures a plain wrapper result and slot zero of a mixed hook returning the React tuple', async () => {
    const app = await application({
      'hooks/use-draft.ts': `import { useState } from 'react';
export function useDraft(seed: string) { return useState(seed); }
export function useLabel(seed: string) { const [value] = useState(seed); return value; }
export function useForm(seed: string) {
  const [text, setText] = useState(() => seed);
  return { text, setText };
}`,
      'hooks/use-mixed.ts': `import { useState } from 'react';
import { useReactiveState } from '@arkorlab/reactive-state';
export function useMixed(seed: string) {
  const [enabled] = useReactiveState(true);
  return useState(enabled ? seed : '');
}`,
      'label.ts': 'export type Label = string;',
      'components/editor.reactive.tsx': `import { eq } from 'drizzle-orm';
import { db } from '@/db';
import type { Label } from '@/label';
import { todos } from '@/schema';
import { useReactiveState } from '@arkorlab/reactive-state';
import { useDraft, useForm, useLabel } from '@/hooks/use-draft';
import { useMixed } from '@/hooks/use-mixed';
export default function Editor({ id }: { id: string }) {
  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);
  const [draft] = useDraft(title);
  const { text } = useForm(title);
  const [extra] = useMixed(title);
  const label: Label = useLabel(title);
  const selected: Label = useDraft(title)[0];
  return <button onClick={() => setTitle(previous => previous + draft + text + extra + label + selected)}>Save</button>;
}`,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const authority = output(compiled, app, 'components/editor.authority.mts');

    expect(authority).toContain('draft: string; text: string; extra: string');
    expect(authority).toContain("label: import('@/label').Label");
    expect(authority).toContain("selected: import('@/label').Label");

    writeOutputs(compiled.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it.each(['suffix?: never', 'suffix: Record<string, string>'])(
    'checks the whole capture at the call before an updater narrows %s',
    async (alternative) => {
      const payload = `{ kind: "append"; suffix: string } | { kind: "keep"; ${alternative} }`;
      const app = await application({
        'components/editor.reactive.tsx': [
          "import { eq } from 'drizzle-orm';",
          "import { useReactiveState } from '@arkorlab/reactive-state';",
          "import { db } from '@/db';",
          "import { todos } from '@/schema';",
          `export default function Editor({ id, value }: { id: string; value: ${payload} }) {`,
          '  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);',
          `  const { kind, suffix }: ${payload} = value;`,
          '  return <button onClick={() => setTitle(prev => kind === "append" ? prev + suffix.trim() : prev)}>{title}</button>;',
          '}',
        ].join('\n'),
      });
      apps.push(app);
      const compiled = compile(app);
      writeOutputs(compiled.outputs, app.out);
      const { stdout } = typeCheck(app);

      expect(stdout).toContain('editor.client.tsx');
      expect(stdout).toContain('error TS1360');
      expect(stdout).toContain("type 'string'");
    },
  );

  it('requires a real refinement to infer an unannotated prefix capture', async () => {
    const app = await application({
      'components/editor.reactive.tsx': refusedEditor('draft = id ? 1 : 2'),
    });
    apps.push(app);

    expect(compile(app).refusals[0]?.reason).toContain('`draft` is captured by an update');
  });

  it('refuses inferred state that cannot cross as JSON and keeps local setters on the client', async () => {
    const cases = {
      date: '[draft] = useState(() => new Date())',
      callback: "[draft] = useState(() => () => 'x')",
      record: "[draft] = useState({ text: 'x', change: () => 1 })",
      unknown: "[draft] = useState(() => 'x' as unknown)",
      any: "[draft] = useState(() => JSON.parse('1'))",
      undef: '[draft] = useState(() => undefined)',
      setter: "[, draft] = useState('x')",
    };
    const files: Record<string, string> = {};
    for (const [key, value] of Object.entries(cases)) {
      files[`components/${key}.reactive.tsx`] = refusedEditor(value);
    }
    const app = await application(files);
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toHaveLength(Object.keys(cases).length);

    for (const { reason } of compiled.refusals)
      expect(reason).toContain('`draft` is captured by an update');
  });
});
