import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
// This suite compiles the fixture's application of D1 (`reactiveDb` of a Drizzle schema of
// SQLite's tables), its own sources.
import { application, output, refusalOf, typeCheck } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** A compiled custom hook with a React draft on either side of a database-backed field. */
const EDITOR = `import { useState as useDraft } from 'react';
import { useReactiveState } from '@arkorlab/reactive-state';
import type { FieldRef } from '@arkorlab/reactive-state/program';

export function useEditor(ref: FieldRef<string>) {
  const [draft, setDraft] = useDraft<string>(() => '');
  const [title, setTitle] = useReactiveState(ref);
  const [open, setOpen] = useDraft(false);
  const save = () => setTitle(current => current + draft);
  return { draft, setDraft, title, setTitle, open, setOpen, save };
}
`;

const OUTER = `import { useReactiveState } from '@arkorlab/reactive-state';
import type { FieldRef } from '@arkorlab/reactive-state/program';
import { useEditor } from '@/hooks/use-editor';

export function useOuter(ref: FieldRef<string>) {
  const { draft, setDraft, title, setTitle, open, setOpen, save } = useEditor(ref);
  const [visible] = useReactiveState(true);
  return { draft, setDraft, title, setTitle, open, setOpen, save, visible };
}
`;

const COMPONENT = `import { eq } from 'drizzle-orm';
import React from 'react';
import { useReactiveState } from '@arkorlab/reactive-state';
import { db } from '@/db';
import { todos } from '@/schema';

export default function Counter({ id }: { id: string }) {
  const ref = db.todos.where(eq(todos.id, id));
  const [count, setCount] = useReactiveState(ref.estimate);
  const [step] = React.useState(1);
  const [override] = React.useState<number>();
  return <button onClick={() => {
    if (override !== undefined) setCount(current => current + override + step);
  }}>{String(count)}</button>;
}
`;

/** A component that binds a row of the D1 fixture's Drizzle, and hands its title to `hook`. */
function editor(hook: string, jsx: string, before = ''): string {
  return `import { eq } from 'drizzle-orm';
import { todos } from '@/schema';
import { ${hook} } from '@/hooks/${hook === 'useEditor' ? 'use-editor' : 'use-outer'}';
import { db } from '@/db';
import TodoCommands from '@/components/todo-commands.reactive';

export default function Editor({ projectId, id }: { projectId: string; id: string }) {
  const ref = db.todos.where(eq(todos.id, id));
  const { draft, setDraft, title, setTitle, open, setOpen, save } = ${hook}(ref.title);
  ${before}return ${jsx};
}
`;
}

