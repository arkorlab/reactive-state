// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  Activity,
  cloneElement,
  type ComponentType,
  isValidElement,
  type ReactNode,
  Suspense,
  use,
  useState,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, type Mock, onTestFinished, vi } from 'vitest';

import { DeferredPart, type DeferredPartProps } from '../src/next/deferred-part.ts';
import { type Elements, renderTree } from '../src/next/render.ts';
import type { FieldReceipt, Frame, PartsAnswer, Rendered, Result } from '../src/program.ts';
import { type ClientPartProps, LiveRoot, stateOf, useReactiveState } from '../src/react/index.tsx';
import { PartFrame, PartResync } from '../src/react/part-frame.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import {
  BUILD,
  deferred,
  FakeEventSource,
  forgetSources,
  frameAt,
  opened,
  rowOf,
} from './support/page.ts';

/**
 * A root whose render deferred a part, as the browser shows it: the rest at the frame it was
 * rendered at, which says parts are still to come — followed all the same, for what ends what it
 * shows at once, a session that ended or a viewer refused, though a newer revision its stream tells
 * of is asked for only once the frame completes — and the part, once it comes, inside the frame of
 * the whole render, which completes the root's: its states read their fields from it. A part that
 * does not come shows the boundary's fallback while the root is rendered again: once for the frame
 * it is shown at, however the frame that completes it comes, and again once the page shows the root
 * anew.
 */

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));

vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;

const EVENTS = '/api/reactive-state/events';
const ALICE = 'session:alice';

function TodoRow({ part }: ClientPartProps): ReactNode {
  const { id } = part.props as { readonly id: string };
  const [title] = useReactiveState(stateOf<string>(part, 'title'));
  return <li data-testid={`row-${id}`}>{title}</li>;
}

/** A part's own state, which no frame holds: what the page keeps while the part is shown. */
function Draft(): ReactNode {
  const [text, setText] = useState('');
  return (
    <input
      aria-label="draft"
      value={text}
      onChange={(event) => {
        setText(event.currentTarget.value);
      }}
    />
  );
}

const ELEMENTS: Elements = {
  actions: {},
  build: BUILD,
  clients: { 'components/draft': Draft, 'components/todo-row': TodoRow },
  modules: { 'react#Suspense': Suspense },
};

/** The rest of the render: nothing of the part, at a frame that says the part is still to come. */
const OUTER: Frame = { ...frameAt(4, {}, { subscription: 'subscription:outer' }), deferred: true };
/** The whole render's frame, which the part came with: its fields, its own subscription. */
const WHOLE: Frame = frameAt(
  4,
  { 'todos:t1:title': 'Plan' },
  { subscription: 'subscription:whole' },
);

function never<T>(): Promise<T> {
  return new Promise(() => {
    // Never settled.
  });
}

/** A root shown at `frame` for `session`, the parts of whose render come with `completed`. */
function rootAt(
  {
    completed,
    frame,
    session,
  }: {
    readonly frame: Frame;
    readonly session: string;
    readonly completed?: Promise<Frame | null> | undefined;
  },
  children: ReactNode,
  view: Mock<ViewFunction>,
): ReactNode {
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
  const update = vi.fn<Update>(never);
  return (
    <LiveRoot
      completed={completed}
      events={EVENTS}
      frame={frame}
      session={session}
      update={update}
      view={view}
    >
      <main>{children}</main>
    </LiveRoot>
  );
}

function root(children: ReactNode, view: Mock<ViewFunction>): ReactNode {
  return rootAt({ frame: OUTER, session: ALICE }, children, view);
}

/** What renders nothing of what it is handed: a tab not shown, say. */
const Hidden: ComponentType<{ readonly children?: ReactNode }> = () => null;

/** The subscriptions of the streams the page holds open. */
function following(): readonly (string | null)[] {
  return opened.filter((source) => !source.closed).map((source) => source.subscription);
}

