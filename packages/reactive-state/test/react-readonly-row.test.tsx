// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { act, cleanup, render, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import { type Elements, renderTree } from '../src/next/render.ts';
import type { Frame, RenderedClient } from '../src/program.ts';
import { LiveRoot, type LiveRootProps } from '../src/react/index.tsx';
import { page, resetPage } from '../src/runtime/page.ts';
import type { Send } from '../src/runtime/store.ts';
import {
  compileProjectComponent,
  sharedProjectComponents,
} from './support/compile-project-component.ts';
import {
  deferred,
  FakeEventSource,
  forgetSources,
  frameAt,
  opened,
  receipt,
  refusal,
} from './support/page.ts';

vi.mock(import('next/navigation'), () => ({ useRouter: () => ({ refresh: vi.fn() }) as never }));

function row(id: string): RenderedClient {
  return {
    component: 'components/todo-row',
    key: id,
    kind: 'client',
    part: {
      props: { filter: 'all', id, projectId: 'P &/' },
      slots: {},
      states: {
        completed: { field: `${id}:completed` },
        estimate: { field: `${id}:estimate` },
        title: { field: `${id}:title` },
      },
    },
  };
}

const fields = {
  't1:completed': false,
  't1:estimate': 2,
  't1:title': '',
  't2:completed': true,
  't2:estimate': 1,
  't2:title': 'Next',
};

const sharedVariant = sharedProjectComponents('todo-row');

async function intrinsicRegistry(testFile: string, interleaved = false): Promise<string> {
  const changes: [string, string][] = [
    [
      "<Link href={projectHref(projectId, filter, id)}>{title || '無題'}</Link>",
      "<span>{title || '無題'}</span>",
    ],
  ];
  if (interleaved) {
    const title = 'const [title] = useReactiveState(todo.title);';
    const completed = 'const [completed] = useReactiveState(todo.completed);';
    changes.push([`${title}\n  ${completed}`, `${completed}\n  ${title}`]);
  }
  const component = interleaved
    ? await compileProjectComponent(testFile, 'todo-row', changes)
    : await sharedVariant(testFile, changes);
  return path.join(component, '../../elements.ts');
}

async function fixture(
  testFile: string,
  view = vi.fn<LiveRootProps['view']>(),
  file = createRequire(testFile).resolve(
    '../../../fixtures/next-project-todo/.reactive/elements.ts',
  ),
) {
  const { elements } = (await import(file)) as { elements: Elements };
  const update = vi.fn<LiveRootProps['update']>();
  function list(ids: readonly string[], registry = elements) {
    return (
      <ul>
        {renderTree(
          ids.map((id) => row(id)),
          registry,
        )}
      </ul>
    );
  }
  function root(frame: Frame, ids = ['t1', 't2'], registry = elements) {
    return (
      <LiveRoot events="/events" frame={frame} session="alice" update={update} view={view}>
        {list(ids, registry)}
      </LiveRoot>
    );
  }
  return { elements, list, root, update, view };
}

