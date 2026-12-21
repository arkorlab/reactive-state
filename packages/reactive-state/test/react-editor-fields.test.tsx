// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { type ComponentProps, useId } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import { Checkbox, TextInput } from '@/ui';

import { type Elements, renderTree } from '../src/next/render.ts';
import {
  type ClientPartProps,
  LiveRoot,
  type LiveRootProps,
  stateOf,
  useReactiveState,
} from '../src/react/index.tsx';
import { resetPage } from '../src/runtime/page.ts';
import {
  deferred,
  FakeEventSource,
  forgetSources,
  frameAt,
  opened,
  receipt,
} from './support/page.ts';

vi.mock(import('next/navigation'), () => ({ useRouter: () => ({ refresh: vi.fn() }) as never }));
vi.mock(import('@/ui'), async () => {
  const controls = await import('../../../fixtures/next-reactive-state/ui.tsx');
  function TextWithId(props: Readonly<ComponentProps<typeof TextInput>>) {
    return <controls.TextInput {...props} aria-label={useId()} />;
  }
  function CheckWithId(props: Readonly<ComponentProps<typeof Checkbox>>) {
    return <controls.Checkbox {...props} aria-label={useId()} />;
  }
  return { ...controls, Checkbox: CheckWithId, TextInput: TextWithId };
});

// Keep both subscriptions and the five sibling positions in the reference owner.
function Unsplit({ part }: ClientPartProps) {
  const { id } = part.props as { readonly id: string };
  const [title, setTitle] = useReactiveState(stateOf<string>(part, 'title'));
  const [completed, setCompleted] = useReactiveState(stateOf<boolean>(part, 'completed'));
  const [expanded, setExpanded] = useReactiveState(false);
  return (
    <section>
      <TextInput value={title} onChange={setTitle} />
      <Checkbox checked={completed} onCheckedChange={setCompleted} />
      <p>{completed ? '完了' : '未完了'}</p>
      <button
        onClick={() => {
          setExpanded((open) => !open);
        }}
      >
        詳細
      </button>
      {expanded && <p>編集中の Todo: {id}</p>}
    </section>
  );
}

async function fixture(file: string) {
  const path = createRequire(file).resolve(
    '../../../fixtures/next-reactive-state/.reactive/elements.ts',
  );
  const { elements } = (await import(path)) as { elements: Elements };
  const pending = deferred<Awaited<ReturnType<LiveRootProps['update']>>>();
  const queued = deferred<Awaited<ReturnType<LiveRootProps['update']>>>();
  const update = vi
    .fn<LiveRootProps['update']>(() => queued.promise)
    .mockReturnValueOnce(pending.promise);
  const view = vi.fn<LiveRootProps['view']>();
  const readId = vi.fn((id: string) => id);
  function form(id: string, registry = elements) {
    const part = {
      props: {
        get id() {
          return readId(id);
        },
      },
      slots: {},
      states: {
        completed: { binding: `${id}:completed`, field: `${id}:completed`, set: 'setCompleted' },
        title: { binding: `${id}:title`, field: `${id}:title`, set: 'setTitle' },
      },
    };
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        {renderTree({ component: 'todo-editor', key: id, kind: 'client', part }, registry)}
      </form>
    );
  }
  function tree(registry = elements) {
    return (
      <LiveRoot
        events="/events"
        session="alice"
        frame={frameAt(1, { 'a:title': 'First', 'a:completed': false })}
        update={update}
        view={view}
      >
        {form('a', registry)}
      </LiveRoot>
    );
  }
  return { elements, form, pending, readId, tree, update, view };
}

