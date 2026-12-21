// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldReceipt, Frame, RenderStatus, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { FakeEventSource, forgetSources, frameAt, opened } from './support/page.ts';

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));
vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;
const ROOT = 'root:protected';
const REVISION = { older: 4, shown: 5, newer: 6 } as const;

function never<T>(): Promise<T> {
  return new Promise(() => {
    // Each authority answer remains in flight unless the test supplies a route payload.
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

async function revoke(): Promise<void> {
  await act(async () => {
    opened.at(-1)?.emit('revoked', {
      code: 'FORBIDDEN',
      error: 'The root is private.',
      revision: REVISION.shown,
    });
    await Promise.resolve();
  });
}

function at(revision: number, refused = false): Frame {
  return frameAt(revision, {}, { rootKey: ROOT, ...(refused && { subscription: '' }) });
}

function root(
  frame: Frame,
  view: ViewFunction,
  session: string | undefined,
  content: string | { readonly text: string; readonly status: RenderStatus },
): ReactNode {
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;

  const update = vi.fn<Update>(never);
  const { status = 'rendered', text } = typeof content === 'string' ? { text: content } : content;
  return (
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
  );
}

function following(): number {
  return opened.filter((source) => !source.closed).length;
}

describe('a rejected refusal keeps the displayed root ending', () => {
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
    { name: 'named-forbidden', session: 'alice', status: 'forbidden' },
    { name: 'empty-forbidden', session: '', status: 'forbidden' },
    { name: 'absent-unauthenticated', session: undefined, status: 'unauthenticated' },
    { name: 'named-unauthenticated', session: 'alice', status: 'unauthenticated' },
  ] as const)('$name', async ({ session, status }) => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(at(REVISION.shown), view, session, 'Retained private tree'));
    await settle();

    expect(screen.getByText('Retained private tree')).toBeDefined();
    expect(following()).toBe(1);

    await revoke();

    expect(screen.queryByText('Retained private tree')).toBeNull();
    expect(following()).toBe(0);

    rerender(
      root(at(REVISION.older, true), view, session, { text: 'Rejected older refusal', status }),
    );
    await settle();

    expect({
      retained: screen.queryByText('Retained private tree'),
      rejected: screen.queryByText('Rejected older refusal'),
    }).toStrictEqual({ retained: null, rejected: null });
    expect(following()).toBe(0);
    expect(view).not.toHaveBeenCalled();
    expect(router.refresh).toHaveBeenCalledExactlyOnceWith();
  });

  it.each([
    { name: 'accepted-equal-forbidden', revision: REVISION.shown, status: 'forbidden' },
    { name: 'accepted-newer-unauthenticated', revision: REVISION.newer, status: 'unauthenticated' },
  ] as const)('$name', async ({ revision, status }) => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(at(REVISION.shown), view, 'alice', 'Retained private tree'));
    await settle();
    await revoke();
    rerender(root(at(revision, true), view, 'alice', { text: 'Accepted route refusal', status }));
    await settle();

    expect(screen.getByText('Accepted route refusal')).toBeDefined();
    expect(screen.queryByText('Retained private tree')).toBeNull();
    expect(following()).toBe(0);
  });

  it('unrevoked-older-refusal-keeps-newer-tree', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(at(REVISION.shown), view, 'alice', 'Current allowed tree'));
    await settle();
    rerender(
      root(at(REVISION.older, true), view, 'alice', {
        text: 'Rejected older refusal',
        status: 'forbidden',
      }),
    );
    await settle();

    expect(screen.getByText('Current allowed tree')).toBeDefined();
    expect(screen.queryByText('Rejected older refusal')).toBeNull();
    expect(following()).toBe(1);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('accepted-newer-sessionless-render-resumes', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(at(REVISION.shown), view, '', 'Retained private tree'));
    await settle();
    await revoke();
    rerender(root(at(REVISION.newer), view, '', 'Newly allowed public tree'));
    await settle();

    expect(screen.getByText('Newly allowed public tree')).toBeDefined();
    expect(screen.queryByText('Retained private tree')).toBeNull();
    expect(following()).toBe(1);
  });
});
