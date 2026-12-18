// @vitest-environment jsdom
import { createRequire } from 'node:module';

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import type { ComponentType, ReactElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { Frame } from '../src/program.ts';
import type { ClientPartProps } from '../src/react/index.tsx';
import { LiveContext } from '../src/react/state.ts';
import { PageStore, type Send } from '../src/runtime/store.ts';
import { deferred, frameAt, receipt } from './support/page.ts';

function part(id: string): ClientPartProps['part'] {
  const field = (name: string) => ({ field: `${id}:${name}`, binding: `${id}:${name}` });
  return {
    props: {},
    slots: { s0: <p>Commands</p> },
    states: {
      title: field('title'),
      completed: field('completed'),
      'useEstimate#0.estimate': field('estimate'),
    },
  };
}

function fields(id: string, title: string, estimate: number) {
  return { [`${id}:title`]: title, [`${id}:completed`]: false, [`${id}:estimate`]: estimate };
}

async function hydrateEditor(file: string) {
  const module = createRequire(file).resolve(
    '../../../fixtures/next-project-todo/.reactive/components/todo-editor.view.tsx',
  );
  const { default: Editor } = (await import(module)) as { default: ComponentType<ClientPartProps> };
  const pending = deferred<Awaited<ReturnType<Send>>>();
  const send = vi.fn<Send>(() => pending.promise);
  const store = new PageStore();
  onTestFinished(() => {
    store.dispose();
  });
  const first = <Editor key="a" part={part('a')} />;
  function page(frame: Frame, editor: ReactElement = first) {
    return (
      <LiveContext value={{ frame, store, session: 'alice', send, sites: null }}>
        <form>{editor}</form>
      </LiveContext>
    );
  }
  const initial = frameAt(1, fields('a', 'First', 2));
  store.attach('editor', initial, 'alice');
  const container = document.createElement('div');
  const html = renderToString(page(initial));
  container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
  document.body.append(container);
  const ui = within(container);
  const step = ui.getByRole<HTMLSelectElement>('combobox');
  const title = ui.getByRole<HTMLInputElement>('textbox', { name: 'タイトル' });
  const onRecoverableError = vi.fn();
  const { rerender } = render(page(initial), { container, hydrate: true, onRecoverableError });
  const toggle = () => fireEvent.click(ui.getByRole('button', { name: '詳細' }));
  const memo = () => ui.getByRole<HTMLTextAreaElement>('textbox', { name: '自分だけのメモ' });
  return {
    ui,
    step,
    title,
    send,
    pending,
    toggle,
    memo,
    onRecoverableError,
    contextOnly() {
      // Both the editor element and the store snapshots stay identical.
      rerender(page(frameAt(2, initial.fields)));
    },
    receive(frame: Frame, key?: string) {
      act(() => {
        store.attach('editor', frame, 'alice');
        rerender(page(frame, key === undefined ? first : <Editor key={key} part={part(key)} />));
      });
    },
  };
}

describe('the generated Project Todo editor', () => {
  afterEach(cleanup);

  it('hydrates and restores a reset draft on a context-only refresh until the editor key changes', async ({
    task,
  }) => {
    const editor = await hydrateEditor(task.file.filepath);
    const { ui, step, title, send, memo, toggle, onRecoverableError } = editor;

    expect(ui.getByRole('combobox')).toBe(step);
    expect([title.value, step.value]).toStrictEqual(['First', '1']);

    fireEvent.change(step, { target: { value: '5' } });
    toggle();
    const draft = memo();
    fireEvent.change(draft, { target: { value: 'Keep this draft' } });
    draft.defaultValue = 'Reset textarea';
    title.defaultValue = 'Reset title';
    const form = draft.form;
    assert.isNotNull(form);
    form.reset();

    expect([title.value, draft.value]).toStrictEqual(['Reset title', 'Reset textarea']);

    editor.contextOnly();

    expect(memo()).toBe(draft);
    expect([title.value, draft.value, step.value]).toStrictEqual(['First', 'Keep this draft', '5']);

    editor.receive(frameAt(3, fields('b', 'Second', 3)), 'b');

    expect([
      ui.getByDisplayValue('Second') === title,
      ui.getByRole<HTMLSelectElement>('combobox').value,
      ui.queryByRole('textbox', { name: '自分だけのメモ' }),
    ]).toStrictEqual([false, '1', null]);

    toggle();

    expect(memo().value).toBe('');
    expect([send.mock.calls, onRecoverableError.mock.calls]).toStrictEqual([[], []]);
  });

  it('optimistically applies the selected step and preserves the draft across confirmation and toggles', async ({
    task,
  }) => {
    const editor = await hydrateEditor(task.file.filepath);
    const { ui, step, title, send, pending, memo, toggle } = editor;
    fireEvent.change(step, { target: { value: '5' } });
    toggle();
    const draft = memo();
    fireEvent.change(draft, { target: { value: 'Keep this draft' } });
    fireEvent.click(ui.getByRole('button', { name: '見積もり 2 に 5 加算' }));

    expect(ui.getByRole('button', { name: '見積もり 7 に 5 加算' })).toBeDefined();
    expect(send).toHaveBeenCalledTimes(1);

    const operation = send.mock.calls[0]?.[0];
    assert.isDefined(operation);

    expect(operation).toMatchObject({ binding: 'a:estimate', captures: { step: 5 } });

    await act(async () => {
      pending.resolve(receipt(operation.operationId, 2));
      await pending.promise;
    });
    editor.receive(
      frameAt(2, fields('a', 'Confirmed', 9), { operations: [operation.operationId] }),
    );

    expect(ui.getByRole('button', { name: '見積もり 9 に 5 加算' })).toBeDefined();
    expect([title.value, draft.value]).toStrictEqual(['Confirmed', 'Keep this draft']);

    toggle();

    expect(ui.queryByRole('textbox', { name: '自分だけのメモ' })).toBeNull();

    toggle();

    expect(memo().value).toBe('Keep this draft');
  });
});
