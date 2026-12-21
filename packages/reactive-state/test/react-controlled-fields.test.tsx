// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { type ComponentProps, type ComponentType, useId } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TextInput } from '@/ui';

import { type Elements, renderTree } from '../src/next/render.ts';
import { type ClientPartProps, LiveRoot, type LiveRootProps } from '../src/react/index.tsx';
import { resetPage } from '../src/runtime/page.ts';
import { compileProjectComponent } from './support/compile-project-component.ts';
import { deferred, FakeEventSource, forgetSources, frameAt, opened } from './support/page.ts';

vi.mock(import('next/navigation'), () => ({ useRouter: () => ({ refresh: vi.fn() }) as never }));
const inputIds = vi.hoisted(() => vi.fn<(id: string) => void>());
vi.mock(import('@/ui'), async (load) => {
  const ui = await load();
  function InputWithId(props: Readonly<ComponentProps<typeof TextInput>>) {
    inputIds(useId());
    return <ui.TextInput {...props} />;
  }
  return { ...ui, TextInput: InputWithId };
});

const field = 'notes:alice:memo';
function states(user: string, onRead?: (key: string) => void, target = field) {
  return {
    get memo() {
      onRead?.('memo');
      return { field: target, binding: `binding:${target}`, set: `set:${target}` };
    },
    get noteUser() {
      onRead?.('noteUser');
      return { value: user };
    },
  };
}

const id = 'components/own-project-note';

async function fixture(testFile: string) {
  const file = createRequire(testFile).resolve(
    '../../../fixtures/next-project-todo/.reactive/elements.ts',
  );
  const { elements } = (await import(file)) as { elements: Elements };
  return elements;
}

function note(elements: Elements, input: ReturnType<typeof states>) {
  return renderTree(
    {
      component: id,
      key: 'note',
      kind: 'client',
      part: { props: {}, slots: {}, states: input },
    },
    elements,
  );
}

