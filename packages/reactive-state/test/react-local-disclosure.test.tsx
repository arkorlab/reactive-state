// @vitest-environment jsdom
import { createRequire } from 'node:module';

import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { type ReactElement, useState } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import { type Elements, renderTree } from '../src/next/render.ts';
import type { Frame } from '../src/program.ts';
import { LiveRoot, type LiveRootProps } from '../src/react/index.tsx';
import { LiveContext } from '../src/react/state.ts';
import { resetPage } from '../src/runtime/page.ts';
import { PageStore, type Send } from '../src/runtime/store.ts';
import { deferred, FakeEventSource, forgetSources, frameAt, receipt } from './support/page.ts';

vi.mock(import('next/navigation'), () => ({ useRouter: () => ({ refresh: vi.fn() }) as never }));

const field = 'counters:main:count';
const part = { props: {}, slots: {}, states: { count: { field, binding: 'main', set: 'reset' } } };
const title = 'Toggle local state';
const explanation = 'This open state belongs to this page alone.';

/** The output and disclosure in one original owner, inside the same resetting form as the fixture. */
function Unsplit({ count }: { readonly count: number }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <output aria-label="Reference count">{count}</output>
      <button
        type="button"
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        Reference details
      </button>
      {open && <p>Reference open</p>}
    </>
  );
}

async function fixtureElements(file: string): Promise<Elements> {
  const require = createRequire(file);
  const registry = require.resolve('../../../fixtures/next-reactive-state/.reactive/elements.ts');
  const { elements } = (await import(registry)) as { elements: Elements };
  return elements;
}

/** Each tab has its own store and React root. The authority can omit the whole counter on a later frame. */
function mountCounter(elements: Elements, session: string, send: Send) {
  const store = new PageStore();
  onTestFinished(() => {
    store.dispose();
  });
  const descriptor = vi.fn(() => part.states.count);
  const states = {
    get count() {
      return descriptor();
    },
  };
  const counter = {
    component: 'counter',
    key: 'main',
    kind: 'client',
    part: { ...part, states },
  } as const;
  const page = (frame: Frame, authorized: boolean) => {
    return (
      <LiveContext value={{ store, frame, session, send, sites: null }}>
        {renderTree(authorized ? counter : null, elements)}
      </LiveContext>
    );
  };
  const first = frameAt(1, { [field]: 5 });
  store.attach('counter', first, session);
  const mounted = render(page(first, true));
  return {
    ui: within(mounted.container),
    store,
    descriptor,
    receive(frame: Frame, authorized = true) {
      act(() => {
        store.attach('counter', frame, session);
        mounted.rerender(page(frame, authorized));
      });
    },
  };
}

