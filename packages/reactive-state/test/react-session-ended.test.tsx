// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldReceipt, Frame, RenderStatus, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { page, resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { BUILD_MISMATCH } from '../src/status.ts';
import {
  deferred,
  FakeEventSource,
  forgetSources,
  frameAt,
  opened,
  refusal,
} from './support/page.ts';

/**
 * A root whose stream says its session ended (`revoked`) — signed out in another tab, or here — as
 * the browser shows it: hidden at once, before the route is rendered again for whoever the browser
 * is by then — once for the page, however many of its roots say so; an answer for the ended session
 * that comes after shown nowhere, nor a render of the route for it, and nothing followed meanwhile;
 * the route's render of another root, or its refusal of this one, shown once it comes, and followed.
 * A visitor's root, whose key is every visitor's, is shown again by a render of the route at a
 * newer revision than its refusal, or for another session than the cookie it was refused
 * under named. A page whose build the authority's is not keeps what it shows, and has the route
 * rendered again for nothing: a reload is what it asks for.
 */

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));

vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;

const EVENTS = '/api/reactive-state/events';
const ALICE = { frame: frameAt(4, {}, { rootKey: 'root:alice' }), session: 'alice' } as const;
const NOBODY = { frame: frameAt(6, {}, { rootKey: 'root:nobody' }), session: '' } as const;
/** What a stream says once the session it follows a root for ended. */
const ENDED = { code: 'UNAUTHENTICATED', error: 'Sign in first.' } as const;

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

function rootOf(
  { frame, session }: { readonly frame: Frame; readonly session: string },
  view: ViewFunction,
  children: ReactNode,
  status: RenderStatus = 'rendered',
): ReactNode {
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
  const update = vi.fn<Update>(never);
  return (
    <LiveRoot
      events={EVENTS}
      frame={frame}
      session={session}
      status={status}
      update={update}
      view={view}
    >
      {children}
    </LiveRoot>
  );
}

/** A page of three roots of Alice's, at `frames`: its header, its list and its details. */
function pageOf(frames: readonly [Frame, Frame, Frame], view: ViewFunction): ReactNode {
  const [header, list, details] = frames;
  return (
    <>
      {rootOf({ frame: header, session: 'alice' }, view, <p>Header</p>)}
      {rootOf({ frame: list, session: 'alice' }, view, <p>List</p>)}
      {rootOf({ frame: details, session: 'alice' }, view, <p>Details</p>)}
    </>
  );
}

/** Whose a root is that was rendered for `session`: nobody's, for none. */
function whose(session: string): string {
  return session === '' ? 'nobody' : session;
}

/** A layout's root and a page's, each at its frame for its session: what they show says whose. */
function rootsOf(
  [layout, layoutSession]: readonly [Frame, string],
  [main, mainSession]: readonly [Frame, string],
  view: ViewFunction,
): ReactNode {
  return (
    <>
      {rootOf(
        { frame: layout, session: layoutSession },
        view,
        <p>Layout of {whose(layoutSession)}</p>,
      )}
      {rootOf({ frame: main, session: mainSession }, view, <p>Page of {whose(mainSession)}</p>)}
    </>
  );
}

/** The subscriptions of the streams the page holds open. */
function following(): readonly (string | null)[] {
  return opened.filter((source) => !source.closed).map((source) => source.subscription);
}

/** Each stream the page holds open says its session ended, one after another. */
async function endedOnEach(): Promise<void> {
  const open = opened.filter(({ closed }) => !closed);
  for (const source of open) {
    await act(async () => {
      source.emit('revoked', ENDED);
      await Promise.resolve();
    });
  }
}

/**
 * Alice's root, hidden as its session ends while a render of it is on its way — for a view the page
 * opened, which the frame shown was not rendered for — and that render's answer, come since.
 */
