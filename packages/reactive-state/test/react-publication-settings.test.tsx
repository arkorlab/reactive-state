// @vitest-environment jsdom
import { createRequire } from 'node:module';

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { type ComponentProps, type ComponentType, useId } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { TextInput } from '@/ui';

import { operate } from '../src/next/index.ts';
import { type ClientPartProps, type Live, LiveContext } from '../src/react/state.ts';
import { PageStore, type Send } from '../src/runtime/store.ts';
import { compileProjectComponent } from './support/compile-project-component.ts';
import { deferred, frameAt, refusal } from './support/page.ts';

vi.mock(import('../src/next/index.ts'), () => ({ operate: vi.fn().mockResolvedValue(undefined) }));

vi.mock(import('@/ui'), async (load) => {
  const ui = await load();
  function IdentifiedInput(props: Readonly<ComponentProps<typeof TextInput>>) {
    return (
      <span id={useId()}>
        <ui.TextInput {...props} />
      </span>
    );
  }
  return { ...ui, TextInput: IdentifiedInput };
});

const states = {
  internalNote: { field: 'note', binding: 'note-row', set: 'setNote' },
  published: { field: 'published' },
  title: { field: 'title', binding: 'title-row', set: 'setTitle' },
};
const frame = frameAt(1, { note: 'Internal note', published: false, title: 'Board' });
const server: Live = { frame, session: 'alice', sites: null, store: null, send: vi.fn() };
type ViewType = ComponentType<ClientPartProps>;

interface ProjectAction {
  bind: (receiver: null, projectId: string) => (data: FormData) => Promise<void>;
}

async function fixture(file: string) {
  const require = createRequire(file);
  const entry =
    require.resolve('../../../fixtures/next-project-todo/.reactive/components/publication-settings.view.tsx');
  const stubs =
    require.resolve('../../../fixtures/next-project-todo/.reactive/actions/publication.ts');
  const { default: View } = (await import(entry)) as { default: ViewType };
  const actions = (await import(stubs)) as {
    publishBoard: ProjectAction;
    withdrawBoard: ProjectAction;
  };
  return { View, actions };
}

function publication(
  View: ViewType,
  projectId: string,
  live: Live,
  descriptors: ClientPartProps['part']['states'] = states,
) {
  return (
    <LiveContext value={live}>
      <View part={{ props: { projectId }, slots: {}, states: descriptors }} />
    </LiveContext>
  );
}

function actionsAndLinks(actions: Awaited<ReturnType<typeof fixture>>['actions']) {
  const publish = vi.spyOn(actions.publishBoard, 'bind');
  const withdraw = vi.spyOn(actions.withdrawBoard, 'bind');
  const encoded = vi.spyOn(globalThis, 'encodeURIComponent');
  return (id: string) => {
    return [
      publish.mock.calls.length,
      withdraw.mock.calls.length,
      encoded.mock.calls.filter(([input]) => input === id).length,
    ];
  };
}

