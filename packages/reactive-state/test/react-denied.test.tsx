// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { type ReactNode, startTransition, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { FieldReceipt, Frame, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { deferred, FakeEventSource, forgetSources, frameAt, opened } from './support/page.ts';

/**
 * A root its event stream says the viewer may see no more (`denied`) — a project unpublished under
 * a visitor's public page, a member removed under a team's — as the browser shows it: hidden at
 * once, before the root is rendered again, and shown again by a frame of that revision or newer.
 * Another root shown in its place is that root's own, which the denial says nothing of.
 */

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));

vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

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

describe('a root its stream says the viewer may see no more', () => {
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
  type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;

  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it('is hidden at once, rendered again, and shown again by a frame of that revision', async () => {
    const answer = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi.fn<ViewFunction>(async () => answer.promise);
    const update = vi.fn<Update>(never);
    render(
      <LiveRoot
        events="/api/reactive-state/events"
        frame={frameAt(4, {})}
        session=""
        update={update}
        view={view}
      >
        <p>Board</p>
      </LiveRoot>,
    );
    await settle();

    expect(screen.getByText('Board')).toBeDefined();

    await act(async () => {
      opened[0]?.emit('denied', { frame: { revision: 5 } });
      await Promise.resolve();
    });

    expect(screen.queryByText('Board')).toBeNull();
    expect(view).toHaveBeenCalledTimes(1);

    const children = <p>Board again</p>;
    await act(async () => {
      answer.resolve({ ok: true, value: { children, frame: frameAt(5, {}), status: 'rendered' } });
      await Promise.resolve();
    });
    await settle();

    expect(screen.getByText('Board again')).toBeDefined();
  });

  it('shows another root the route shows in its place at a revision older than the denial, its catch-up gone unanswered', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const view = vi.fn<ViewFunction>(never);
    const update = vi.fn<Update>(never);
    const boardAt = (frame: Frame, children: ReactNode): ReactNode => {
      return (
        <Suspense fallback={<p role="status">Going back</p>}>
          <LiveRoot
            events="/api/reactive-state/events"
            frame={frame}
            session=""
            update={update}
            view={view}
          >
            {children}
          </LiveRoot>
        </Suspense>
      );
    };
    const { rerender } = render(
      boardAt(frameAt(4, {}, { rootKey: 'root:board:p1' }), <p>Development’s board</p>),
    );
    await settle();
    await act(async () => {
      opened[0]?.emit('denied', { frame: { revision: 10 } });
      await Promise.resolve();
    });

    expect(screen.queryByText('Development’s board')).toBeNull();

    // A route the router kept, gone back to: another root, at the frame it was first rendered at.
    await act(async () => {
      startTransition(() => {
        rerender(boardAt(frameAt(5, {}, { rootKey: 'root:board:p2' }), <p>Design’s board</p>));
      });
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(screen.getByText('Design’s board')).toBeDefined();
  });
});
