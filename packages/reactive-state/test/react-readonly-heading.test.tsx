// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { act, cleanup, render, within } from '@testing-library/react';
import {
  Children,
  type ComponentType,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Frame } from '../src/program.ts';
import { type ClientPartProps, LiveRoot, type LiveRootProps } from '../src/react/index.tsx';
import { page, resetPage } from '../src/runtime/page.ts';
import type { Send } from '../src/runtime/store.ts';
import {
  compileProjectComponent,
  type RuntimeProof,
  sharedProjectComponents,
} from './support/compile-project-component.ts';
import {
  deferred,
  FakeEventSource,
  forgetSources,
  frameAt,
  opened,
  receipt,
} from './support/page.ts';

vi.mock(import('next/navigation'), () => ({ useRouter: () => ({ refresh: vi.fn() }) as never }));

const title = 'todos:t1:title';
const completed = 'todos:t1:completed';
const estimate = 'todos:t1:estimate';
const part = {
  props: {},
  slots: {},
  states: {
    title: { field: title },
    completed: { field: completed },
    estimate: { field: estimate },
  },
};

const fields = { [title]: '', [completed]: false, [estimate]: 2 };

function serverContainer(initial: ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  const sent = new DOMParser().parseFromString(renderToString(initial), 'text/html');
  container.append(...sent.body.childNodes);
  document.body.append(container);
  return container;
}

const sharedVariant = sharedProjectComponents('todo-readonly');

async function compiledDetail(
  testFile: string,
  layout: 'caption' | 'bare' | 'pair' | 'span',
  proof: RuntimeProof = 'proved',
) {
  const caption = '<p>閲覧のみ</p>';
  const heading = "{title || '無題'}";
  const status = "{completed ? '完了' : '未完了'}";
  const estimateText = '見積もり {estimate}';
  const summary = `${status} / ${estimateText}`;
  const paragraphs =
    layout === 'pair'
      ? `<p>${status}</p><p>${estimateText}</p>`
      : `<p data-summary="yes">${summary}</p>`;
  const withoutCaption = [
    `<h3>${heading}</h3>\n      <p>${summary}</p>\n      ${caption}`,
    `${paragraphs}\n      <h3 className="title">${heading}</h3>`,
  ] as const;
  const replacements = {
    bare: withoutCaption,
    caption: [caption, '<p>閲覧のみ {id}</p>'],
    pair: withoutCaption,
    span: [`<h3>${heading}</h3>`, `<span>${heading}</span>`],
  } as const;
  const changes = [replacements[layout]];
  const base =
    layout === 'bare' || layout === 'span'
      ? await sharedVariant(testFile, changes, proof)
      : await compileProjectComponent(testFile, 'todo-readonly', changes);
  const view = `${base}.view.tsx`;
  const hasView = layout === 'caption' || layout === 'span';

  expect(existsSync(view)).toBe(hasView);

  const entry = hasView ? view : `${base}.client.tsx`;
  const { default: Detail } = (await import(entry)) as {
    default: (props: ClientPartProps) => ReactElement<{ children: ReactNode }>;
  };
  return { base, Detail };
}

async function fixture(testFile: string, view = vi.fn<LiveRootProps['view']>()) {
  const require = createRequire(testFile);
  const file =
    require.resolve('../../../fixtures/next-project-todo/.reactive/components/todo-readonly.view.tsx');
  const { default: Detail } = (await import(file)) as { default: ComponentType<ClientPartProps> };
  return liveDetail(<Detail part={part} />, view);
}

function liveDetail(detail: ReactElement, view = vi.fn<LiveRootProps['view']>()) {
  const update = vi.fn<LiveRootProps['update']>();
  const root = (frame: Frame) => {
    return (
      <LiveRoot events="/events" frame={frame} session="alice" update={update} view={view}>
        {detail}
      </LiveRoot>
    );
  };
  return { detail, root, update, view };
}

