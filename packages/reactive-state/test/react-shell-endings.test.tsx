// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldReceipt, Frame, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { PartFrame } from '../src/react/part-frame.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { FakeEventSource, forgetSources, frameAt, opened } from './support/page.ts';

/**
 * A shell's root, every visitor's, whose part a visitor's session completed, as that session's
 * stream says it ended: hidden, and hidden still as the browser goes back to the page it kept of
 * it — the shell and the part of the session that ended — after another root, as a root of the
 * session's own is (`RootState.endings`).
 */

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));

vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

/** The revision the shell, the part and the ending are at. */
const REVISION = 4;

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

/** The stream the root follows says its session ended. */
async function revoke(): Promise<void> {
  await act(async () => {
    opened
      .at(-1)
      ?.emit('revoked', { code: 'UNAUTHENTICATED', error: 'Sign in first.', revision: REVISION });
    await Promise.resolve();
  });
}

function following(): number {
  return opened.filter((source) => !source.closed).length;
}

/** The shell's frame, as the route renders it: every visitor's, its parts still to come. */
const SHELL: Frame = {
  ...frameAt(REVISION, {}, { rootKey: 'root:hub:p1:shared', subscription: '' }),
  deferred: true,
  shell: 'view:hub:p1',
};
/** The frame Alice's part completes the shell with: of her session's root, of the same shell. */
const ALICE: Frame = {
  ...frameAt(REVISION, {}, { rootKey: 'root:hub:p1:alice' }),
  shell: 'view:hub:p1',
};

/** The shell Alice's part completed, and another root, as the route renders them. */
function roots(): { readonly shell: ReactNode; readonly other: ReactNode } {
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
  type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;
  const view = vi.fn<ViewFunction>(never);
  const update = vi.fn<Update>(never);
  return {
    other: (
      <LiveRoot
        events="/api/reactive-state/events"
        frame={frameAt(REVISION, {}, { rootKey: 'root:b' })}
        session=""
        update={update}
        view={view}
      >
        <p>Root B</p>
      </LiveRoot>
    ),
    shell: (
      <LiveRoot
        events="/api/reactive-state/events"
        frame={SHELL}
        session=""
        update={update}
        view={view}
      >
        <p>Board</p>
        <PartFrame frame={ALICE} session="alice">
          <p>Alice’s note</p>
        </PartFrame>
      </LiveRoot>
    ),
  };
}

describe('a shell whose visitor’s session ended', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
    router.refresh.mockClear();
  });

  it('is hidden still as the browser goes back to it after another root', async () => {
    const { other, shell } = roots();
    const { rerender } = render(shell);
    await settle();

    expect(screen.getByText('Alice’s note')).toBeDefined();

    await revoke();

    expect(screen.queryByText('Alice’s note')).toBeNull();

    rerender(other);
    await settle();

    expect(screen.getByText('Root B')).toBeDefined();

    rerender(shell);
    await settle();

    expect(screen.queryByText('Alice’s note')).toBeNull();
    expect(following()).toBe(0);
  });

  it('has the route render it again once as the browser goes back to it, for whoever it is then', async () => {
    const { other, shell } = roots();
    const { rerender } = render(shell);
    await settle();
    await revoke();
    const revoked = router.refresh.mock.calls.length;

    rerender(other);
    await settle();
    rerender(shell);
    await settle();

    expect(screen.queryByText('Alice’s note')).toBeNull();
    expect(router.refresh).toHaveBeenCalledTimes(revoked + 1);
  });
});
