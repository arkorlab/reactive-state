// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { type ReactNode, startTransition, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldReceipt, Frame, RenderStatus, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { deferred, FakeEventSource, forgetSources, frameAt, opened } from './support/page.ts';

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));
vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;
const REVISIONS = { revoked: 4, newer: 5 } as const;
const A = 'root:a';
const B = 'root:b';

function never<T>(): Promise<T> {
  return new Promise(() => {
    // The authority reply stays in flight unless a test resolves it.
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

async function revoke(revision?: number): Promise<void> {
  await act(async () => {
    opened.at(-1)?.emit('revoked', { code: 'UNAUTHENTICATED', error: 'Sign in first.', revision });
    await Promise.resolve();
  });
}

function root(
  frame: Frame,
  view: ViewFunction,
  text: string,
  {
    session,
    status = 'rendered',
  }: {
    readonly session?: string | undefined;
    readonly status?: RenderStatus;
  } = {},
): ReactNode {
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
  const update = vi.fn<Update>(never);
  return (
    <Suspense fallback={<p>Loading route</p>}>
      <LiveRoot
        events="/api/reactive-state/events"
        frame={frame}
        session={session}
        status={status}
        update={update}
        view={view}
      >
        <p>{text}</p>
      </LiveRoot>
    </Suspense>
  );
}

function at(rootKey: string, revision: number = REVISIONS.revoked): Frame {
  return frameAt(revision, {}, { rootKey });
}

function following(): number {
  return opened.filter((source) => !source.closed).length;
}

describe('revocation history across preserved root navigation', () => {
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

  it.each([
    ['empty session', '', REVISIONS.revoked],
    ['no session', undefined, REVISIONS.revoked],
    ['no event revision', '', undefined],
  ] as const)('keeps cached A hidden after visiting B: %s', async (_name, session, revision) => {
    const view = vi.fn<ViewFunction>(never);
    const cachedA = at(A);
    const { rerender } = render(root(cachedA, view, 'Cached A', { session }));
    await settle();
    await revoke(revision);
    rerender(root(at(B), view, 'Root B', { session }));
    await settle();

    expect(screen.getByText('Root B')).toBeDefined();

    rerender(root(cachedA, view, 'Cached A', { session }));
    await settle();

    expect(screen.queryByText('Cached A')).toBeNull();
    expect(following()).toBe(0);
    expect(view).not.toHaveBeenCalled();
  });

  it('keeps A revoked when B also receives its own revocation', async () => {
    const view = vi.fn<ViewFunction>(never);
    const cachedA = at(A);
    const { rerender } = render(root(cachedA, view, 'Cached A'));
    await settle();
    await revoke(REVISIONS.revoked);
    rerender(root(at(B), view, 'Root B'));
    await settle();
    await revoke(REVISIONS.revoked);
    rerender(root(cachedA, view, 'Cached A'));
    await settle();

    expect(screen.queryByText('Cached A')).toBeNull();
    expect(following()).toBe(0);
    expect(view).not.toHaveBeenCalled();
  });

  it('retains a named session ending even at a newer revision after B', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(at(A), view, 'Old A', { session: 'alice' }));
    await settle();
    await revoke(REVISIONS.revoked);
    rerender(root(at(B, REVISIONS.newer), view, 'Root B', { session: 'alice' }));
    await settle();
    rerender(root(at(A, REVISIONS.newer), view, 'Old session A', { session: 'alice' }));
    await settle();

    expect(screen.queryByText('Old session A')).toBeNull();
    expect(following()).toBe(0);
  });

  it('keeps an unrevoked cached A visible after B', async () => {
    const view = vi.fn<ViewFunction>(never);
    const cachedA = at(A);
    const { rerender } = render(root(cachedA, view, 'Cached A'));
    await settle();
    rerender(root(at(B), view, 'Root B'));
    await settle();
    rerender(root(cachedA, view, 'Cached A'));
    await settle();

    expect(screen.getByText('Cached A')).toBeDefined();
    expect(following()).toBe(1);
    expect(view).not.toHaveBeenCalled();
  });

  it('allows a newer sessionless A after visiting B', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(at(A), view, 'Old A'));
    await settle();
    await revoke(REVISIONS.revoked);
    rerender(root(at(B), view, 'Root B'));
    await settle();
    rerender(root(at(A, REVISIONS.newer), view, 'Newer A'));
    await settle();

    expect(screen.getByText('Newer A')).toBeDefined();
    expect(following()).toBe(1);
  });

  it('allows A rendered for another session after B', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(at(A), view, 'Old A', { session: 'alice' }));
    await settle();
    await revoke(REVISIONS.revoked);
    rerender(root(at(B), view, 'Root B', { session: 'bob' }));
    await settle();
    rerender(root(at(A), view, 'Bobs A', { session: 'bob' }));
    await settle();

    expect(screen.getByText('Bobs A')).toBeDefined();
    expect(following()).toBe(1);
  });

  it('shows the route refusal for A after B', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(at(A), view, 'Old A'));
    await settle();
    await revoke(REVISIONS.revoked);
    rerender(root(at(B), view, 'Root B'));
    await settle();
    rerender(root(at(A), view, 'Sign in required', { session: '', status: 'unauthenticated' }));
    await settle();

    expect(screen.getByText('Sign in required')).toBeDefined();
    expect(following()).toBe(0);
  });

  it('accepts a fresh newer catch-up of cached A after B', async () => {
    const answer = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi.fn<ViewFunction>(async () => answer.promise);
    const cachedA = at(A);
    const { rerender } = render(root(cachedA, view, 'Old A'));
    await settle();
    await revoke(REVISIONS.revoked);
    rerender(root(at(B, REVISIONS.newer), view, 'Root B'));
    await settle();
    await act(async () => {
      startTransition(() => {
        rerender(root(cachedA, view, 'Cached A'));
      });
      await Promise.resolve();
    });
    await act(async () => {
      answer.resolve({
        ok: true,
        value: { children: <p>Fresh A</p>, frame: at(A, REVISIONS.newer), status: 'rendered' },
      });
      await Promise.resolve();
    });
    await settle();

    expect(view).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Fresh A')).toBeDefined();
    expect(screen.queryByText('Cached A')).toBeNull();
    expect(following()).toBe(1);
  });
});
