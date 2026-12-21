// @vitest-environment jsdom
import { createRequire } from 'node:module';
import path from 'node:path';

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { type ClientPartProps, LiveContext } from '../src/react/state.ts';
import { PageStore, type Send } from '../src/runtime/store.ts';
import { application, output, typeCheck } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';
import { deferred, frameAt } from './support/page.ts';

describe.each(['next-reactive-d1', 'next-reactive-drizzle'])('%s task title', (fixture) => {
  afterEach(cleanup);

  it('restores a reset checkbox on an optimistic update to the sibling title', async ({ task }) => {
    const require = createRequire(task.file.filepath);
    const entry = require.resolve(
      `../../../fixtures/${fixture}/.reactive/reactive/task-title.client.tsx`,
    );
    const { default: TaskTitle } = (await import(entry)) as {
      default: ComponentType<ClientPartProps>;
    };
    const frame = frameAt(1, { done: false, title: 'Before' });
    const store = new PageStore();
    onTestFinished(() => {
      store.dispose();
    });
    store.attach('tasks', frame, 'alice');
    const send = vi.fn<Send>(() => deferred<Awaited<ReturnType<Send>>>().promise);
    const part = {
      props: {},
      slots: {},
      states: {
        done: { field: 'done', binding: 'task', set: 'setDone' },
        title: { field: 'title', binding: 'task', set: 'setTitle' },
      },
    };
    const { container } = render(
      <LiveContext value={{ frame, session: 'alice', store, send, sites: null }}>
        <form>
          <TaskTitle part={part} />
          <button type="reset">Reset</button>
        </form>
      </LiveContext>,
    );
    const ui = within(container);
    const checkbox = ui.getByRole<HTMLInputElement>('checkbox', { name: 'Done' });
    fireEvent.click(checkbox);

    expect(checkbox.checked).toBe(true);

    fireEvent.click(ui.getByRole('button', { name: 'Reset' }));

    expect(checkbox.checked).toBe(false);

    act(() => {
      store.set({
        field: 'title',
        binding: 'task',
        updaterId: 'setTitle',
        value: 'After',
        session: 'alice',
        send,
      });
    });

    expect(ui.getByRole<HTMLInputElement>('textbox', { name: 'Title' }).value).toBe('After');
    expect(ui.getByRole('checkbox', { name: 'Done', checked: true })).toBe(checkbox);
  });
});

describe('persistent updates inside client branches', () => {
  const { apps, compile } = compilerApplications();

  afterEach(cleanup);

  it('registers block-local updaters by their lexical declarations', async () => {
    const app = await application({
      'components/editor.reactive.tsx': [
        "import { eq } from 'drizzle-orm';",
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        "import { db } from '@/db';",
        "import { todos } from '@/schema';",
        '',
        'export default function Editor({ id }: { id: string }) {',
        '  const [title, setTitle] = useReactiveState(db.todos.where(eq(todos.id, id)).title);',
        '  const [mode, setMode] = useReactiveState("");',
        '  if (!mode) return <><button onClick={() => setMode("trim")}>Trim</button><button onClick={() => setMode("start")}>Start</button></>;',
        '  if (mode === "trim") {',
        '    const edit = ((previous: string) => previous.trim()) satisfies (p: string) => string;',
        '    return <button onClick={() => setTitle(edit)}>{title}</button>;',
        '  } else {',
        "    const edit = ((previous: string) => previous + '!') as (p: string) => string;",
        '    return <button onClick={() => setTitle(edit)}>{title || "Start"}</button>;',
        '  }',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const client = output(compiled, app, 'components/editor.client.tsx');

    expect(client.match(/setTitle\.compiled/gu)).toHaveLength(2);

    writeOutputs(compiled.outputs, app.out);

    expect(typeCheck(app)).toMatchObject({ status: 0, stdout: '', stderr: '' });

    const { default: Editor } = (await import(
      path.join(app.out, 'components/editor.client.tsx')
    )) as { default: ComponentType<ClientPartProps> };
    const authority = output(compiled, app, 'components/editor.authority.mts');
    const sent = new Set<string>();
    for (const [mode, title, expected] of [
      ['Trim', '  First  ', 'First'],
      ['Start', '', '!'],
    ] as const) {
      const frame = frameAt(1, { title });
      const store = new PageStore();
      onTestFinished(() => {
        store.dispose();
      });
      store.attach('tasks', frame, 'alice');
      const send = vi.fn<Send>(() => deferred<Awaited<ReturnType<Send>>>().promise);
      const part = {
        props: {},
        slots: {},
        states: { title: { field: 'title', binding: 'task', set: 'setTitle' } },
      };
      const view = render(
        <LiveContext value={{ frame, session: 'alice', store, send, sites: null }}>
          <Editor part={part} />
        </LiveContext>,
      );
      fireEvent.click(view.getByRole('button', { name: mode }));
      fireEvent.click(view.getByRole('button'));

      expect(view.getByRole('button').textContent).toBe(expected);

      const operation = send.mock.calls[0]?.[0];

      assert.isDefined(operation);

      expect(operation.captures).toStrictEqual({});
      expect(authority).toContain(JSON.stringify(operation.updaterId));

      sent.add(operation.updaterId);
      view.unmount();
    }

    expect(sent.size).toBe(2);
  });
});