describe('native React state in a compiled custom hook', () => {
  const { apps, compile } = compilerApplications();

  it.each(['useEditor', 'useOuter'])(
    'keeps the local toggle independent of a field returned by %s',
    async (hook) => {
      const app = await application({
        'hooks/use-editor.ts': EDITOR,
        'hooks/use-outer.ts': OUTER,
        'components/editor.reactive.tsx': editor(
          hook,
          '<b>{title}</b>',
          'if (!open) return <button onClick={() => setOpen(true)}>Open</button>;',
        ),
      });
      apps.push(app);
      const compiled = compile(app);

      expect(compiled.refusals).toStrictEqual([]);
      expect(output(compiled, app, 'components/editor.client.tsx')).toContain('setOpen(true)');
    },
  );

  it.each([
    ['derived value', 'return null;', '<b>{shown}</b>'],
    [
      'value beside a writer',
      'return <button onClick={() => setTitle("")}>Set</button>;',
      '<button onClick={() => setTitle("")}>{title}</button>',
    ],
    ['captured writer', 'return <b>{title}</b>;', '<button onClick={save}>{title}</button>'],
  ])('tracks a %s returned through a mixed hook', async (_, hidden, visible) => {
    const app = await application({
      'hooks/use-editor.ts': EDITOR.replace(
        'return { draft,',
        'const shown = title.trim(); return { shown, draft,',
      ),
      'components/editor.reactive.tsx': editor(
        'useEditor',
        visible,
        `if (!projectId) ${hidden}`,
      ).replace('const { draft,', 'const { shown, draft,'),
    });
    apps.push(app);

    expect(compile(app).refusals[0]?.message).toContain('cannot protect');
  });

  it('captures the explicitly typed value of a directly returned React tuple', async () => {
    const app = await application({
      'hooks/use-editor.ts': `import { useState } from 'react';
import { useReactiveState } from '@arkorlab/reactive-state';
export function useEditor(initial: string) {
  const [enabled] = useReactiveState(true);
  return useState<string>(enabled ? initial : '');
}`,
      'components/editor.reactive.tsx': `import { eq } from 'drizzle-orm';
import { useEditor } from '@/hooks/use-editor';
import { db } from '@/db';
import { todos } from '@/schema';
import { useReactiveState } from '@arkorlab/reactive-state';
export default function Editor({ id }: { id: string }) {
  const [draft, setDraft] = useEditor(id);
  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);
  return <button onClick={() => { setDraft(''); setTitle(previous => previous + draft); }}>{String(title)}</button>;
}`,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'components/editor.authority.mts')).toContain('draft: string');

    writeOutputs(compiled.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('preserves native hook order, lazy initialization and setters through a nested hook', async () => {
    const app = await application({
      'components/editor.reactive.tsx': editor(
        'useOuter',
        '<section><input value={draft} onChange={event => setDraft(event.currentTarget.value)} /><button onClick={() => setOpen(previous => !previous)}>{open}</button><button onClick={save}>{title}</button><button onClick={() => setTitle(current => open ? current + draft : current)}>Apply</button></section>',
      ),
      'hooks/use-editor.ts': EDITOR,
      'hooks/use-outer.ts': OUTER,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const hook = output(compiled, app, 'hooks/use-editor.ts');

    expect(hook).toContain(
      EDITOR.slice(EDITOR.indexOf('  const [draft'), EDITOR.indexOf('  const save')),
    );
    expect(hook).toMatch(/setTitle\.compiled\("u_[\da-f]+", \{ draft \}/u);

    const authority = output(compiled, app, 'components/editor.authority.mts');

    expect(authority).toContain('states: { "useOuter#0.useEditor#0.title": ref.title }');
    expect(authority).toContain('{ draft }: { draft: string }');
    expect(authority).toContain('{ open, draft }: { open: boolean; draft: string }');
    expect(authority).not.toMatch(/useDraft|setDraft|setOpen|from 'react'/u);

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect(checked).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it('types captures of native state from a primitive initial value or a zero-argument generic', async () => {
    const app = await application({ 'components/counter.reactive.tsx': COMPONENT });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const counter = output(compiled, app, 'components/counter.authority.mts');

    expect(counter).toContain('{ override, step }: { override: number; step: number }');

    writeOutputs(compiled.outputs, app.out);
    const checked = typeCheck(app);

    expect(checked).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });

  it.each([
    { hook: 'useEditor', jsx: '<TodoCommands projectId={projectId} id={draft} />' },
    {
      hook: 'useOuter',
      jsx: '<section>{open && <TodoCommands projectId={projectId} id={id} />}</section>',
    },
  ])('explains the reactive state a dynamic site needs from $hook', async ({ hook, jsx }) => {
    const app = await application({
      'components/editor.reactive.tsx': editor(hook, jsx),
      'hooks/use-editor.ts': EDITOR.replace('current => current + draft', 'draft'),
      'hooks/use-outer.ts': OUTER,
    });
    apps.push(app);
    const { reason } = refusalOf(compile(app));

    expect(reason).toContain('useState');
    expect(reason).toContain('useReactiveState');
  });

  it('refuses a call of the imported native hook hidden in an event handler', async () => {
    const app = await application({
      'components/editor.reactive.tsx': editor(
        'useEditor',
        '<button onClick={save}>{title}</button>',
      ),
      'hooks/use-editor.ts': EDITOR.replace(
        'setTitle(current => current + draft)',
        "setTitle(useDraft('later')[0])",
      ),
    });
    apps.push(app);

    expect(refusalOf(compile(app)).reason).toContain('useState');
  });
});