describe('the generated publication settings', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('submits both generated publication actions with the project bound by the current view', async ({
    task,
  }) => {
    const { View } = await fixture(task.file.filepath);
    const { container, rerender } = render(publication(View, 'p one', server));
    const ui = within(container);
    const title = ui.getByRole<HTMLInputElement>('textbox', { name: 'プロジェクト名' });

    expect(title.value).toBe('Board');
    expect(ui.getByRole('link', { name: '公開ボードを開く' }).getAttribute('href')).toBe(
      '/boards/p%20one',
    );

    await act(async () => {
      fireEvent.click(ui.getByRole('button', { name: '公開する' }));
      await Promise.resolve();
    });
    const other = frameAt(2, { secondTitle: 'Second', published: true, note: 'Private' });
    const otherStates = {
      ...states,
      title: { field: 'secondTitle', binding: 'second-row', set: 'setSecondTitle' },
    };
    rerender(publication(View, 'p/two', { ...server, frame: other }, otherStates));
    await act(async () => {
      fireEvent.click(ui.getByRole('button', { name: '公開を取り消す' }));
      await Promise.resolve();
    });

    expect([
      ui.getByRole('textbox', { name: 'プロジェクト名' }) === title,
      title.value,
      ui.getByTestId('publication-state').dataset['published'],
    ]).toStrictEqual([true, 'Second', 'true']);
    expect(ui.getByRole('link', { name: '編集画面へ戻る' }).getAttribute('href')).toBe(
      '/projects/p%2Ftwo',
    );
    expect(vi.mocked(operate).mock.calls).toStrictEqual([
      [
        'actions/publication',
        'publishBoard',
        ['p one', expect.any(FormData)],
        expect.stringMatching(/^b_[a-f0-9]+$/u),
      ],
      [
        'actions/publication',
        'withdrawBoard',
        ['p/two', expect.any(FormData)],
        expect.stringMatching(/^b_[a-f0-9]+$/u),
      ],
    ]);
  });

  it('reads every subscribed frame field before binding forms and encoding a malformed project ID', async ({
    task,
  }) => {
    const { View, actions } = await fixture(task.file.filepath);
    const counts = actionsAndLinks(actions);
    const malformed = '\u{D800}';
    const incomplete = { ...server, frame: frameAt(1, { title: 'Board', published: false }) };

    expect(() => renderToString(publication(View, malformed, incomplete))).toThrow(
      'The frame holds no value of note',
    );
    expect(counts(malformed)).toStrictEqual([0, 0, 0]);
    expect(() => renderToString(publication(View, malformed, server))).toThrow(URIError);
    expect(counts(malformed)).toStrictEqual([1, 1, 1]);
  });

  it('hydrates the original field IDs and nodes and reuses the forms and links through edits and rollback', async ({
    task,
  }) => {
    const { View, actions } = await fixture(task.file.filepath);
    const base = await compileProjectComponent(
      task.file.filepath,
      'publication-settings',
      'String(published)',
      'JSON.stringify(published)',
    );
    const { default: Unsplit } = (await import(`${base}.view.tsx`)) as { default: ViewType };
    const before = renderToString(publication(Unsplit, 'p one', server));
    const counts = actionsAndLinks(actions);
    const initial = renderToString(publication(View, 'p one', server));

    expect([initial, counts('p one')]).toStrictEqual([before, [1, 1, 2]]);

    const store = new PageStore();
    onTestFinished(() => {
      store.dispose();
    });
    store.attach('panel', frame, 'alice');
    const pending = deferred<Awaited<ReturnType<Send>>>();
    const send = vi.fn<Send>(() => pending.promise);
    const live = { ...server, store, send };
    const container = document.createElement('div');
    container.append(...new DOMParser().parseFromString(initial, 'text/html').body.childNodes);
    document.body.append(container);
    const ids = Array.from(
      container.querySelectorAll(':scope label span[id]'),
      (element) => element.id,
    );

    expect(new Set(ids).size).toBe(2);

    const ui = within(container);
    const title = ui.getByRole<HTMLInputElement>('textbox', { name: 'プロジェクト名' });
    const note = ui.getByRole<HTMLInputElement>('textbox', { name: '非公開の内部メモ' });
    const form = ui.getByRole('button', { name: '公開する' }).closest('form');
    const board = ui.getByRole('link', { name: '公開ボードを開く' });
    const onRecoverableError = vi.fn();
    const { rerender } = render(publication(View, 'p one', live), {
      container,
      hydrate: true,
      onRecoverableError,
    });

    vi.clearAllMocks();
    const reset = document.createElement('form');
    reset.id = 'field-reset';
    container.append(reset);
    note.setAttribute('form', reset.id);
    note.defaultValue = 'Reset';
    reset.reset();
    const resetValue = note.value;
    title.focus();
    fireEvent.compositionStart(title);
    fireEvent.input(title, { target: { value: '編' }, isComposing: true });
    const composingCalls = send.mock.calls.length;
    fireEvent.compositionEnd(title);
    fireEvent.input(title, { target: { value: '編' }, isComposing: false });

    expect([
      resetValue,
      note.value,
      composingCalls,
      send.mock.calls.length,
      title.value,
      counts('p one'),
    ]).toStrictEqual(['Reset', 'Internal note', 0, 1, '編', [0, 0, 0]]);

    await act(async () => {
      pending.resolve(refusal(422, 'INVALID_VALUE', 'Rejected'));
      await pending.promise;
    });

    expect([title.value, note.value, counts('p one')]).toStrictEqual([
      'Board',
      'Internal note',
      [0, 0, 0],
    ]);

    rerender(publication(View, 'p/two', live));

    expect([
      board.getAttribute('href'),
      counts('p/two'),
      document.activeElement === title,
    ]).toStrictEqual(['/boards/p%2Ftwo', [1, 1, 2], true]);
    expect([
      ui.getByRole('textbox', { name: 'プロジェクト名' }) === title,
      ui.getByRole('textbox', { name: '非公開の内部メモ' }) === note,
      ui.getByRole('button', { name: '公開する' }).closest('form') === form,
      ui.getByRole('link', { name: '公開ボードを開く' }) === board,
      onRecoverableError.mock.calls.length,
    ]).toStrictEqual([true, true, true, true, 0]);
  });
});
