// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { type ReactNode, startTransition, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldReceipt, Frame, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { deferred, FakeEventSource, forgetSources, frameAt, opened } from './support/page.ts';

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));
vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;

function never<T>(): Promise<T> {
  return new Promise(() => {
    // Kept in flight until the test supplies an answer.
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

async function event(name: string): Promise<void> {
  await act(async () => {
    opened.at(-1)?.emit(name, { frame: { revision: 4 } });
    await Promise.resolve();
  });
}

function root(frame: Frame, view: ViewFunction, children: ReactNode): ReactNode {
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
  const update = vi.fn<Update>(never);
  return (
    <Suspense fallback={<p>Loading</p>}>
      <LiveRoot
        events="/api/reactive-state/events"
        frame={frame}
        session="alice"
        update={update}
        view={view}
      >
        {children}
      </LiveRoot>
    </Suspense>
  );
}

async function answer(
  pending: ReturnType<typeof deferred<Result<ViewAnswer<ReactNode>>>>,
  frame: Frame,
  children: ReactNode,
): Promise<void> {
  await act(async () => {
    pending.resolve({ ok: true, value: { children, frame, status: 'rendered' } });
    await Promise.resolve();
  });
}

describe('catch-up after a denial', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it('shows the post-denial catch-up of a cached root at the denial revision', async () => {
    const a = frameAt(3, {}, { rootKey: 'root:a' });
    const fresh = deferred<Result<ViewAnswer<ReactNode>>>();
    const aView = vi
      .fn<ViewFunction>()
      .mockImplementationOnce(never)
      .mockImplementation(async () => fresh.promise);
    const bView = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(a, aView, <p>Cached A</p>));
    await settle();
    await event('denied');
    rerender(root(frameAt(4, {}, { rootKey: 'root:b' }), bView, <p>Cached B</p>));
    await settle();
    await act(async () => {
      startTransition(() => {
        rerender(root(a, aView, <p>Cached A</p>));
      });
      await Promise.resolve();
    });
    await settle();
    await answer(fresh, frameAt(4, {}, { rootKey: 'root:a' }), <p>Reauthorized A</p>);

    expect(screen.getByText('Reauthorized A')).toBeDefined();
    expect(screen.queryByText('Cached A')).toBeNull();
  });

  it('does not show a pre-denial response while a post-denial catch-up is pending', async () => {
    const a = frameAt(3, {}, { rootKey: 'root:a' });
    const old = deferred<Result<ViewAnswer<ReactNode>>>();
    const fresh = deferred<Result<ViewAnswer<ReactNode>>>();
    const aView = vi
      .fn<ViewFunction>()
      .mockImplementationOnce(async () => old.promise)
      .mockImplementation(async () => fresh.promise);
    const bView = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(a, aView, <p>Cached A</p>));
    await settle();
    await event('frame');

    expect(aView).toHaveBeenCalledTimes(1);

    await event('denied');
    rerender(root(frameAt(4, {}, { rootKey: 'root:b' }), bView, <p>Cached B</p>));
    await settle();
    await act(async () => {
      startTransition(() => {
        rerender(root(a, aView, <p>Cached A</p>));
      });
      await Promise.resolve();
    });
    await settle();

    expect(aView).toHaveBeenCalledTimes(2);

    await answer(old, frameAt(4, {}, { rootKey: 'root:a' }), <p>Stale A</p>);

    expect(screen.queryByText('Stale A')).toBeNull();

    await answer(fresh, frameAt(4, {}, { rootKey: 'root:a' }), <p>Fresh A</p>);

    expect(screen.getByText('Fresh A')).toBeDefined();
  });

  it('does not authorize a reply requested before a later denial at the same revision', async () => {
    const frame = frameAt(3, {}, { rootKey: 'root:a' });
    const old = deferred<Result<ViewAnswer<ReactNode>>>();
    const fresh = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi
      .fn<ViewFunction>()
      .mockImplementationOnce(async () => old.promise)
      .mockImplementation(async () => fresh.promise);
    render(root(frame, view, <p>Cached A</p>));
    await settle();
    await event('denied');
    await event('denied');
    await answer(old, frameAt(4, {}, { rootKey: 'root:a' }), <p>Old A</p>);

    expect(screen.queryByText('Old A')).toBeNull();

    await answer(fresh, frameAt(4, {}, { rootKey: 'root:a' }), <p>Fresh A</p>);

    expect(screen.getByText('Fresh A')).toBeDefined();
  });
});