/** A part that came, inside the frame it came with. */
function arrived(tree: Rendered): ReactNode {
  return <PartFrame frame={WHOLE}>{renderTree(tree, ELEMENTS)}</PartFrame>;
}

/** The part a render may defer: a component's own fragment, holding a part with a draft. */
const DRAFT_PART: Rendered = {
  children: [
    {
      component: 'components/draft',
      key: null,
      kind: 'client',
      part: { props: {}, slots: {}, states: {} },
    },
  ],
  key: null,
  kind: 'fragment',
};

/** A `<Suspense>` holding `child`. */
function boundary(child: Rendered): Rendered {
  return {
    children: [child],
    key: null,
    kind: 'module',
    module: 'react',
    name: 'Suspense',
    props: { fallback: 'Loading' },
  };
}

/** The server's rendering of a deferred part, called as React calls a component. */
const serverPart: (props: DeferredPartProps) => Promise<ReactNode> = DeferredPart;

/**
 * `node` as React's Flight hands it to the browser: each deferred part — a Server Component — as
 * what it rendered, under the part's key where it had one (Flight's `keyPath`).
 */
async function flightOf(node: ReactNode): Promise<ReactNode> {
  if (!isValidElement<{ readonly children?: ReactNode }>(node)) {
    return node;
  }
  if (node.type === DeferredPart) {
    const shown = await serverPart(node.props as DeferredPartProps);
    return isValidElement(shown) && node.key !== null
      ? cloneElement(shown, { key: node.key })
      : shown;
  }
  const { children } = node.props;
  if (children === undefined) {
    return node;
  }
  const list = Array.isArray(children) ? (children as readonly ReactNode[]) : [children];
  return cloneElement(
    node,
    undefined,
    ...(await Promise.all(list.map(async (child) => flightOf(child)))),
  );
}

/** The page's render of the boundary, its `part` deferred and then answered at `WHOLE`. */
async function deferredRender(part: Rendered = DRAFT_PART): Promise<ReactNode> {
  const answer = Promise.resolve<Result<PartsAnswer>>({
    ok: true,
    value: { frame: WHOLE, parts: { part1: part } },
  });
  return flightOf(
    renderTree(boundary({ key: null, kind: 'deferred', part: 'part1' }), ELEMENTS, { answer }),
  );
}

/**
 * A root shown at the frame its render deferred a part at, which did not come — shown with the
 * boundary's fallback — the parts' answer coming with `completed`.
 */
function resyncing(
  completed: Promise<Frame | null> | undefined,
  view: Mock<ViewFunction>,
): ReactNode {
  return rootAt(
    { completed, frame: OUTER, session: ALICE },
    <PartResync>
      <p>Loading</p>
    </PartResync>,
    view,
  );
}

/** The root rendered again, whole, at a revision its row's title changed at since. */
function renderedAgain(): Result<ViewAnswer<ReactNode>> {
  const frame = frameAt(5, { 'todos:t1:title': 'Planned' }, { subscription: 'subscription:5' });
  const children = <main>{renderTree(rowOf('t1'), ELEMENTS)}</main>;
  return { ok: true, value: { children, frame, status: 'rendered' } };
}

