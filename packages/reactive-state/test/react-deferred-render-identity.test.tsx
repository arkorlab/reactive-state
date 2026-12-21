// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { type ReactNode, use } from 'react';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { ClientPart, FieldReceipt, Frame, Result, View } from '../src/program.ts';
import { LiveRoot, stateOf, useReactiveState, useSites } from '../src/react/index.tsx';
import { LiveContext } from '../src/react/state.ts';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { deferred, FakeEventSource, forgetSources, frameAt } from './support/page.ts';

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));
vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

type Viewing = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;
const REVISION = { shown: 4, newer: 5 } as const;
const WANTED: View = { panel: { detail: { selected: 'wanted' } } };
const PART: ClientPart<ReactNode> = {
  instance: 'panel',
  props: {},
  sites: { detail: { content: <span>Wanted detail</span>, inputs: { selected: 'wanted' } } },
  slots: {},
  states: { title: { field: 'todos:t1:title' } },
};

/** A displayed tree that actually commits a non-default site selection. */
function Panel({ name }: { readonly name: string }): ReactNode {
  const live = use(LiveContext);
  const [title] = useReactiveState(stateOf<string>(PART, 'title'));
  const sites = useSites(PART);
  return (
    <section>
      <h1>{name}</h1>
      <output data-testid="title">{title}</output>
      <output data-testid="subscription">{live?.frame.subscription}</output>
      <output data-testid="deferred">{String(live?.frame.deferred === true)}</output>
      {sites.of('detail', { selected: 'wanted' })}
    </section>
  );
}

function never<T>(): Promise<T> {
  return new Promise(() => {
    // Never settled.
  });
}

function outer(name: string, revision: number = REVISION.shown, view: View = WANTED): Frame {
  return {
    ...frameAt(revision, { 'todos:t1:title': name }, { subscription: name, view }),
    deferred: true,
  };
}

function whole(frame: Frame, name: string): Frame {
  const completed = { ...frame, fields: { 'todos:t1:title': name }, subscription: name };
  delete completed.deferred;
  return completed;
}

function root(
  frame: Frame,
  completed: Promise<Frame | null>,
  view: Mock<Viewing>,
  name: string,
): ReactNode {
  return (
    <LiveRoot
      completed={completed}
      events="/api/reactive-state/events"
      frame={frame}
      session="session:alice"
      update={vi.fn<(input: unknown) => Promise<Result<FieldReceipt>>>(never)}
      view={view}
    >
      <Panel name={name} />
    </LiveRoot>
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

function shows(name: string, subscription: string, incomplete: boolean): void {
  expect(screen.getByRole('heading').textContent).toBe(name);
  expect(screen.getByTestId('subscription').textContent).toBe(subscription);
  expect(screen.getByTestId('title').textContent).toBe(subscription);
  expect(screen.getByTestId('deferred').textContent).toBe(String(incomplete));
}

describe('the completion of the displayed deferred render', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
    router.refresh.mockClear();
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it.each([REVISION.shown, REVISION.newer])(
    'ignores another render’s completion after rejecting its default view at revision %s',
    async (revision) => {
      const shown = outer('shown');
      const other = outer('other', revision, {});
      const answer = deferred<Frame | null>();
      const view = vi.fn<Viewing>(never);
      const rendered = render(root(shown, never(), view, 'Displayed tree'));
      await settle();
      rendered.rerender(root(other, answer.promise, view, 'Rejected tree'));
      await settle();
      shows('Displayed tree', 'shown', true);

      await act(async () => {
        answer.resolve(whole(other, 'other complete'));
        await Promise.resolve();
      });

      shows('Displayed tree', 'shown', true);

      expect(screen.getByText('Wanted detail')).toBeDefined();
    },
  );

  it('retains the displayed render’s completion after rejecting another payload', async () => {
    const shown = outer('shown');
    const answer = deferred<Frame | null>();
    const view = vi.fn<Viewing>(never);
    const rendered = render(root(shown, answer.promise, view, 'Displayed tree'));
    await settle();
    rendered.rerender(root(outer('other', REVISION.shown, {}), never(), view, 'Rejected tree'));
    await settle();

    await act(async () => {
      answer.resolve(whole(shown, 'shown complete'));
      await Promise.resolve();
    });

    shows('Displayed tree', 'shown complete', false);

    expect(view).not.toHaveBeenCalled();
  });

  it.each(['null', 'rejection'] as const)(
    'resyncs the displayed render after its %s answer despite rejecting another payload',
    async (outcome) => {
      const shown = outer('shown');
      const answer = deferred<Frame | null>();
      const view = vi.fn<Viewing>(never);
      const rendered = render(root(shown, answer.promise, view, 'Displayed tree'));
      await settle();
      rendered.rerender(root(outer('other', REVISION.shown, {}), never(), view, 'Rejected tree'));
      await settle();

      expect(view).not.toHaveBeenCalled();

      await act(async () => {
        if (outcome === 'null') {
          answer.resolve(null);
        } else {
          answer.reject(new Error('The displayed render failed.'));
        }
        await Promise.resolve();
      });

      shows('Displayed tree', 'shown', true);

      expect(view).toHaveBeenCalledExactlyOnceWith({ subscription: shown.subscription, view: {} });
    },
  );

  it.each(['null', 'rejection'] as const)(
    'ignores a rejected payload’s %s answer without resyncing the displayed render',
    async (outcome) => {
      const shown = outer('shown');
      const answer = deferred<Frame | null>();
      const view = vi.fn<Viewing>(never);
      const rendered = render(root(shown, never(), view, 'Displayed tree'));
      await settle();
      rendered.rerender(
        root(outer('other', REVISION.shown, {}), answer.promise, view, 'Rejected tree'),
      );
      await settle();

      await act(async () => {
        if (outcome === 'null') {
          answer.resolve(null);
        } else {
          answer.reject(new Error('The rejected render failed.'));
        }
        await Promise.resolve();
      });

      shows('Displayed tree', 'shown', true);

      expect(view).not.toHaveBeenCalled();
    },
  );

  it('completes an accepted replacement and ignores the old render’s later answer', async () => {
    const first = outer('first');
    const next = outer('next');
    const oldAnswer = deferred<Frame | null>();
    const nextAnswer = deferred<Frame | null>();
    const view = vi.fn<Viewing>(never);
    const rendered = render(root(first, oldAnswer.promise, view, 'First tree'));
    await settle();
    rendered.rerender(root(next, nextAnswer.promise, view, 'Next tree'));
    await settle();
    shows('Next tree', 'next', true);

    await act(async () => {
      oldAnswer.resolve(whole(first, 'first complete'));
      await Promise.resolve();
    });
    shows('Next tree', 'next', true);
    await act(async () => {
      nextAnswer.resolve(whole(next, 'next complete'));
      await Promise.resolve();
    });

    shows('Next tree', 'next complete', false);

    expect(view).not.toHaveBeenCalled();
  });

  it('keeps an accepted replacement when the old answer settles in the same React turn', async () => {
    const first = outer('first');
    const next = outer('next');
    const oldAnswer = deferred<Frame | null>();
    const view = vi.fn<Viewing>(never);
    const rendered = render(root(first, oldAnswer.promise, view, 'First tree'));
    await settle();

    await act(async () => {
      oldAnswer.resolve(whole(first, 'first complete'));
      rendered.rerender(root(next, never(), view, 'Next tree'));
      await Promise.resolve();
    });

    shows('Next tree', 'next', true);

    expect(view).not.toHaveBeenCalled();
  });
});