describe('the generated editor fields and disclosure', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it.each([
    ['generated', 'props and states'],
    ['shadow', 'the full part'],
  ])('sends %s editors their keyed Flight reference and %s', (variant) => {
    const probe = fileURLToPath(import.meta.resolve('./support/registered-client-flight.mjs'));

    expect(() => {
      return execFileSync(
        process.execPath,
        ['--conditions=react-server', probe, 'next-reactive-state', variant],
        { env: { ...process.env, NODE_ENV: 'production' }, timeout: 15_000 },
      );
    }).not.toThrow();
  });

  it.for(['generated', 'legacy'])('hydrates the %s editor', async (mode, { task }) => {
    const { elements, tree, readId } = await fixture(task.file.filepath);
    const registry = mode === 'generated' ? elements : { ...elements, propsStateClients: {} };
    const initial = tree(registry);
    const html = renderToString(initial);

    expect(html).toBe(renderToString(tree({ ...elements, clients: { 'todo-editor': Unsplit } })));

    const container = document.createElement('div');
    container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
    document.body.append(container);
    const ui = within(container);
    const title = ui.getByRole<HTMLInputElement>('textbox');
    const check = ui.getByRole<HTMLInputElement>('checkbox');
    const onRecoverableError = vi.fn();
    render(initial, { container, hydrate: true, onRecoverableError });
    fireEvent.click(ui.getByRole('button', { name: '詳細' }));
    const panel = ui.getByText('編集中の Todo: a');
    readId.mockClear();
    title.focus();
    fireEvent.click(check);

    expect([check.checked, ui.getByText('完了').textContent, readId.mock.calls]).toStrictEqual([
      true,
      '完了',
      [],
    ]);
    expect(
      container.contains(panel) &&
        ui.getByRole('textbox') === title &&
        document.activeElement === title,
    ).toBe(true);
    expect(onRecoverableError).not.toHaveBeenCalled();

    title.defaultValue = 'Reset on toggle';
    title.form?.reset();

    expect([title.value, check.checked]).toStrictEqual(['Reset on toggle', false]);

    fireEvent.click(ui.getByRole('button', { name: '詳細' }));

    expect([title.value, check.checked, container.contains(panel)]).toStrictEqual([
      'First',
      true,
      false,
    ]);
  });

  it('restores both controlled fields after native resets and writes a finished composition once', async ({
    task,
  }) => {
    const { tree, pending, update } = await fixture(task.file.filepath);
    const { container } = render(tree());
    const ui = within(container);
    const title = ui.getByRole<HTMLInputElement>('textbox');
    const check = ui.getByRole<HTMLInputElement>('checkbox');
    title.defaultValue = 'reset';
    title.form?.reset();

    expect(title.value).toBe('reset');

    fireEvent.click(check);

    expect(title.value).toBe('First');

    check.form?.reset();

    expect(check.checked).toBe(false);

    fireEvent.compositionStart(title);
    fireEvent.input(title, { target: { value: '編' }, isComposing: true });

    expect(update).toHaveBeenCalledTimes(1);

    fireEvent.compositionEnd(title);
    fireEvent.input(title, { target: { value: '編' }, isComposing: false });

    expect([title.value, check.checked]).toStrictEqual(['編', true]);

    // The page serializes writes. Let the checkbox operation finish before observing the title write.
    const operation = update.mock.calls[0]?.[0] as { operationId: string };

    expect(operation).toMatchObject({ binding: 'a:completed', value: true });

    await act(async () => {
      pending.resolve(receipt(operation.operationId, 2));
      await pending.promise;
    });

    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.lastCall?.[0]).toMatchObject({
      binding: 'a:title',
      updaterId: 'setTitle',
      value: '編',
    });
  });

  it('drops the open panel and in-progress composition on denial and binds the new grant', async ({
    task,
  }) => {
    const { tree, form, update, view } = await fixture(task.file.filepath);
    const restored = deferred<Awaited<ReturnType<LiveRootProps['view']>>>();
    view.mockReturnValue(restored.promise);
    const { container } = render(tree());
    const ui = within(container);
    const title = ui.getByRole('textbox');
    fireEvent.click(ui.getByRole('button', { name: '詳細' }));
    fireEvent.compositionStart(title);
    fireEvent.input(title, { target: { value: 'draft' }, isComposing: true });
    const source = opened.find((stream) => !stream.closed);
    assert.isDefined(source);
    await act(async () => {
      source.emit('denied', { frame: { revision: 2 } });
      await Promise.resolve();
    });

    expect(container.childElementCount).toBe(0);

    await act(async () => {
      restored.resolve({
        ok: true,
        value: {
          children: form('b'),
          frame: frameAt(3, { 'b:title': 'Restored', 'b:completed': false }),
          status: 'rendered',
        },
      });
      await restored.promise;
    });

    expect(ui.getByDisplayValue('Restored')).not.toBe(title);
    expect(ui.queryByText(/編集中/u)).toBeNull();

    fireEvent.click(ui.getByRole('button', { name: '詳細' }));

    expect(ui.getByText('編集中の Todo: b')).toBeDefined();

    fireEvent.click(ui.getByRole('checkbox'));

    expect(update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ binding: 'b:completed', updaterId: 'setCompleted', value: true }),
    );
  });
});