describe('the generated read-only detail', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it('hydrates the empty title and follows summary updates and a write through a separate binding', async ({
    task,
  }) => {
    const { root, update, view } = await fixture(task.file.filepath);
    const summary = { ...fields, [completed]: true, [estimate]: 7 };
    const initial = root(frameAt(1, fields));
    const container = serverContainer(initial);
    const ui = within(container);
    const heading = ui.getByRole('heading', { level: 3, name: '無題' });
    const paragraph = ui.getByText('未完了 / 見積もり 2');
    const label = ui.getByText('閲覧のみ');
    const onRecoverableError = vi.fn();
    const { rerender } = render(initial, { container, hydrate: true, onRecoverableError });
    rerender(root(frameAt(2, summary)));

    expect(ui.getByRole('heading', { name: '無題' })).toBe(heading);
    expect(ui.getByText('完了 / 見積もり 7')).toBe(paragraph);
    expect(ui.getByText('閲覧のみ')).toBe(label);

    const pending = deferred<Awaited<ReturnType<Send>>>();
    const send = vi.fn<Send>(() => pending.promise);
    act(() => {
      page().store.set({
        field: title,
        binding: 'editor-binding',
        updaterId: 'setTitle',
        session: 'alice',
        value: 'Draft',
        send,
      });
    });
    const operation = send.mock.calls[0]?.[0];
    assert.isDefined(operation);

    expect([heading.textContent, page().store.getStatus().pending]).toStrictEqual(['Draft', 1]);

    rerender(
      root(
        frameAt(3, { ...summary, [title]: 'Confirmed' }, { operations: [operation.operationId] }),
      ),
    );
    await act(async () => {
      pending.resolve(receipt(operation.operationId, 3));
      await pending.promise;
    });

    expect(ui.getByRole('heading', { name: 'Confirmed' })).toBe(heading);
    expect(page().store.getStatus().pending).toBe(0);
    expect([
      send.mock.calls.length,
      update.mock.calls,
      view.mock.calls,
      onRecoverableError.mock.calls,
    ]).toStrictEqual([1, [], [], []]);
  });

  it('hydrates a projected caption beside the heading and keeps its prop outside the client', async ({
    task,
  }) => {
    const { Detail: renderView } = await compiledDetail(task.file.filepath, 'caption');
    const input = { ...part, props: { id: 't<&>1' } };
    const detail = renderView({ part: input });
    const clients = Children.toArray(detail.props.children).flatMap((child) => {
      return isValidElement<Pick<ClientPartProps['part'], 'states'>>(child) &&
        typeof child.type === 'function'
        ? [child.props]
        : [];
    });

    expect(clients).toStrictEqual([{ states: input.states }]);
    expect(clients[0]?.states).toBe(input.states);

    const { root, update, view } = liveDetail(detail);
    const initial = root(frameAt(1, fields));
    const container = serverContainer(initial);
    const ui = within(container);
    const label = ui.getByText('閲覧のみ t<&>1');
    const paragraph = ui.getByText('未完了 / 見積もり 2');
    const heading = ui.getByRole('heading', { level: 3, name: '無題' });
    const onRecoverableError = vi.fn();
    const { rerender } = render(initial, { container, hydrate: true, onRecoverableError });
    rerender(root(frameAt(2, { ...fields, [title]: 'Confirmed', [estimate]: 7 })));

    expect(ui.getByRole('heading', { level: 3, name: 'Confirmed' })).toBe(heading);
    expect(ui.getByText('未完了 / 見積もり 7')).toBe(paragraph);
    expect(ui.getByText('閲覧のみ t<&>1')).toBe(label);
    expect([update.mock.calls, view.mock.calls, onRecoverableError.mock.calls]).toStrictEqual([
      [],
      [],
      [],
    ]);
  });

  it.for([
    ['bare', 'proved'],
    ['pair', 'proved'],
    ['span', 'proved'],
    ['bare', 'unproved'],
    ['span', 'unproved'],
  ] as const)(
    'updates the subscribed paragraph in the %s layout, of a build whose React is %s',
    async ([layout, proof], { task }) => {
      const { base, Detail } = await compiledDetail(task.file.filepath, layout, proof);
      const client = readFileSync(`${base}.client.tsx`, 'utf8');
      const children = new Set(client.match(/(?<=^function )[A-Za-z]+/gmu));

      // Of a build that does not prove it, the client holds today's children of the two.
      expect([...children]).toStrictEqual(
        proof === 'proved' ? ['ClientRegion'] : ['ReadOnlyHeading', 'ReadOnlyParagraph'],
      );

      const summary = layout === 'pair' ? '見積もり' : '未完了 / 見積もり';
      const descriptor = vi.fn(() => part.states.title);
      const input = {
        ...part,
        states: {
          ...part.states,
          get title() {
            return descriptor();
          },
        },
      };
      const readTitle = vi.fn(() => 'Confirmed');
      const readCompleted = vi.fn(() => false);
      const current = {
        ...fields,
        get [title]() {
          return readTitle();
        },
        get [completed]() {
          return readCompleted();
        },
      };
      const { root, update, view } = liveDetail(<Detail part={input} />);
      const initial = root(frameAt(1, current));
      const container = serverContainer(initial);
      const ui = within(container);
      const heading = ui.getByText('Confirmed', { selector: layout === 'span' ? 'span' : 'h3' });
      const paragraph = ui.getByText(`${summary} 2`);
      const status = layout === 'pair' ? ui.getByText('未完了') : undefined;
      const onRecoverableError = vi.fn();
      const { rerender } = render(initial, { container, hydrate: true, onRecoverableError });

      for (const read of [descriptor, readTitle, readCompleted]) {
        expect(read).toHaveBeenCalledWith();

        read.mockClear();
      }
      const pending = deferred<Awaited<ReturnType<Send>>>();
      const send = vi.fn<Send>(() => pending.promise);
      act(() => {
        page().store.set({
          binding: 'editor-binding',
          field: estimate,
          send,
          session: 'alice',
          updaterId: 'setEstimate',
          value: 9,
        });
      });
      const operation = send.mock.calls[0]?.[0];
      assert.isDefined(operation);

      expect(ui.getByText(`${summary} 9`)).toBe(paragraph);
      expect([descriptor.mock.calls, readTitle.mock.calls]).toStrictEqual([[], []]);
      expect(readCompleted.mock.calls.length > 0).toBe(layout !== 'pair');

      rerender(
        root(
          frameAt(
            2,
            { ...fields, [title]: 'Saved', [completed]: true, [estimate]: 8 },
            { operations: [operation.operationId] },
          ),
        ),
      );
      await act(async () => {
        pending.resolve(receipt(operation.operationId, 2));
        await pending.promise;
      });

      expect(ui.getByText('Saved')).toBe(heading);
      expect(ui.getByText(layout === 'pair' ? '見積もり 8' : '完了 / 見積もり 8')).toBe(paragraph);
      expect(layout === 'pair' ? ui.getByText('完了') : undefined).toBe(status);
      expect([update.mock.calls, view.mock.calls, onRecoverableError.mock.calls]).toStrictEqual([
        [],
        [],
        [],
      ]);
    },
  );

  it('sends only the state descriptors across Flight for a span title', async ({ task }) => {
    const { base } = await compiledDetail(task.file.filepath, 'span');
    const probe = fileURLToPath(import.meta.resolve('./support/readonly-flight.mjs'));

    expect(() => {
      return execFileSync(process.execPath, ['--conditions=react-server', probe, 'detail'], {
        cwd: path.dirname(path.dirname(base)),
        env: { ...process.env, NODE_ENV: 'production' },
        timeout: 15_000,
      });
    }).not.toThrow();
  });

  it('hydrates a summary before its attributed heading in the original client root', async ({
    task,
  }) => {
    const { Detail } = await compiledDetail(task.file.filepath, 'bare');
    const { root } = liveDetail(<Detail part={part} />);
    const initial = root(frameAt(1, fields));
    const container = serverContainer(initial);
    const ui = within(container);
    const heading = ui.getByRole('heading', { name: '無題' });
    const paragraph = ui.getByText('未完了 / 見積もり 2');

    expect([
      paragraph.dataset['summary'],
      heading.className,
      paragraph.nextElementSibling,
    ]).toStrictEqual(['yes', 'title', heading]);

    const onRecoverableError = vi.fn();
    const { rerender } = render(initial, { container, hydrate: true, onRecoverableError });
    rerender(root(frameAt(2, { ...fields, [title]: 'Confirmed', [estimate]: 7 })));

    expect(ui.getByText('未完了 / 見積もり 7')).toBe(paragraph);
    expect(ui.getByRole('heading', { name: 'Confirmed' })).toBe(heading);
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('unmounts the detail on a denial and remounts it with newly authorized fields', async ({
    task,
  }) => {
    const restored = deferred<Awaited<ReturnType<LiveRootProps['view']>>>();
    const view = vi.fn<LiveRootProps['view']>(() => restored.promise);
    const { detail, root } = await fixture(task.file.filepath, view);
    const { container, rerender } = render(
      root(frameAt(1, { ...fields, [title]: 'Before denial' })),
    );
    const ui = within(container);
    const heading = ui.getByRole('heading', { level: 3, name: 'Before denial' });
    const paragraph = ui.getByText('未完了 / 見積もり 2');
    const label = ui.getByText('閲覧のみ');

    const source = opened.find((stream) => !stream.closed);
    assert.isDefined(source);
    await act(async () => {
      source.emit('denied', { frame: { revision: 4 } });
      await Promise.resolve();
    });

    expect(container.childElementCount).toBe(0);
    expect(view).toHaveBeenCalledTimes(1);

    rerender(root(frameAt(3, { ...fields, [title]: 'Stale detail' })));

    expect(container.childElementCount).toBe(0);

    await act(async () => {
      restored.resolve({
        ok: true,
        value: {
          children: detail,
          frame: frameAt(5, { ...fields, [title]: 'Restored' }),
          status: 'rendered',
        },
      });
      await restored.promise;
    });

    expect(ui.getByRole('heading', { level: 3, name: 'Restored' })).not.toBe(heading);
    expect(ui.getByText('未完了 / 見積もり 2')).not.toBe(paragraph);
    expect(ui.getByText('閲覧のみ')).not.toBe(label);
  });
});