/** Lets the page run on: what promises settle, React's renders, and what timers they set. */
async function drained(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('a root whose render deferred a part', () => {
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

  it('follows the root while the part is still to come, by the frame it is shown at', async () => {
    render(root(<p>Loading</p>, vi.fn<ViewFunction>(never)));
    await settle();

    expect(screen.getByText('Loading')).toBeDefined();
    expect(following()).toStrictEqual([OUTER.subscription]);
  });

  it('hides the root at once where its stream says the session ended while the part is still to come', async () => {
    render(
      root(
        <>
          <h1>Alice’s board</h1>
          <p>Loading</p>
        </>,
        vi.fn<ViewFunction>(never),
      ),
    );
    await settle();

    await act(async () => {
      opened[0]?.emit('revoked', { code: 'UNAUTHENTICATED', error: 'Sign in first.', revision: 5 });
      await Promise.resolve();
    });

    expect(screen.queryByText('Alice’s board')).toBeNull();
    expect(router.refresh).toHaveBeenCalledExactlyOnceWith();
  });

  it('hides the root at once where its stream says the viewer may see it no more while the part is still to come, and renders it again once the part completes its frame', async () => {
    const view = vi.fn<ViewFunction>(never);
    const completed = deferred<Frame | null>();
    render(
      rootAt(
        { completed: completed.promise, frame: OUTER, session: ALICE },
        <h1>Alice’s board</h1>,
        view,
      ),
    );
    await settle();

    await act(async () => {
      opened[0]?.emit('denied', { frame: { revision: 5 } });
      await Promise.resolve();
    });
    await drained();

    expect(screen.queryByText('Alice’s board')).toBeNull();
    expect(view).not.toHaveBeenCalled();

    await act(async () => {
      completed.resolve(WHOLE);
      await Promise.resolve();
    });
    await drained();

    expect(view).toHaveBeenCalledExactlyOnceWith({ subscription: WHOLE.subscription, view: {} });
  });

  it('asks for nothing of a newer revision its stream tells of while the part is still to come, and for the root once the part completes its frame', async () => {
    const view = vi.fn<ViewFunction>(never);
    const completed = deferred<Frame | null>();
    render(
      rootAt(
        { completed: completed.promise, frame: OUTER, session: ALICE },
        <h1>Alice’s board</h1>,
        view,
      ),
    );
    await settle();

    await act(async () => {
      opened[0]?.emit('frame', { frame: { revision: 5 } });
      await Promise.resolve();
    });
    await drained();

    expect(screen.getByText('Alice’s board')).toBeDefined();
    expect(view).not.toHaveBeenCalled();

    await act(async () => {
      completed.resolve(WHOLE);
      await Promise.resolve();
    });
    await drained();

    expect(view).toHaveBeenCalledExactlyOnceWith({ subscription: WHOLE.subscription, view: {} });
  });

  it('shows the part inside the frame it came with, and follows the root on by the stream it opened', async () => {
    const view = vi.fn<ViewFunction>(never);
    const shown = arrived(rowOf('t1'));
    render(root(shown, view));
    await settle();

    expect(screen.getByTestId('row-t1').textContent).toBe('Plan');
    // One stream, opened as the root showed the rest, which the part's frame does not open again.
    expect(opened.map((source) => source.subscription)).toStrictEqual([OUTER.subscription]);
    expect(following()).toStrictEqual([OUTER.subscription]);
    // The part's frame was taken whole: nothing was asked again.
    expect(view).not.toHaveBeenCalled();
  });

  it('opens its stream again, once the part completed its frame, by the subscription of the whole', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const shown = arrived(rowOf('t1'));
    render(root(shown, vi.fn<ViewFunction>(never)));
    await settle();

    await act(async () => {
      opened[0]?.fail();
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(following()).toStrictEqual([WHOLE.subscription]);
  });

  it('shows the boundary’s fallback where the part did not come, and renders the root again', async () => {
    const answer = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi.fn<ViewFunction>(async () => answer.promise);
    render(
      root(
        <PartResync>
          <p>Loading</p>
        </PartResync>,
        view,
      ),
    );
    await settle();

    expect(screen.getByText('Loading')).toBeDefined();
    expect(view).toHaveBeenCalledTimes(1);
    expect(view.mock.calls[0]?.[0]).toMatchObject({ subscription: 'subscription:outer' });

    const again = frameAt(5, { 'todos:t1:title': 'Planned' }, { subscription: 'subscription:5' });
    const children = <main>{renderTree(rowOf('t1'), ELEMENTS)}</main>;
    await act(async () => {
      answer.resolve({ ok: true, value: { children, frame: again, status: 'rendered' } });
      await Promise.resolve();
    });
    await settle();

    expect(screen.getByTestId('row-t1').textContent).toBe('Planned');
    expect(screen.queryByText('Loading')).toBeNull();
    // The stream opened as the part was still to come follows the root on, of the same view.
    expect(following()).toStrictEqual([OUTER.subscription]);
  });

  it.each([
    ['from the render that deferred it to one that did not', 'deferred'],
    ['from a render that did not defer it to one that did', 'whole'],
  ] as const)(
    'keeps what a part holds of its own as the root is rendered again, %s',
    async (_what, first) => {
      const deferredOne = await deferredRender();
      const wholeOne = renderTree(boundary(DRAFT_PART), ELEMENTS);
      const [before, after] =
        first === 'deferred' ? [deferredOne, wholeOne] : [wholeOne, deferredOne];
      const { rerender } = render(<main>{before}</main>);
      fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'mine' } });
      rerender(<main>{after}</main>);
      await settle();

      expect(screen.getByLabelText<HTMLInputElement>('draft').value).toBe('mine');
    },
  );

  it.each([
    ['from the render that deferred it to one that did not', 'deferred'],
    ['from a render that did not defer it to one that did', 'whole'],
  ] as const)(
    'keeps what a shared child holds of its own as the root is rendered again, %s',
    async (_what, first) => {
      const shared: Rendered = {
        child: 'child:board',
        component: 'components/board',
        digest: 'digest:board',
        generation: 1,
        key: null,
        kind: 'shared',
        tree: DRAFT_PART,
      };
      const view = vi.fn<ViewFunction>(never);
      const deferredOne = await deferredRender(shared);
      const wholeOne = renderTree(boundary(shared), ELEMENTS);
      const [before, after] =
        first === 'deferred' ? [deferredOne, wholeOne] : [wholeOne, deferredOne];
      const { rerender } = render(rootAt({ frame: WHOLE, session: ALICE }, before, view));
      fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'mine' } });
      const newer = frameAt(5, { 'todos:t1:title': 'Plan' }, { subscription: 'subscription:5' });
      rerender(rootAt({ frame: newer, session: ALICE }, after, view));
      await settle();

      expect(screen.getByLabelText<HTMLInputElement>('draft').value).toBe('mine');
    },
  );

  it.each([
    [
      'the same root, by the stream it had',
      { frame: frameAt(3, {}, { subscription: 'subscription:3' }), session: ALICE },
      'subscription:3',
    ],
    [
      'another session’s root, by a stream of the root anew',
      {
        frame: frameAt(3, {}, { rootKey: 'root:bob', subscription: 'subscription:bob' }),
        session: 'session:bob',
      },
      OUTER.subscription,
    ],
  ] as const)(
    'follows the root where the route renders a root shown at %s, again with a part in one commit',
    async (_what, before, followedBy) => {
      const view = vi.fn<ViewFunction>(never);
      const { rerender } = render(rootAt(before, <p>Before</p>, view));
      await settle();
      const part = arrived(rowOf('t1'));
      rerender(rootAt({ frame: OUTER, session: ALICE }, part, view));
      await settle();

      expect(screen.getByTestId('row-t1').textContent).toBe('Plan');
      expect(following()).toStrictEqual([followedBy]);
    },
  );

  it('follows the root on once its answer comes, where the page never shows the part', async () => {
    const view = vi.fn<ViewFunction>(never);
    const completed = Promise.resolve<Frame | null>(WHOLE);
    render(
      rootAt(
        { completed, frame: OUTER, session: ALICE },
        <Hidden>{arrived(rowOf('t1'))}</Hidden>,
        view,
      ),
    );
    await settle();
    await settle();

    expect(following()).toStrictEqual([OUTER.subscription]);
    expect(view).not.toHaveBeenCalled();
  });

  it('renders the root again where the parts did not come, though the page never shows the part', async () => {
    const view = vi.fn<ViewFunction>(never);
    const completed = Promise.resolve<Frame | null>(null);
    render(
      rootAt(
        { completed, frame: OUTER, session: ALICE },
        <Hidden>
          <PartResync>
            <p>Loading</p>
          </PartResync>
        </Hidden>,
        view,
      ),
    );
    await settle();
    await settle();

    expect(view).toHaveBeenCalledTimes(1);
  });

  it('renders the root again for a part its answer lacked, though that answer completed the root first', async () => {
    const view = vi.fn<ViewFunction>(never);
    const completed = deferred<Frame | null>();
    // What Flight's lazy of the deferred part resolves to, after the root's frame is completed.
    const later = deferred<ReactNode>();
    function Later(): ReactNode {
      return use(later.promise);
    }
    await act(async () => {
      render(
        rootAt(
          { completed: completed.promise, frame: OUTER, session: ALICE },
          <Suspense fallback={<p>Loading</p>}>
            <Later />
          </Suspense>,
          view,
        ),
      );
      await Promise.resolve();
    });
    await drained();

    await act(async () => {
      completed.resolve(WHOLE);
      await Promise.resolve();
    });
    await drained();

    expect(following()).toStrictEqual([OUTER.subscription]);

    await act(async () => {
      later.resolve(
        <PartResync>
          <p>Loading</p>
        </PartResync>,
      );
      await Promise.resolve();
    });
    await drained();

    expect(view).toHaveBeenCalledTimes(1);
  });

  it('renders the root again once for a part its answer lacked, where that answer completes the root after the part is shown', async () => {
    const answer = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi.fn<ViewFunction>(async () => answer.promise);
    const completed = deferred<Frame | null>();
    render(resyncing(completed.promise, view));
    await drained();

    await act(async () => {
      completed.resolve(WHOLE);
      await Promise.resolve();
    });
    await drained();
    await act(async () => {
      answer.resolve(renderedAgain());
      await Promise.resolve();
    });
    await drained();

    expect(screen.getByTestId('row-t1').textContent).toBe('Planned');
    expect(view).toHaveBeenCalledExactlyOnceWith({ subscription: OUTER.subscription, view: {} });
  });

  it('renders the root again once for a part its answer lacked, where that answer came with the part, as a page is hydrated', async () => {
    const answer = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi.fn<ViewFunction>(async () => answer.promise);
    render(resyncing(Promise.resolve(WHOLE), view));
    await drained();

    await act(async () => {
      answer.resolve(renderedAgain());
      await Promise.resolve();
    });
    await drained();

    expect(screen.getByTestId('row-t1').textContent).toBe('Planned');
    expect(view).toHaveBeenCalledExactlyOnceWith({ subscription: OUTER.subscription, view: {} });
  });

  it('renders the root again once where nothing came, a part shown with the boundary’s fallback', async () => {
    const answer = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi.fn<ViewFunction>(async () => answer.promise);
    render(resyncing(Promise.resolve(null), view));
    await drained();

    await act(async () => {
      answer.resolve(renderedAgain());
      await Promise.resolve();
    });
    await drained();

    expect(screen.getByTestId('row-t1').textContent).toBe('Planned');
    expect(view).toHaveBeenCalledExactlyOnceWith({ subscription: OUTER.subscription, view: {} });
  });

  it('renders the root again for a part that did not come once the page shows it again, what it asked for let go of as it was hidden', async () => {
    const view = vi.fn<ViewFunction>(never);
    const shown = resyncing(undefined, view);
    const { rerender } = render(<Activity mode="visible">{shown}</Activity>);
    await drained();

    expect(view).toHaveBeenCalledExactlyOnceWith({ subscription: OUTER.subscription, view: {} });

    rerender(<Activity mode="hidden">{shown}</Activity>);
    await drained();
    rerender(<Activity mode="visible">{shown}</Activity>);
    await drained();

    expect(view).toHaveBeenCalledTimes(2);
  });
});
