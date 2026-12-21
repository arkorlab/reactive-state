// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { type ReactNode, use, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldReceipt, Frame, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { LiveContext } from '../src/react/state.ts';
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

async function event(name: string, revision = 4): Promise<void> {
  await act(async () => {
    opened.at(-1)?.emit(name, { frame: { revision } });
    await Promise.resolve();
  });
}

function root(frame: Frame, view: ViewFunction, children: ReactNode): ReactNode {
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
  const update = vi.fn<Update>(never);
  return (
    <LiveRoot
      events="/api/reactive-state/events"
      frame={frame}
      session="alice"
      update={update}
      view={view}
    >
      {children}
    </LiveRoot>
  );
}

function Content({ frames, text }: { readonly frames: Frame[]; readonly text: string }): ReactNode {
  const live = use(LiveContext);
  useLayoutEffect(() => {
    if (live !== null) frames.push(live.frame);
  }, [frames, live]);
  return <p>{text}</p>;
}

function lastFrame(frames: readonly Frame[]): Frame {
  const frame = frames.at(-1);
  if (frame === undefined) throw new Error('No rendered frame.');
  return frame;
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

const first = (): Frame => frameAt(4, {}, { rootKey: 'root:a' });
const second = (): Frame => frameAt(4, {}, { rootKey: 'root:b' });

describe('denials when a preserved root returns to a cached route', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
  });

  it('keeps cached A hidden after both A and B were denied at the same revision', async () => {
    const a = first();
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(a, view, <p>Cached A</p>));
    await settle();
    await event('denied');
    rerender(root(second(), view, <p>Cached B</p>));
    await settle();
    await event('denied');
    rerender(root(a, view, <p>Cached A</p>));
    await settle();

    expect(screen.queryByText('Cached A')).toBeNull();
    expect(view).toHaveBeenCalledTimes(2);
    expect(opened.at(-1)?.subscription).toBe(a.subscription);
  });

  it('rechecks A on its equal frame event after B was denied', async () => {
    const a = first();
    const restored = deferred<Result<ViewAnswer<ReactNode>>>();
    const aView = vi
      .fn<ViewFunction>()
      .mockImplementationOnce(never)
      .mockImplementation(async () => restored.promise);
    const bView = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(a, aView, <p>Cached A</p>));
    await settle();
    await event('denied');
    rerender(root(second(), bView, <p>Cached B</p>));
    await settle();
    await event('denied');
    rerender(root(a, aView, <p>Cached A</p>));
    await settle();
    await event('frame');

    expect(aView).toHaveBeenCalledTimes(2);
    expect(bView).toHaveBeenCalledTimes(1);

    await answer(restored, first(), <p>A rechecked</p>);

    expect(screen.getByText('A rechecked')).toBeDefined();
    expect(screen.queryByText('Cached A')).toBeNull();
  });

  it('does not use a fresh B grant as authorization for cached A', async () => {
    const a = first();
    const bAnswer = deferred<Result<ViewAnswer<ReactNode>>>();
    const aView = vi.fn<ViewFunction>(never);
    const bView = vi.fn<ViewFunction>(async () => bAnswer.promise);
    const { rerender } = render(root(a, aView, <p>Cached A</p>));
    await settle();
    await event('denied');
    rerender(root(second(), bView, <p>Cached B</p>));
    await settle();
    await event('denied');
    await answer(bAnswer, second(), <p>B rechecked</p>);

    expect(screen.getByText('B rechecked')).toBeDefined();

    rerender(root(a, aView, <p>Cached A</p>));
    await settle();

    expect(screen.queryByText('Cached A')).toBeNull();
  });

  it('preserves A own post-denial grant when B is later denied', async () => {
    const aAnswer = deferred<Result<ViewAnswer<ReactNode>>>();
    const frames: Frame[] = [];
    const aView = vi.fn<ViewFunction>(async () => aAnswer.promise);
    const bView = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(first(), aView, <p>Cached A</p>));
    await settle();
    await event('denied');
    await answer(aAnswer, first(), <Content frames={frames} text="A rechecked" />);
    const checked = lastFrame(frames);
    rerender(root(second(), bView, <p>Cached B</p>));
    await settle();
    await event('denied');
    rerender(root(checked, aView, <p>A rechecked</p>));
    await settle();
    await event('frame');

    expect(screen.getByText('A rechecked')).toBeDefined();
    expect(aView).toHaveBeenCalledTimes(1);
  });

  it('keeps a cached A tree hidden even after another A frame was granted', async () => {
    const a = first();
    const aAnswer = deferred<Result<ViewAnswer<ReactNode>>>();
    const aView = vi.fn<ViewFunction>(async () => aAnswer.promise);
    const bView = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(a, aView, <p>Cached A</p>));
    await settle();
    await event('denied');
    await answer(aAnswer, first(), <p>A rechecked</p>);
    rerender(root(second(), bView, <p>Cached B</p>));
    await settle();
    await event('denied');
    rerender(root(a, aView, <p>Cached A</p>));
    await settle();

    expect(screen.queryByText('Cached A')).toBeNull();
  });

  it('shows a root that was never denied when another root was denied', async () => {
    const a = first();
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(a, view, <p>Cached A</p>));
    await settle();
    rerender(root(second(), view, <p>Cached B</p>));
    await settle();
    await event('denied');
    rerender(root(a, view, <p>Cached A</p>));
    await settle();
    await event('frame');

    expect(screen.getByText('Cached A')).toBeDefined();
    expect(view).toHaveBeenCalledTimes(1);
  });

  it('keeps A denial when an undenied B is shown between visits', async () => {
    const a = first();
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(a, view, <p>Cached A</p>));
    await settle();
    await event('denied');
    rerender(root(second(), view, <p>Cached B</p>));
    await settle();

    expect(screen.getByText('Cached B')).toBeDefined();

    rerender(root(a, view, <p>Cached A</p>));
    await settle();

    expect(screen.queryByText('Cached A')).toBeNull();
  });

  it('shows A at a revision newer than its denial after B was denied', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(root(first(), view, <p>Cached A</p>));
    await settle();
    await event('denied');
    rerender(root(second(), view, <p>Cached B</p>));
    await settle();
    await event('denied');
    rerender(root(frameAt(5, {}, { rootKey: 'root:a' }), view, <p>Newer A</p>));
    await settle();
    await event('frame', 5);

    expect(screen.getByText('Newer A')).toBeDefined();
    expect(view).toHaveBeenCalledTimes(2);
  });
});