async function hiddenWithAnswer(): Promise<void> {
  const late = deferred<Result<ViewAnswer<ReactNode>>>();
  render(
    rootOf(
      ALICE,
      vi.fn<ViewFunction>(async () => late.promise),
      <p>Alice’s note</p>,
    ),
  );
  await settle();
  await act(async () => {
    opened[0]?.emit('frame', { frame: { revision: 5 } });
    await Promise.resolve();
  });
  await act(async () => {
    opened[0]?.emit('revoked', ENDED);
    await Promise.resolve();
  });
  const view = { 'part:details': { 'site:0': { id: 't1' } } };
  await act(async () => {
    late.resolve({
      ok: true,
      value: {
        children: <p>Alice’s details</p>,
        frame: frameAt(5, {}, { rootKey: 'root:alice', view }),
        status: 'rendered',
      },
    });
    await Promise.resolve();
  });
  await settle();
}

describe('a root whose session ended', () => {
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

  it('is hidden at once, shows no answer for the ended session after it, and shows the route’s render for whoever the browser is then', async () => {
    const late = deferred<Result<ViewAnswer<ReactNode>>>();
    const view = vi.fn<ViewFunction>(async () => late.promise);
    const { rerender } = render(rootOf(ALICE, view, <p>Alice’s note</p>));
    await settle();

    // A render of the root for a newer revision, on its way as the session ends.
    await act(async () => {
      opened[0]?.emit('frame', { frame: { revision: 5 } });
      await Promise.resolve();
    });

    expect(view).toHaveBeenCalledTimes(1);

    await act(async () => {
      opened[0]?.emit('revoked', { code: 'UNAUTHENTICATED', error: 'Sign in first.' });
      await Promise.resolve();
    });

    expect(screen.queryByText('Alice’s note')).toBeNull();
    expect(router.refresh).toHaveBeenCalledWith();

    const answered = <p>Alice’s newer note</p>;
    await act(async () => {
      late.resolve({
        ok: true,
        value: {
          children: answered,
          frame: frameAt(5, {}, { rootKey: 'root:alice' }),
          status: 'rendered',
        },
      });
      await Promise.resolve();
    });
    await settle();

    expect(screen.queryByText('Alice’s newer note')).toBeNull();
    expect(screen.queryByText('Alice’s note')).toBeNull();

    rerender(rootOf(NOBODY, view, <p>Sign in</p>));
    await settle();

    expect(screen.getByText('Sign in')).toBeDefined();
  });

  it('keeps what it shows where the page’s build is not the authority’s', async () => {
    render(rootOf(ALICE, vi.fn<ViewFunction>(never), <p>Alice’s note</p>));
    await settle();

    await act(async () => {
      opened[0]?.emit('revoked', { code: BUILD_MISMATCH, error: 'Reload.' });
      await Promise.resolve();
    });

    expect(screen.getByText('Alice’s note')).toBeDefined();
  });

  it('renders the route again each time a root it shows is hidden so, though the page was told a session ended before', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(rootOf(ALICE, view, <p>Alice’s note</p>));
    await settle();

    await act(async () => {
      opened[0]?.emit('revoked', { code: 'UNAUTHENTICATED', error: 'Sign in first.' });
      await Promise.resolve();
    });

    expect(router.refresh).toHaveBeenCalledTimes(1);

    // The route renders again, the cookie naming the same session, which the authority renders as
    // none: a public root, followed. Its stream says it ended too, its render now needing a user.
    const shown = { frame: frameAt(6, {}, { rootKey: 'root:public' }), session: 'alice' } as const;
    rerender(rootOf(shown, view, <p>Public note</p>));
    await settle();

    expect(screen.getByText('Public note')).toBeDefined();

    await act(async () => {
      opened.at(-1)?.emit('revoked', { code: 'UNAUTHENTICATED', error: 'Sign in first.' });
      await Promise.resolve();
    });
    await settle();

    expect(screen.queryByText('Public note')).toBeNull();
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it('renders the route again once for the page, however many of its roots say the session ended', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(
      pageOf(
        [
          frameAt(4, {}, { rootKey: 'root:header' }),
          frameAt(4, {}, { rootKey: 'root:list' }),
          frameAt(4, {}, { rootKey: 'root:details' }),
        ],
        view,
      ),
    );
    await settle();

    await endedOnEach();

    expect(screen.queryByText('Header')).toBeNull();
    expect(screen.queryByText('Details')).toBeNull();
    expect(router.refresh).toHaveBeenCalledExactlyOnceWith();

    // The route renders again, the cookie naming the same session, which the authority renders as
    // none: public roots, followed, whose streams say it ended too, their renders now needing a user.
    rerender(
      pageOf(
        [
          frameAt(6, {}, { rootKey: 'root:header:public' }),
          frameAt(6, {}, { rootKey: 'root:list:public' }),
          frameAt(6, {}, { rootKey: 'root:details:public' }),
        ],
        view,
      ),
    );
    await settle();

    expect(screen.getByText('List')).toBeDefined();

    await endedOnEach();

    expect(screen.queryByText('List')).toBeNull();
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it('renders the route again once where a write the authority refused for the ended session told the page first', async () => {
    render(rootOf(ALICE, vi.fn<ViewFunction>(never), <p>Alice’s note</p>));
    await settle();

    // A setter's write, which the authority refuses: the session it was made under ended.
    act(() => {
      page().store.set({
        binding: 'binding:note',
        field: 'notes:n1:text',
        send: () => Promise.resolve(refusal(401, 'UNAUTHENTICATED', 'Sign in first.')),
        session: 'alice',
        updaterId: 'u_set_text',
        value: 'Draft',
      });
    });
    await drained();

    expect(router.refresh).toHaveBeenCalledExactlyOnceWith();

    await act(async () => {
      opened[0]?.emit('revoked', ENDED);
      await Promise.resolve();
    });

    expect(screen.queryByText('Alice’s note')).toBeNull();
    expect(router.refresh).toHaveBeenCalledExactlyOnceWith();
  });

  it('renders the route again once, though an answer for the ended session comes while the root is hidden', async () => {
    await hiddenWithAnswer();
    // Whatever stream the page holds says the session ended.
    await endedOnEach();

    expect(screen.queryByText('Alice’s details')).toBeNull();
    expect(router.refresh).toHaveBeenCalledExactlyOnceWith();
  });

  it('follows nothing while it is hidden, an answer for the ended session taken meanwhile', async () => {
    await hiddenWithAnswer();

    expect(following()).toStrictEqual([]);
  });

  it('keeps hidden, following nothing, a render of the route that comes for the ended session after it ended', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(rootOf(ALICE, view, <p>Alice’s note</p>));
    await settle();

    await act(async () => {
      opened[0]?.emit('revoked', ENDED);
      await Promise.resolve();
    });

    // A render of the route on its way as the session ended, rendered for it: the same root.
    const late = { frame: frameAt(5, {}, { rootKey: 'root:alice' }), session: 'alice' } as const;
    rerender(rootOf(late, view, <p>Alice’s newer note</p>));
    await settle();

    expect(screen.queryByText('Alice’s newer note')).toBeNull();
    expect(screen.queryByText('Alice’s note')).toBeNull();
    expect(following()).toStrictEqual([]);
  });

  it('shows and follows the route’s render of another root once the session ended: the root of whoever the browser is now', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(rootOf(ALICE, view, <p>Alice’s note</p>));
    await settle();

    await act(async () => {
      opened[0]?.emit('revoked', ENDED);
      await Promise.resolve();
    });
    rerender(rootOf(NOBODY, view, <p>Public note</p>));
    await settle();

    expect(screen.getByText('Public note')).toBeDefined();
    expect(following()).toStrictEqual([NOBODY.frame.subscription]);
  });

  it('shows and follows the root again once the route rendered it with another status since its stream ended', async () => {
    const view = vi.fn<ViewFunction>(never);
    const board = { frame: frameAt(6, {}, { rootKey: 'root:board' }), session: '' } as const;
    const { rerender } = render(rootOf(board, view, <p>Board</p>));
    await settle();

    // Its render needs a user now, which its stream says as it ends.
    await act(async () => {
      opened[0]?.emit('revoked', ENDED);
      await Promise.resolve();
    });
    // The route renders it refused to a visitor of none, then — what it reads public again — whole.
    const refused = { frame: frameAt(7, {}, { rootKey: 'root:board' }), session: '' } as const;
    rerender(rootOf(refused, view, null, 'unauthenticated'));
    await settle();
    const again = { frame: frameAt(8, {}, { rootKey: 'root:board' }), session: '' } as const;
    rerender(rootOf(again, view, <p>Board</p>));
    await settle();

    expect(screen.getByText('Board')).toBeDefined();
    expect(following()).toStrictEqual([again.frame.subscription]);
  });

  it('has the route rendered again for nothing once the page’s build is not the authority’s, a root whose session ended hidden all the same', async () => {
    const view = vi.fn<ViewFunction>(never);
    const list = { frame: frameAt(4, {}, { rootKey: 'root:alice:list' }), session: 'alice' };
    render(
      <>
        {rootOf(ALICE, view, <p>Alice’s note</p>)}
        {rootOf(list, view, <p>Alice’s list</p>)}
      </>,
    );
    await settle();

    await act(async () => {
      opened[0]?.emit('revoked', { code: BUILD_MISMATCH, error: 'Reload.' });
      await Promise.resolve();
    });
    await act(async () => {
      opened[1]?.emit('revoked', ENDED);
      await Promise.resolve();
    });

    expect(screen.getByText('Alice’s note')).toBeDefined();
    expect(screen.queryByText('Alice’s list')).toBeNull();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['after the revision it was refused at', { ...ENDED, revision: 8 }],
    ['after the newest revision the page knew of, where its stream names none', ENDED],
  ] as const)(
    'shows and follows a visitor’s root the route renders again after its stream refused what it showed, %s',
    async (_when, refused) => {
      const view = vi.fn<ViewFunction>(never);
      // A visitor's root, followed for a view that opened a site of it: a detail.
      const detail = { 'part:board': { 'site:detail': { id: 't1' } } };
      const shown = { frame: frameAt(4, {}, { rootKey: 'root:board', view: detail }), session: '' };
      const { rerender } = render(rootOf(shown, view, <p>Board with its detail</p>));
      await settle();

      // The detail needs a user now: the stream renders the view, which a visitor may not see.
      await act(async () => {
        opened[0]?.emit('revoked', refused);
        await Promise.resolve();
      });

      expect(screen.queryByText('Board with its detail')).toBeNull();
      expect(router.refresh).toHaveBeenCalledExactlyOnceWith();

      // The render the page asked for: the same root at its first view, which needs nobody.
      const again = { frame: frameAt(9, {}, { rootKey: 'root:board' }), session: '' } as const;
      rerender(rootOf(again, view, <p>Board</p>));
      await settle();

      expect(screen.getByText('Board')).toBeDefined();
      expect(following()).toStrictEqual([again.frame.subscription]);
    },
  );

  it('keeps a visitor’s root hidden against a route render at or before the revision its stream refused what it showed at', async () => {
    const view = vi.fn<ViewFunction>(never);
    const board = { frame: frameAt(4, {}, { rootKey: 'root:board' }), session: '' } as const;
    const { rerender } = render(rootOf(board, view, <p>Board</p>));
    await settle();

    await act(async () => {
      opened[0]?.emit('revoked', { ...ENDED, revision: 8 });
      await Promise.resolve();
    });
    // A render of the route on its way as the stream was refused: rendered before it.
    const late = { frame: frameAt(6, {}, { rootKey: 'root:board' }), session: '' } as const;
    rerender(rootOf(late, view, <p>Board as it was</p>));
    await settle();

    expect(screen.queryByText('Board as it was')).toBeNull();
    expect(following()).toStrictEqual([]);

    const equal = { frame: frameAt(8, {}, { rootKey: 'root:board' }), session: '' } as const;
    rerender(rootOf(equal, view, <p>Board at refusal</p>));
    await settle();

    expect(screen.queryByText('Board at refusal')).toBeNull();
    expect(following()).toStrictEqual([]);

    const again = { frame: frameAt(9, {}, { rootKey: 'root:board' }), session: '' } as const;
    rerender(rootOf(again, view, <p>Board</p>));
    await settle();

    expect(screen.getByText('Board')).toBeDefined();
    expect(following()).toStrictEqual([again.frame.subscription]);
  });

  it('keeps hidden a render of the route for a session that ended with nothing committed, at the revision its stream was refused at', async () => {
    const view = vi.fn<ViewFunction>(never);
    const { rerender } = render(rootOf(ALICE, view, <p>Alice’s note</p>));
    await settle();

    // The session expired, which no commit says: its stream is refused at the revision it showed.
    await act(async () => {
      opened[0]?.emit('revoked', { ...ENDED, revision: 4 });
      await Promise.resolve();
    });
    // A render of the route for the session from just before it expired, at that revision.
    const late = {
      frame: frameAt(4, {}, { rootKey: 'root:alice', subscription: 'subscription:alice:late' }),
      session: 'alice',
    } as const;
    rerender(rootOf(late, view, <p>Alice’s note again</p>));
    await settle();

    expect(screen.queryByText('Alice’s note again')).toBeNull();
    expect(following()).toStrictEqual([]);
  });

  it('shows and follows a visitor’s root again once the route renders it for another session than the cookie it was refused under named', async () => {
    const view = vi.fn<ViewFunction>(never);
    // A visitor's root, the cookie naming a session that had ended: rendered for nobody.
    const board = { frame: frameAt(4, {}, { rootKey: 'root:board' }), session: 'alice' } as const;
    const { rerender } = render(rootOf(board, view, <p>Board</p>));
    await settle();

    await act(async () => {
      opened[0]?.emit('revoked', ENDED);
      await Promise.resolve();
    });
    // The cookie gone, the route renders the same root for nobody.
    const again = { frame: frameAt(5, {}, { rootKey: 'root:board' }), session: '' } as const;
    rerender(rootOf(again, view, <p>Board again</p>));
    await settle();

    expect(screen.getByText('Board again')).toBeDefined();
    expect(following()).toStrictEqual([again.frame.subscription]);
  });

  it('renders the route again for a root whose own session ended after the page asked for it on another session’s end', async () => {
    const view = vi.fn<ViewFunction>(never);
    // The layout's root still rendered for session a; the page's, once b signed in in another tab.
    const { rerender } = render(
      rootsOf(
        [frameAt(4, {}, { rootKey: 'root:layout@a' }), 'a'],
        [frameAt(6, {}, { rootKey: 'root:page@b' }), 'b'],
        view,
      ),
    );
    await settle();

    // Session a ended, which the layout's root hears first.
    await act(async () => {
      opened[0]?.emit('revoked', ENDED);
      await Promise.resolve();
    });

    expect(router.refresh).toHaveBeenCalledExactlyOnceWith();

    // That render is rendered while b is still signed in. Then b ends too, before it comes.
    await act(async () => {
      opened[1]?.emit('revoked', ENDED);
      await Promise.resolve();
    });

    expect(screen.queryByText('Page of b')).toBeNull();
    expect(router.refresh).toHaveBeenCalledTimes(2);

    // The first render comes, of b's roots; then the second, of nobody's.
    rerender(
      rootsOf(
        [frameAt(7, {}, { rootKey: 'root:layout@b' }), 'b'],
        [frameAt(7, {}, { rootKey: 'root:page@b' }), 'b'],
        view,
      ),
    );
    await settle();

    expect(screen.queryByText('Page of b')).toBeNull();

    rerender(
      rootsOf(
        [frameAt(8, {}, { rootKey: 'root:layout' }), ''],
        [frameAt(8, {}, { rootKey: 'root:page' }), ''],
        view,
      ),
    );
    await settle();

    expect(screen.getByText('Page of nobody')).toBeDefined();
  });
});
