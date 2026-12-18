// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldReceipt, Frame, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { deferred, FakeEventSource, forgetSources, frameAt, opened } from './support/page.ts';

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));
vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

/**
 * A root's stream that says `frame` at the very revision the page shows: where the digest it names
 * is not the page's frame's — what nothing notes changed since the render the page was answered,
 * as a view the authority kept for the reader can show — the page asks for the root again, as no
 * newer revision would have it ask; where the digest is the frame's, or the authority names none,
 * nothing. Of a frame whose parts are still to come — its digest the rest's alone — the stream's
 * digest is held to the frame that completes it, and asked for only where that one's is another;
 * a shell's frame, every visitor's, names no subscription, so no stream opens of it at all.
 */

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

async function drained(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function frameEvent(data: unknown): Promise<void> {
  await act(async () => {
    opened[0]?.emit('frame', data);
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
      <p>Kept content</p>
    </LiveRoot>
  );
}

describe('a frame of the revision the page shows', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it.each([
    [
      'of another digest than the frame’s',
      (frame: Frame) => ({ digest: `${frame.digest}:now` }),
      1,
    ],
    ['of the frame’s own digest (pin)', (frame: Frame) => ({ digest: frame.digest }), 0],
    ['of no digest, as an older authority says it (pin)', () => ({}), 0],
  ])('%s has the root asked for again as many times', async (_, digestOf, asked) => {
    const view = vi.fn<ViewFunction>(never);
    const frame = frameAt(4, {});
    render(root(frame, view));
    await settle();

    await frameEvent({ frame: { ...digestOf(frame), revision: 4 } });
    await settle();

    expect(view).toHaveBeenCalledTimes(asked);
  });

  it('of an older revision has nothing asked for (pin)', async () => {
    const view = vi.fn<ViewFunction>(never);
    const frame = frameAt(4, {});
    render(root(frame, view));
    await settle();

    await frameEvent({ frame: { digest: 'another', revision: 3 } });
    await settle();

    expect(view).not.toHaveBeenCalled();
  });

  it.each([
    ['the whole render’s digest, which the completing frame has: asked for nothing', 0, 0],
    ['another digest than the completing frame’s: asked for once it completes', 1, 0],
  ])('of a frame whose parts are still to come, of %s', async (_, asked, before) => {
    const view = vi.fn<ViewFunction>(never);
    const whole = frameAt(4, {}, { subscription: 'subscription:whole' });
    // The rest of the render: its digest the rest's alone, its parts still to come.
    const rest: Frame = { ...frameAt(4, {}), deferred: true, digest: 'digest:rest' };
    const completed = deferred<Frame | null>();
    render(root(rest, view, completed.promise));
    await settle();

    const digest = asked === 0 ? whole.digest : `${whole.digest}:now`;
    await frameEvent({ frame: { digest, revision: 4 } });
    await settle();
    const held = view.mock.calls.length;
    await act(async () => {
      completed.resolve(whole);
      await Promise.resolve();
    });
    await drained();

    expect({ asked: view.mock.calls.length, held }).toStrictEqual({ asked, held: before });
  });

  it('of a shell’s, every visitor’s, which names no subscription: no stream opens of it (pin)', async () => {
    const view = vi.fn<ViewFunction>(never);
    const shell: Frame = {
      ...frameAt(4, {}, { rootKey: 'root:hub:p1:shared', subscription: '' }),
      deferred: true,
      shell: 'view:hub:p1',
    };
    render(root(shell, view));
    await settle();

    expect(opened).toHaveLength(0);
  });
});
