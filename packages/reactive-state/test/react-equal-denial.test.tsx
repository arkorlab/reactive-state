// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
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
    // Never settled.
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

async function event(name: string, revision: number): Promise<void> {
  await act(async () => {
    opened[0]?.emit(name, { frame: { revision } });
    await Promise.resolve();
  });
}

function root(frame: Frame, view: ViewFunction, completed?: Promise<Frame | null>): ReactNode {
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
  const update = vi.fn<Update>(never);
  return (
    <LiveRoot
      completed={completed}
      events="/api/reactive-state/events"
      frame={frame}
      session="alice"
      update={update}
      view={view}
    >
      <p>Protected content</p>
    </LiveRoot>
  );
}

describe('a private root denied without a database revision change', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it('hides the old frame and asks for an authorization result at the same revision', async () => {
    const answer = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi.fn<ViewFunction>(async () => answer.promise);
    render(root(frameAt(4, {}), view));
    await settle();
    await event('denied', 4);

    expect(screen.queryByText('Protected content')).toBeNull();
    expect(view).toHaveBeenCalledTimes(1);

    await act(async () => {
      answer.resolve({
        ok: true,
        value: { children: <p>Access denied</p>, frame: frameAt(4, {}), status: 'forbidden' },
      });
      await Promise.resolve();
    });

    expect(screen.getByText('Access denied')).toBeDefined();
    expect(screen.queryByText('Protected content')).toBeNull();
  });

  it('keeps a request started before denial hidden until a subsequent request answers', async () => {
    const early = deferred<Result<ViewAnswer<ReactNode>>>();
    const fresh = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi
      .fn<ViewFunction>()
      .mockImplementationOnce(async () => early.promise)
      .mockImplementation(async () => fresh.promise);
    render(root(frameAt(4, {}), view));
    await settle();
    await event('frame', 5);

    expect(view).toHaveBeenCalledTimes(1);

    await event('denied', 5);
    await act(async () => {
      early.resolve({
        ok: true,
        value: {
          children: <p>Late protected content</p>,
          frame: frameAt(5, {}),
          status: 'rendered',
        },
      });
      await Promise.resolve();
    });
    await settle();

    expect(screen.queryByText('Protected content')).toBeNull();
    expect(screen.queryByText('Late protected content')).toBeNull();
    expect(view).toHaveBeenCalledTimes(2);

    await act(async () => {
      fresh.resolve({
        ok: true,
        value: { children: <p>Access denied</p>, frame: frameAt(5, {}), status: 'forbidden' },
      });
      await Promise.resolve();
    });

    expect(screen.getByText('Access denied')).toBeDefined();
  });

  it('keeps an old deferred completion hidden and asks only after the frame completes', async () => {
    const completed = deferred<Frame | null>();
    const view = vi.fn<ViewFunction>(never);
    render(root({ ...frameAt(4, {}), deferred: true }, view, completed.promise));
    await settle();
    await event('denied', 4);

    expect(screen.queryByText('Protected content')).toBeNull();
    expect(view).not.toHaveBeenCalled();

    await act(async () => {
      completed.resolve(frameAt(4, {}));
      await Promise.resolve();
    });
    await settle();

    expect(screen.queryByText('Protected content')).toBeNull();
    expect(view).toHaveBeenCalledTimes(1);
  });

  it('hides a freshly accepted equal-revision frame when access is denied again', async () => {
    const first = deferred<Result<ViewAnswer<ReactNode>>>();
    const second = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi
      .fn<ViewFunction>()
      .mockImplementationOnce(async () => first.promise)
      .mockImplementation(async () => second.promise);
    render(root(frameAt(4, {}), view));
    await settle();
    await event('denied', 4);
    await act(async () => {
      first.resolve({
        ok: true,
        value: { children: <p>Access restored</p>, frame: frameAt(4, {}), status: 'rendered' },
      });
      await Promise.resolve();
    });

    expect(screen.getByText('Access restored')).toBeDefined();

    await event('denied', 4);

    expect(screen.queryByText('Access restored')).toBeNull();
    expect(view).toHaveBeenCalledTimes(2);
  });

  it('does not authorize an old route tree when a view reuses its frame object', async () => {
    const frame = frameAt(4, {});
    const answer = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi.fn<ViewFunction>(async () => answer.promise);
    const { rerender } = render(root(frame, view));
    await settle();
    await event('denied', 4);
    await act(async () => {
      answer.resolve({
        ok: true,
        value: { children: <p>Access denied</p>, frame, status: 'forbidden' },
      });
      await Promise.resolve();
    });

    expect(screen.getByText('Access denied')).toBeDefined();

    rerender(root(frame, view));
    await settle();

    expect(screen.queryByText('Protected content')).toBeNull();
  });

  it('rechecks a same-revision frame event after a denial and restores access', async () => {
    const denied = deferred<Result<ViewAnswer<ReactNode>>>();
    const restored = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi
      .fn<ViewFunction>()
      .mockImplementationOnce(async () => denied.promise)
      .mockImplementation(async () => restored.promise);
    render(root(frameAt(4, {}), view));
    await settle();
    await event('denied', 4);
    await act(async () => {
      denied.resolve({
        ok: true,
        value: { children: <p>Access denied</p>, frame: frameAt(4, {}), status: 'forbidden' },
      });
      await Promise.resolve();
    });
    await event('frame', 4);

    expect(view).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Protected content')).toBeNull();

    await act(async () => {
      restored.resolve({
        ok: true,
        value: { children: <p>Access restored</p>, frame: frameAt(4, {}), status: 'rendered' },
      });
      await Promise.resolve();
    });

    expect(screen.getByText('Access restored')).toBeDefined();
  });

  it('does not force ordinary equal frames after a fresh rendered grant', async () => {
    const answer = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi.fn<ViewFunction>(async () => answer.promise);
    render(root(frameAt(4, {}), view));
    await settle();
    await event('denied', 4);
    await act(async () => {
      answer.resolve({
        ok: true,
        value: { children: <p>Access restored</p>, frame: frameAt(4, {}), status: 'rendered' },
      });
      await Promise.resolve();
    });
    await event('frame', 4);

    expect(screen.getByText('Access restored')).toBeDefined();
    expect(view).toHaveBeenCalledTimes(1);
  });

  it('keeps a newer frame visible when an older denial arrives', async () => {
    const view = vi.fn<ViewFunction>(never);
    render(root(frameAt(5, {}), view));
    await settle();
    await event('denied', 4);

    expect(screen.getByText('Protected content')).toBeDefined();
    expect(view).not.toHaveBeenCalled();
  });

  it('does not re-fetch an ordinary frame event at the displayed revision', async () => {
    const view = vi.fn<ViewFunction>(never);
    render(root(frameAt(4, {}), view));
    await settle();
    await event('frame', 4);

    expect(screen.getByText('Protected content')).toBeDefined();
    expect(view).not.toHaveBeenCalled();
  });
});