describe('the generated pair of controlled text fields', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it.each(['generated', 'shadow'])(
    'sends the registered %s note reference and input in Flight',
    (variant) => {
      const probe = fileURLToPath(import.meta.resolve('./support/registered-client-flight.mjs'));

      expect(() => {
        return execFileSync(
          process.execPath,
          ['--conditions=react-server', probe, 'next-project-todo', variant],
          {
            env: { ...process.env, NODE_ENV: 'production' },
            timeout: 15_000,
          },
        );
      }).not.toThrow();
    },
  );

  it('hydrates the original field positions and restores a reset sibling through composition and refresh', async ({
    task,
  }) => {
    const file = task.file.filepath;
    const elements = await fixture(file);
    const base = await compileProjectComponent(
      file,
      'own-project-note',
      'data-note-user={noteUser}',
      'data-note-user={String(noteUser)}',
    );
    const { default: Baseline } = (await import(`${base}.client.tsx`)) as {
      default: ComponentType<ClientPartProps>;
    };
    const pending = deferred<Awaited<ReturnType<LiveRootProps['update']>>>();
    const update = vi.fn<LiveRootProps['update']>(() => pending.promise);
    const view = vi.fn<LiveRootProps['view']>();
    const readInput = vi.fn<(key: string) => void>();
    const tree = (registered: Elements, revision: number, user: string) => {
      return (
        <LiveRoot
          events="/events"
          session="alice"
          frame={frameAt(revision, { [field]: 'Saved' })}
          update={update}
          view={view}
        >
          <form>{note(registered, states(user, readInput))}</form>
        </LiveRoot>
      );
    };
    const before = renderToString(tree({ ...elements, clients: { [id]: Baseline } }, 1, 'alice'));
    const originalId = inputIds.mock.lastCall?.[0];
    const legacy = renderToString(tree({ ...elements, stateClients: {} }, 1, 'alice'));
    assert.isDefined(originalId);
    const first = tree(elements, 1, 'alice');
    const html = renderToString(first);

    expect([html, legacy, inputIds.mock.lastCall?.[0]]).toStrictEqual([before, before, originalId]);

    const container = document.createElement('div');
    container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
    document.body.append(container);
    const ui = within(container);
    const memo = ui.getByRole<HTMLInputElement>('textbox', { name: '自分の永続メモ' });
    const draft = ui.getByTestId<HTMLTextAreaElement>('own-note-draft');
    const section = ui.getByTestId('own-project-note');
    const onRecoverableError = vi.fn();
    const { rerender } = render(first, { container, hydrate: true, onRecoverableError });
    readInput.mockClear();
    draft.focus();
    fireEvent.change(draft, { target: { value: 'Local' } });
    memo.defaultValue = 'Reset';
    memo.form?.reset();

    const resetMemo = memo.value;

    fireEvent.change(draft, { target: { value: 'Draft' } });

    expect([resetMemo, memo.value, readInput.mock.calls]).toStrictEqual(['Reset', 'Saved', []]);

    draft.defaultValue = '';
    memo.form?.reset();

    expect(draft.value).toBe('');

    fireEvent.compositionStart(memo);
    fireEvent.input(memo, { target: { value: '編' }, isComposing: true });

    expect(update).not.toHaveBeenCalled();

    fireEvent.compositionEnd(memo);
    fireEvent.input(memo, { target: { value: '編' }, isComposing: false });

    expect([update.mock.calls.length, draft.value]).toStrictEqual([1, 'Draft']);

    rerender(tree(elements, 2, 'new owner'));

    expect(
      ui.getByRole('textbox', { name: '自分の永続メモ' }) === memo &&
        ui.getByTestId('own-note-draft') === draft,
    ).toBe(true);
    expect([section.dataset['noteUser'], draft.value, document.activeElement]).toStrictEqual([
      'new owner',
      'Draft',
      draft,
    ]);
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('writes through the refreshed memo field and updater while keeping the draft', async ({
    task,
  }) => {
    const elements = await fixture(task.file.filepath);
    const pending = deferred<Awaited<ReturnType<LiveRootProps['update']>>>();
    const update = vi.fn<LiveRootProps['update']>(() => pending.promise);
    const view = vi.fn<LiveRootProps['view']>();
    function tree(revision: number, target: string, value: string) {
      return (
        <LiveRoot
          events="/events"
          session="alice"
          frame={frameAt(revision, { [target]: value })}
          update={update}
          view={view}
        >
          {note(elements, states('alice', undefined, target))}
        </LiveRoot>
      );
    }
    const { container, rerender } = render(tree(1, field, 'Before'));
    const ui = within(container);
    const draft = ui.getByTestId<HTMLTextAreaElement>('own-note-draft');
    fireEvent.change(draft, { target: { value: 'Local draft' } });
    const next = 'notes:other:memo';
    rerender(tree(2, next, 'After'));
    const memo = ui.getByRole<HTMLInputElement>('textbox', { name: '自分の永続メモ' });

    expect([memo.value, draft.value]).toStrictEqual(['After', 'Local draft']);

    fireEvent.change(memo, { target: { value: 'Edit' } });

    expect(update).toHaveBeenCalledExactlyOnceWith({
      binding: `binding:${next}`,
      operationId: expect.any(String) as unknown,
      updaterId: `set:${next}`,
      value: 'Edit',
    });
  });

  it('drops both fields on denial and mounts the newly authorized values', async ({ task }) => {
    const elements = await fixture(task.file.filepath);
    const restored = deferred<Awaited<ReturnType<LiveRootProps['view']>>>();
    const view = vi.fn<LiveRootProps['view']>(() => restored.promise);
    function authorized(owner: string) {
      return note(elements, states(owner));
    }
    const { container } = render(
      <LiveRoot
        events="/events"
        session="alice"
        frame={frameAt(1, { [field]: 'Before' })}
        update={vi.fn()}
        view={view}
      >
        {authorized('alice')}
      </LiveRoot>,
    );
    const ui = within(container);
    const before = ui.getByTestId('own-note-draft');
    fireEvent.change(before, { target: { value: 'Private draft' } });
    const stream = opened.find((entry) => !entry.closed);
    assert.isDefined(stream);
    await act(async () => {
      stream.emit('denied', { frame: { revision: 2 } });
      await Promise.resolve();
    });

    expect(container.childElementCount).toBe(0);

    await act(async () => {
      restored.resolve({
        ok: true,
        value: {
          children: authorized('restored'),
          status: 'rendered',
          frame: frameAt(3, { [field]: 'Authorized' }),
        },
      });
      await restored.promise;
    });
    const draft = ui.getByTestId<HTMLTextAreaElement>('own-note-draft');

    expect(draft).not.toBe(before);
    expect([
      draft.value,
      ui.getByRole<HTMLInputElement>('textbox', { name: '自分の永続メモ' }).value,
      ui.getByTestId('own-project-note').dataset['noteUser'],
    ]).toStrictEqual(['', 'Authorized', 'restored']);
  });
});