describe('generated read-only rows', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['generated', 'props and states'],
    ['shadow', 'the complete part'],
  ])(
    'serializes each keyed %s row with %s and projects inputs for detail, filters and publication settings',
    (variant) => {
      const probe = fileURLToPath(import.meta.resolve('./support/readonly-flight.mjs'));

      expect(() => {
        return execFileSync(process.execPath, ['--conditions=react-server', probe, variant], {
          env: { ...process.env, NODE_ENV: 'production' },
          timeout: 15_000,
        });
      }).not.toThrow();
    },
  );

  it('renders the same row markup when the registry sends the complete part', async ({ task }) => {
    const { elements, root } = await fixture(task.file.filepath);
    const legacy = { ...elements, propsStateClients: {} };
    const frame = frameAt(1, fields);
    const original = renderToString(root(frame, ['t1'], legacy));
    const projected = renderToString(root(frame, ['t1']));

    expect(projected).toBe(original);
    expect(original).toContain(
      '<li data-todo-id="t1"><a href="/projects/P%20%26%2F?filter=all&amp;todo=t1">無題</a> — <!-- -->未完了<!-- --> / 見積もり <!-- -->2</li>',
    );
  });

  it('keeps nested useId paths when hydrating the value-only summary beside a custom prefix', async ({
    task,
  }) => {
    const prefix =
      '<Panel title="Row">{[<Panel key="a" title="First">{title}</Panel>, <Panel key="b" title="Second">{title}</Panel>]}</Panel>';
    const summary = "{' — '}{completed ? '完了' : '未完了'} / 見積もり {estimate}";
    const changes: [string, string][] = [
      ["import Link from 'next/link';", "import Panel from '@/controls/disclosure';"],
      ["<Link href={projectHref(projectId, filter, id)}>{title || '無題'}</Link>", prefix],
    ];
    async function registry(replacements: [string, string][]) {
      const file = await compileProjectComponent(task.file.filepath, 'todo-row', replacements);
      return fixture(task.file.filepath, undefined, path.join(file, '../../elements.ts'));
    }
    // The explicit fragment occupies the old private component's single sibling position.
    const reference = await registry([...changes, [summary, `<>${summary}</>`]]);
    const generated = await registry(changes);
    const frame = frameAt(1, fields);
    const html = renderToString(reference.root(frame, ['t1']));
    const initial = generated.root(frame, ['t1']);

    expect(renderToString(initial)).toBe(html);

    const container = document.createElement('div');
    container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
    document.body.append(container);
    const ui = within(container);
    const first = ui.getByRole('button', { name: 'First' });
    const second = ui.getByRole('button', { name: 'Second' });
    const onRecoverableError = vi.fn();
    render(initial, { container, hydrate: true, onRecoverableError });

    expect(ui.getByRole('button', { name: 'First' })).toBe(first);
    expect(ui.getByRole('button', { name: 'Second' })).toBe(second);
    expect(first.getAttribute('aria-controls')).not.toBe(second.getAttribute('aria-controls'));
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('hydrates adjacent text and preserves both links through a prediction and a keyed reorder', async ({
    task,
  }) => {
    const { root, update, view } = await fixture(task.file.filepath);
    const initial = root(frameAt(1, fields));
    const html = renderToString(initial);
    const container = document.createElement('div');
    container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
    document.body.append(container);
    const ui = within(container);
    const first = ui.getByRole('link', { name: '無題' });
    const second = ui.getByRole('link', { name: 'Next' });
    const onRecoverableError = vi.fn();
    const { rerender } = render(initial, { container, hydrate: true, onRecoverableError });
    const navigationFile = createRequire(task.file.filepath).resolve(
      '../../../fixtures/next-project-todo/src/navigation.ts',
    );
    const navigation = (await import(navigationFile)) as {
      projectHref: (...args: string[]) => string;
    };
    const href = vi.spyOn(navigation, 'projectHref');
    const pending = deferred<Awaited<ReturnType<Send>>>();
    const send = vi.fn<Send>(() => pending.promise);
    act(() => {
      page().store.set({
        binding: 'editor-binding',
        field: 't1:estimate',
        send,
        session: 'alice',
        updaterId: 'setEstimate',
        value: 8,
      });
    });
    const operation = send.mock.calls[0]?.[0];
    assert.isDefined(operation);

    expect([first.parentElement?.textContent, second.parentElement?.textContent]).toStrictEqual([
      '無題 — 未完了 / 見積もり 8',
      'Next — 完了 / 見積もり 1',
    ]);
    expect(href).toHaveBeenCalledWith('P &/', 'all', 't1');

    const confirmed = { ...fields, 't1:estimate': 9, 't1:title': 'Saved' };
    rerender(root(frameAt(2, confirmed, { operations: [operation.operationId] }), ['t2', 't1']));
    await act(async () => {
      pending.resolve(receipt(operation.operationId, 2));
      await pending.promise;
    });

    expect(ui.getByRole('link', { name: 'Saved' })).toBe(first);
    expect(ui.getByRole('link', { name: 'Next' })).toBe(second);
    expect(second.parentElement?.nextElementSibling).toBe(first.parentElement);
    expect([first.getAttribute('href'), first.parentElement?.textContent]).toStrictEqual([
      '/projects/P%20%26%2F?filter=all&todo=t1',
      'Saved — 未完了 / 見積もり 9',
    ]);
    expect([update.mock.calls, view.mock.calls, onRecoverableError.mock.calls]).toStrictEqual([
      [],
      [],
      [],
    ]);
  });

  it.for(['contiguous', 'interleaved'] as const)(
    'runs only the %s summary subscriptions on an estimate prediction and rollback',
    async (order, { task }) => {
      const interleaved = order === 'interleaved';
      const file = await intrinsicRegistry(task.file.filepath, interleaved);
      const { root } = await fixture(task.file.filepath, undefined, file);
      const hooks = vi.spyOn(await import('@arkorlab/reactive-state/react'), 'useReactiveState');
      const rowOrder = interleaved
        ? ['completed', 'title', 'estimate']
        : ['title', 'completed', 'estimate'];
      const summarySubscriptions = interleaved ? ['t1:estimate'] : ['t1:completed', 't1:estimate'];
      function subscriptions(): unknown[] {
        return hooks.mock.calls.map(([input]) =>
          typeof input === 'object' && input !== null && 'field' in input ? input.field : undefined,
        );
      }
      const initial = root(frameAt(1, fields));
      const html = renderToString(initial);

      expect(subscriptions()).toStrictEqual(
        ['t1', 't2'].flatMap((id) => rowOrder.map((field) => `${id}:${field}`)),
      );

      const container = document.createElement('div');
      container.append(...new DOMParser().parseFromString(html, 'text/html').body.childNodes);
      document.body.append(container);
      const ui = within(container);
      const first = ui.getByText('無題');
      const second = ui.getByText('Next');
      const onRecoverableError = vi.fn();
      const { rerender } = render(initial, { container, hydrate: true, onRecoverableError });

      function predict(field: string, value: string | number) {
        const answer = deferred<Awaited<ReturnType<Send>>>();
        const send = vi.fn<Send>(() => answer.promise);
        act(() => {
          page().store.set({
            binding: 'editor-binding',
            field,
            send,
            session: 'alice',
            updaterId: 'setField',
            value,
          });
        });
        const operation = send.mock.calls[0]?.[0];
        assert.isDefined(operation);
        return { answer, operation };
      }

      hooks.mockClear();
      const estimate = predict('t1:estimate', 8);

      expect({
        subscriptions: subscriptions(),
        text: first.parentElement?.textContent,
      }).toStrictEqual({
        subscriptions: summarySubscriptions,
        text: '無題 — 未完了 / 見積もり 8',
      });

      hooks.mockClear();
      await act(async () => {
        estimate.answer.resolve(refusal(422, 'invalid', 'Estimate rejected'));
        await estimate.answer.promise;
      });

      expect({
        subscriptions: subscriptions(),
        text: first.parentElement?.textContent,
      }).toStrictEqual({
        subscriptions: summarySubscriptions,
        text: '無題 — 未完了 / 見積もり 2',
      });

      hooks.mockClear();
      const title = predict('t1:title', 'Draft');

      expect(ui.getByText('Draft')).toBe(first);
      expect(subscriptions()).toContain('t1:title');

      const confirmed = { ...fields, 't1:title': 'Saved', 't1:completed': true, 't1:estimate': 9 };
      rerender(
        root(frameAt(2, confirmed, { operations: [title.operation.operationId] }), ['t2', 't1']),
      );
      await act(async () => {
        title.answer.resolve(receipt(title.operation.operationId, 2));
        await title.answer.promise;
      });

      expect({
        keptFirst: ui.getByText('Saved') === first,
        keptSecond: ui.getByText('Next') === second,
        reordered: second.parentElement?.nextElementSibling === first.parentElement,
        text: first.parentElement?.textContent,
        recoveries: onRecoverableError.mock.calls,
      }).toStrictEqual({
        keptFirst: true,
        keptSecond: true,
        reordered: true,
        text: 'Saved — 完了 / 見積もり 9',
        recoveries: [],
      });
    },
  );

  it.for(['navigation', 'intrinsic'] as const)(
    'remounts only %s rows present in a fresh grant after denial',
    async (kind, { task }) => {
      const restored = deferred<Awaited<ReturnType<LiveRootProps['view']>>>();
      const view = vi.fn<LiveRootProps['view']>(() => restored.promise);
      const file = kind === 'intrinsic' ? await intrinsicRegistry(task.file.filepath) : undefined;
      const { list, root } = await fixture(task.file.filepath, view, file);
      const { container, rerender } = render(root(frameAt(1, fields)));
      const ui = within(container);
      const prefix = (name: string) =>
        kind === 'navigation' ? ui.getByRole('link', { name }) : ui.getByText(name);
      const first = prefix('無題');
      const source = opened.find((stream) => !stream.closed);
      assert.isDefined(source);
      await act(async () => {
        source.emit('denied', { frame: { revision: 4 } });
        await Promise.resolve();
      });

      expect(container.childElementCount).toBe(0);

      rerender(root(frameAt(3, fields)));

      expect(container.childElementCount).toBe(0);

      await act(async () => {
        restored.resolve({
          ok: true,
          value: {
            children: list(['t1']),
            frame: frameAt(5, { ...fields, 't1:title': 'Restored', 't1:estimate': 11 }),
            status: 'rendered',
          },
        });
        await restored.promise;
      });

      const restoredTitle = prefix('Restored');

      expect(restoredTitle).not.toBe(first);
      expect(restoredTitle.parentElement?.textContent).toBe('Restored — 未完了 / 見積もり 11');
      expect(ui.getAllByRole('listitem')).toHaveLength(1);
      expect(view).toHaveBeenCalledTimes(1);
    },
  );
});