describe('the counter fixture’s local disclosure', () => {
  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it('hydrates the authorized counter and retains the open panel across a remote field update', async ({
    task,
  }) => {
    const elements = await fixtureElements(task.file.filepath);
    vi.stubGlobal('EventSource', FakeEventSource);
    const pending = deferred<Awaited<ReturnType<LiveRootProps['update']>>>();
    const update = vi.fn<LiveRootProps['update']>(() => pending.promise);
    const view = vi.fn<LiveRootProps['view']>();
    const page = (revision: number, count: number) => {
      return (
        <LiveRoot
          events="/events"
          frame={frameAt(revision, { [field]: count })}
          session="alice"
          update={update}
          view={view}
        >
          <form
            aria-label="Counters"
            onSubmit={(event) => {
              event.preventDefault();
            }}
          >
            {renderTree({ component: 'counter', key: 'main', kind: 'client', part }, elements)}
            <Unsplit count={count} />
          </form>
        </LiveRoot>
      );
    };
    const first = page(1, 5);
    const container = document.createElement('div');
    const sent = new DOMParser().parseFromString(renderToString(first), 'text/html');
    container.append(...sent.body.childNodes);
    const ui = within(container);
    const toggle = ui.getByRole('button', { name: title });
    const output = ui.getByTestId<HTMLOutputElement>('react-count');

    expect([output.value, ui.queryByText(explanation)]).toStrictEqual(['5', null]);

    document.body.append(container);
    const onRecoverableError = vi.fn();
    const { rerender } = render(first, { container, hydrate: true, onRecoverableError });
    fireEvent.click(toggle);
    const panel = ui.getByText(explanation);

    rerender(page(2, 8));

    expect([toggle, output, panel].every((node) => container.contains(node))).toBe(true);
    expect(output.value).toBe('8');

    const form = ui.getByRole<HTMLFormElement>('form', { name: 'Counters' });
    const reference = ui.getByRole<HTMLOutputElement>('status', { name: 'Reference count' });
    for (const element of [output, reference]) element.value = 'temporary';
    form.reset();
    fireEvent.click(toggle);
    fireEvent.click(ui.getByRole('button', { name: 'Reference details' }));

    expect(ui.queryByText(explanation)).toBeNull();
    expect([reference.value, output.value]).toStrictEqual(['8', '8']);
    expect([update.mock.calls, view.mock.calls, onRecoverableError.mock.calls]).toStrictEqual([
      [],
      [],
      [],
    ]);

    fireEvent.click(ui.getByRole('button', { name: 'Reset' }));

    expect(update).toHaveBeenCalledExactlyOnceWith({
      binding: 'main',
      operationId: expect.any(String) as unknown,
      updaterId: 'reset',
      value: 0,
    });
    expect(output.value).toBe('0');
  });

  it('updates the bound output without rendering its owner on an optimistic decrement', async ({
    task,
  }) => {
    const elements = await fixtureElements(task.file.filepath);
    const pending = deferred<Awaited<ReturnType<Send>>>();
    const send = vi.fn<Send>(() => pending.promise);
    const counter = mountCounter(elements, 'alice', send);
    const output = counter.ui.getByTestId('react-count');
    fireEvent.click(counter.ui.getByRole('button', { name: title }));
    const panel = counter.ui.getByText(explanation);

    expect(counter.descriptor).toHaveBeenCalledWith();

    counter.descriptor.mockClear();

    fireEvent.click(counter.ui.getByTestId('decrement'));

    expect(output.textContent).toBe('4');
    expect(counter.ui.getByText(explanation)).toBe(panel);
    expect(counter.descriptor).not.toHaveBeenCalled();

    const operation = send.mock.calls[0]?.[0];
    assert.isDefined(operation);
    await act(async () => {
      pending.resolve(receipt(operation.operationId, 2));
      await pending.promise;
    });
    counter.receive(frameAt(2, { [field]: 4 }, { operations: [operation.operationId] }));

    expect(counter.ui.getByTestId('react-count')).toBe(output);
  });

  it('keeps the disclosure on its own tab during an in-flight write and drops it with the authorized counter', async ({
    task,
  }) => {
    const elements = await fixtureElements(task.file.filepath);
    const pending = deferred<Awaited<ReturnType<Send>>>();
    const send = vi.fn<Send>(() => pending.promise);
    const bobSend = vi.fn<Send>();
    const alice = mountCounter(elements, 'alice', send);
    const bob = mountCounter(elements, 'bob', bobSend);
    fireEvent.click(alice.ui.getByTestId('increment'));
    fireEvent.click(alice.ui.getByRole('button', { name: title }));
    const panel = alice.ui.getByText(explanation);
    const operation = send.mock.calls[0]?.[0];
    assert.isDefined(operation, 'The counter sent a field update');

    expect([
      alice.ui.getByTestId('react-count').textContent,
      bob.ui.getByTestId('react-count').textContent,
      alice.store.getStatus().pending,
    ]).toStrictEqual(['6', '5', 1]);
    expect([
      send.mock.calls.length,
      bobSend.mock.calls.length,
      bob.ui.queryByText(explanation),
    ]).toStrictEqual([1, 0, null]);

    await act(async () => {
      pending.resolve(receipt(operation.operationId, 2));
      await pending.promise;
    });
    alice.receive(frameAt(2, { [field]: 6 }, { operations: [operation.operationId] }));
    bob.receive(frameAt(2, { [field]: 6 }));

    expect(alice.ui.getByText(explanation)).toBe(panel);
    expect([
      alice.store.getStatus().pending,
      bob.ui.getByTestId('react-count').textContent,
      bob.ui.queryByText(explanation),
    ]).toStrictEqual([0, '6', null]);

    fireEvent.click(bob.ui.getByRole('button', { name: title }));
    const removed = bob.ui.getByText(explanation);
    bob.receive(frameAt(3, {}), false);

    expect([
      removed.isConnected,
      bob.ui.queryByRole('button', { name: title }),
      bob.ui.queryByTestId('react-count'),
    ]).toStrictEqual([false, null, null]);

    bob.receive(frameAt(4, { [field]: 6 }));

    expect(bob.ui.getByRole('button', { name: title }).isConnected).toBe(true);
    expect(bob.ui.queryByText(explanation)).toBeNull();
    expect(alice.ui.getByText(explanation)).toBe(panel);
  });
});
