// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { type ReactNode, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldReceipt, Frame, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { PartDenied } from '../src/react/part-frame.tsx';
import { LiveContext } from '../src/react/state.ts';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { FakeEventSource, forgetSources, frameAt } from './support/page.ts';

/**
 * A shell's root, every visitor's, whose part one visitor's resume was refused (`PartDenied`):
 * hidden at once while the route renders again — and shown again as the route renders it for
 * whoever the browser is then, though nothing the authority holds moved: what one visitor was
 * refused says nothing of the next one's.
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

/** The shell's frame, as the route renders it: every visitor's, its parts still to come. */
function shellFrame(): Frame {
  return {
    ...frameAt(4, {}, { rootKey: 'root:hub:p1:shared', subscription: '' }),
    deferred: true,
    shell: 'view:hub:p1',
  };
}

describe('a shell whose part a visitor may see no more', () => {
  type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;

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

  it('is hidden, and shown as the route renders it again for another visitor at that revision', async () => {
    const view = vi.fn<ViewFunction>(never);
    const update = vi.fn<Update>(never);
    const shell = (hole: ReactNode): ReactNode => {
      return (
        <LiveRoot
          events="/api/reactive-state/events"
          frame={shellFrame()}
          session=""
          update={update}
          view={view}
        >
          <p>Board</p>
          {hole}
        </LiveRoot>
      );
    };
    const { rerender } = render(
      shell(
        <>
          <PartDenied />
          <PartDenied />
          <PartDenied />
        </>,
      ),
    );
    await settle();

    // Hidden, and the route rendered again once, however many of its parts were refused.
    expect(screen.queryByText('Board')).toBeNull();
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // The route rendered again, for a visitor admitted: the same shell, at the same revision.
    rerender(shell(<p>Bob’s part</p>));
    await settle();

    expect(screen.getByText('Board')).toBeDefined();
    expect(screen.getByText('Bob’s part')).toBeDefined();
  });

  /**
   * The root is hidden as the part is shown, before the browser paints what the commit holds: of a
   * shell of more parts, none the visitor may see no more stands beside one of another's.
   */
  it('has its root hidden in the commit that shows the part, before the browser paints it', () => {
    const deny = vi.fn<() => void>();
    const found: number[] = [];
    function Beside(): ReactNode {
      useLayoutEffect(() => {
        found.push(deny.mock.calls.length);
      });
      return null;
    }

    render(
      <LiveContext value={{ deny } as never}>
        <PartDenied />
        <Beside />
      </LiveContext>,
    );

    // As the commit's layout is read, ahead of any paint, the root was hidden already.
    expect(found).toStrictEqual([1]);
  });

  it('has the route render it again as the browser goes back to it after another root', async () => {
    const view = vi.fn<ViewFunction>(never);
    const update = vi.fn<Update>(never);
    // The page the browser kept of the shell: its frame as it was.
    const frame = shellFrame();
    const shell = (
      <LiveRoot
        events="/api/reactive-state/events"
        frame={frame}
        session=""
        update={update}
        view={view}
      >
        <p>Board</p>
        <PartDenied />
      </LiveRoot>
    );
    const other = (
      <LiveRoot
        events="/api/reactive-state/events"
        frame={frameAt(4, {}, { rootKey: 'root:b' })}
        session=""
        update={update}
        view={view}
      >
        <p>Root B</p>
      </LiveRoot>
    );
    const { rerender } = render(shell);
    await settle();
    rerender(other);
    await settle();
    rerender(shell);
    await settle();

    expect(screen.queryByText('Board')).toBeNull();
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });
});
