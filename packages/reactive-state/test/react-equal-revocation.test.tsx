// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldReceipt, Frame, RenderStatus, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { BUILD_MISMATCH } from '../src/status.ts';
import { FakeEventSource, forgetSources, frameAt, opened } from './support/page.ts';

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));
vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;

function never<T>(): Promise<T> {
  return new Promise(() => {
    // The answer remains in flight until a test supplies one.
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

async function revoke(revision?: number, code = 'UNAUTHENTICATED'): Promise<void> {
  await act(async () => {
    opened[0]?.emit('revoked', { code, error: 'Sign in first.', revision });
    await Promise.resolve();
  });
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

describe('a sessionless root revoked without a database revision change', () => {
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
    ['empty session', '', 4],
    ['no session', undefined, 4],
    ['no event revision', '', undefined],
  ] as const)(
    'keeps an equal route payload hidden after revocation: %s',
    async (_name, session, revision) => {
      const view = vi.fn<ViewFunction>(never);
      const { rerender } = render(root(frameAt(4, {}), view, session, 'Protected content'));
      await settle();
      await revoke(revision);

      expect(screen.queryByText('Protected content')).toBeNull();
      expect(router.refresh).toHaveBeenCalledExactlyOnceWith();

      rerender(root(frameAt(4, {}), view, session, 'In-flight protected content'));
      await settle();

      expect(screen.queryByText('In-flight protected content')).toBeNull();
      expect(following()).toBe(0);
    },
  );

  it('keeps a named session hidden even when its route revision advances', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(frameAt(4, {}), view, 'alice', 'Protected content'));
    await settle();
    await revoke(4);
    rerender(root(frameAt(5, {}), view, 'alice', 'Old session content'));
    await settle();

    expect(screen.queryByText('Old session content')).toBeNull();
    expect(following()).toBe(0);
  });

  it('shows a sessionless route at a revision newer than its revocation', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(frameAt(4, {}), view, '', 'Protected content'));
    await settle();
    await revoke(4);
    rerender(root(frameAt(5, {}), view, '', 'Newer public content'));
    await settle();

    expect(screen.getByText('Newer public content')).toBeDefined();
    expect(following()).toBe(1);
  });

  it('shows another root after revocation', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(frameAt(4, {}), view, '', 'Protected content'));
    await settle();
    await revoke(4);
    rerender(root(frameAt(4, {}, { rootKey: 'root:replacement' }), view, '', 'Another root'));
    await settle();

    expect(screen.getByText('Another root')).toBeDefined();
    expect(following()).toBe(1);
  });

  it('shows the route refusal at the revoked revision', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(frameAt(4, {}), view, '', 'Protected content'));
    await settle();
    await revoke(4);
    rerender(
      root(frameAt(4, {}), view, '', { status: 'unauthenticated', text: 'Sign-in required' }),
    );
    await settle();

    expect(screen.getByText('Sign-in required')).toBeDefined();
    expect(following()).toBe(0);
  });

  it('keeps the current tree when a build mismatch requests a reload', async () => {
    const view = vi.fn<ViewFunction>(never);
    render(root(frameAt(4, {}), view, '', 'Protected content'));
    await settle();
    await revoke(4, BUILD_MISMATCH);

    expect(screen.getByText('Protected content')).toBeDefined();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
