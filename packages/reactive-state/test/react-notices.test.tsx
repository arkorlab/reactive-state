// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Activity, type ReactNode, StrictMode, Suspense, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import type { FieldReceipt, Frame, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import {
  type Deferred,
  deferred,
  FakeEventSource,
  forgetSources,
  frameAt,
  opened,
} from './support/page.ts';

/**
 * A root's stream that says `notice` of a view of the user's that changed (`event: notice`), in the
 * browser: the page raises that root's floor, so that a frame of it a link's prefetch carried from
 * before the change — older than told, or of the revision told and another digest — shows nothing
 * at once, and waits for the root rendered again; one of the digest told shows at once. And the root
 * hands the page the compile's `forget`, which the page calls a second after a notice of a root it
 * does not show.
 */

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));

vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;

const EVENTS = '/api/reactive-state/events';
const ALICE = 'session:alice';
const LIFE = 'life-one';
/** The root the page shows, whose stream says the notices. */
const SHOWN = frameAt(5, {}, { rootKey: 'root:shown' });
/** The digest the notice tells of the root `root:told`, changed at revision 7. */
const TOLD = 'digest:told:changed';

function never<T>(): Promise<T> {
  return new Promise(() => {
    // Never settled: the call stays on its way.
  });
}

const update = vi.fn<(input: unknown) => Promise<Result<FieldReceipt>>>(never);

/** A frame of `root:told` at `revision`, of `digest` where it is another than the support's. */
function toldAt(revision: number, digest?: string): Frame {
  const frame = frameAt(revision, {}, { rootKey: 'root:told' });
  return digest === undefined ? frame : { ...frame, digest };
}

/**
 * A root at `frame` as `renderRoot` renders it for a build that keeps its roots — a link's prefetch
 * may carry it — inside the boundary a navigation waits in: a paragraph its root key names.
 */
function rootAt(frame: Frame, view: ViewFunction, forget?: () => Promise<unknown>): ReactNode {
  return (
    <Suspense fallback={<p role="status">Going back…</p>}>
      <LiveRoot
        events={EVENTS}
        {...(forget !== undefined && { forget })}
        frame={frame}
        prefetchable
        session={ALICE}
        update={update}
        view={view}
      >
        <p data-testid={frame.rootKey}>{`text@${String(frame.revision)}`}</p>
      </LiveRoot>
    </Suspense>
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** The page's shown root's stream says `notice`, of `data`. */
async function noticeSaid(data: unknown): Promise<void> {
  await act(async () => {
    opened[0]?.emit('notice', data);
    await Promise.resolve();
  });
}

/** The page shows `root:shown`, whose stream opened with the user's count, 1. */
async function showing(forget?: () => Promise<unknown>): Promise<void> {
  render(rootAt(SHOWN, vi.fn<ViewFunction>(never), forget));
  await settle();
  await noticeSaid({ notice: { life: LIFE, revision: 5, seq: 1 } });
}

/** A link's prefetch carried `frame`, and the navigation mounts it beside the root shown. */
async function navigated(frame: Frame, view: ViewFunction): Promise<void> {
  await act(async () => {
    render(rootAt(frame, view));
    await Promise.resolve();
  });
  await settle();
}

/** A `view` whose answers the test gives, one for each call, in turn. */
function answering(): {
  readonly view: Mock<ViewFunction>;
  readonly answers: Deferred<Result<ViewAnswer<ReactNode>>>[];
} {
  const answers: Deferred<Result<ViewAnswer<ReactNode>>>[] = [];
  const view = vi.fn<ViewFunction>(async () => {
    const each = deferred<Result<ViewAnswer<ReactNode>>>();
    answers.push(each);
    return each.promise;
  });
  return { answers, view };
}

/** The root at `frame` in the `<Activity>` the router keeps a route in, hidden once it is left. */
function keptRoute(mode: 'hidden' | 'visible', frame: Frame, view: ViewFunction): ReactNode {
  return <Activity mode={mode}>{rootAt(frame, view)}</Activity>;
}

/** Whether `element` is shown: no `<Activity>` hides it, nor anything around it. */
function isShown(element: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node !== null; node = node.parentElement) {
    if (node.style.display === 'none') {
      return false;
    }
  }
  return true;
}

/** The texts the page shows of `root:told`, of each root that shows it. */
function toldTexts(): (string | null)[] {
  return screen
    .queryAllByTestId('root:told')
    .filter((each) => isShown(each))
    .map((each) => each.textContent);
}

/** A draft the reader types into: React's own state, which no store of the page's holds. */
function Draft(): ReactNode {
  const [draft, setDraft] = useState('');
  return (
    <input
      aria-label="draft"
      value={draft}
      onChange={(event) => {
        setDraft(event.target.value);
      }}
    />
  );
}

/** The tree of `root:told` that says `text`, with the reader's draft beside it. */
function withDraft(text: string): ReactNode {
  return (
    <>
      <p data-testid="root:told">{text}</p>
      <Draft />
    </>
  );
}

/** The draft's input, shown or hidden; none once its tree is unmounted. */
function draftInput(): HTMLInputElement | null {
  return screen.queryByLabelText<HTMLInputElement>('draft');
}

/** `root:told` at `frame`, its tree holding the reader's draft, in the router's `<Activity>`. */
function draftRoute(mode: 'hidden' | 'visible', frame: Frame, view: ViewFunction): ReactNode {
  return (
    <Activity mode={mode}>
      <Suspense fallback={<p role="status">Going back…</p>}>
        <LiveRoot
          events={EVENTS}
          frame={frame}
          prefetchable
          session={ALICE}
          update={update}
          view={view}
        >
          {withDraft(`text@${String(frame.revision)}`)}
        </LiveRoot>
      </Suspense>
    </Activity>
  );
}

/**
 * The page shows `root:told` at revision 6 in the router's `<Activity>`, the reader types a draft
 * there, the route is left, and the page reads `notice` of `root:told` changed at 7 (`TOLD`)
 * before the route is shown again.
 */
async function returnedWithDraft(view: ViewFunction): Promise<void> {
  await showing();
  const { rerender } = render(draftRoute('visible', toldAt(6), view));
  await settle();
  fireEvent.change(draftInput() ?? document.body, { target: { value: 'my note' } });
  rerender(draftRoute('hidden', toldAt(6), view));
  await settle();
  await noticeSaid({
    notice: { digest: TOLD, life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
  });
  await act(async () => {
    rerender(draftRoute('visible', toldAt(6), view));
    await Promise.resolve();
  });
}

/** `root:told`'s route, its draft typed, hidden, a notice of `root:told` at 7 read meanwhile. */
async function leftWithNotice(
  view: ViewFunction,
  strict: boolean,
): Promise<(mode: 'hidden' | 'visible') => void> {
  await showing();
  const page = (mode: 'hidden' | 'visible'): ReactNode => {
    const route = draftRoute(mode, toldAt(6), view);
    return strict ? <StrictMode>{route}</StrictMode> : route;
  };
  const { rerender } = render(page('visible'));
  await settle();
  fireEvent.change(draftInput() ?? document.body, { target: { value: 'my note' } });
  rerender(page('hidden'));
  await settle();
  await noticeSaid({
    notice: { digest: TOLD, life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
  });
  return (mode) => {
    rerender(page(mode));
  };
}

/** A notice of `root:told` of count `seq` at `revision`, read by the shown root's stream. */
async function toldOf(seq: number, revision: number): Promise<void> {
  await noticeSaid({
    notice: {
      digest: `digest:${String(revision)}`,
      life: LIFE,
      revision,
      rootKey: 'root:told',
      seq,
    },
  });
}

/** Shows the route `show` renders, in an awaited `act`. */
async function shownAgain(show: (mode: 'hidden' | 'visible') => void): Promise<void> {
  await act(async () => {
    show('visible');
    await Promise.resolve();
  });
}

/** The reader leaves the route again before its first catch-up answer arrives. */
async function answeredWhileHidden(first = answerWithDraft(toldAt(7, TOLD))) {
  const { view: asking, answers } = answering();
  const show = await leftWithNotice(asking, false);
  await shownAgain(show);
  await act(async () => {
    show('hidden');
    await Promise.resolve();
  });
  await settle();
  answers[0]?.resolve(first);
  await settle();
  return { answers, asking, show };
}

/** What the root's `view` answers: `root:told` as it is now, at `frame`, the draft beside it. */
function answerWithDraft(frame: Frame): Result<ViewAnswer<ReactNode>> {
  return {
    ok: true,
    value: { children: withDraft(`now@${String(frame.revision)}`), frame, status: 'rendered' },
  };
}

/** What the root's `view` answers: `root:told` as it is now, at `frame`. */
function answer(frame: Frame): Result<ViewAnswer<ReactNode>> {
  return {
    ok: true,
    value: {
      children: <p data-testid="root:told">{`now@${String(frame.revision)}`}</p>,
      frame,
      status: 'rendered',
    },
  };
}

describe('a notice of a view that changed, in the browser', () => {
  let asked: Deferred<Result<ViewAnswer<ReactNode>>>;
  let view: Mock<ViewFunction>;

  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
    asked = deferred<Result<ViewAnswer<ReactNode>>>();
    view = vi.fn<ViewFunction>(async () => asked.promise);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([
    ['older than told', toldAt(6)],
    ['of the revision told and another digest', toldAt(7)],
  ])(
    'shows nothing of a carried frame %s, and renders the root again first',
    async (_what, frame) => {
      await showing();
      await noticeSaid({
        notice: { digest: TOLD, life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
      });

      await navigated(frame, view);

      expect(view).toHaveBeenCalledExactlyOnceWith({ subscription: frame.subscription, view: {} });
      expect(screen.queryByTestId('root:told')).toBeNull();
      expect(screen.getByRole('status').textContent).toBe('Going back…');

      asked.resolve(answer(toldAt(7, TOLD)));
      await settle();

      expect(screen.queryByTestId('root:told')?.textContent).toBe('now@7');
    },
  );

  it('shows nothing of a carried frame of a root the authority keeps no view of', async () => {
    await showing();
    await noticeSaid({
      notice: { digest: '', life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
    });

    await navigated(toldAt(7), view);

    expect(view).toHaveBeenCalledExactlyOnceWith({
      subscription: toldAt(7).subscription,
      view: {},
    });
    expect(screen.queryByTestId('root:told')).toBeNull();

    asked.resolve(answer(toldAt(8)));
    await settle();

    expect(screen.queryByTestId('root:told')?.textContent).toBe('now@8');
  });

  it('waits on each mount of a root kept no more, until a notice says it is kept again', async () => {
    await showing();
    await noticeSaid({
      notice: { digest: '', life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
    });
    await navigated(toldAt(7), view);
    asked.resolve(answer(toldAt(7, 'digest:now')));
    await settle();
    await settle();

    // Asked once: the answer, asked after the notice, is the freshest the page has of the root.
    expect(toldTexts()).toStrictEqual(['now@7']);
    expect(view).toHaveBeenCalledTimes(1);

    // A copy of what it was rendered again as waits all the same: nothing keeps or follows the
    // root now, and the answer, a render of the view the page shows, settles nothing.
    const again = answering();
    await navigated(toldAt(7, 'digest:now'), again.view);

    expect(again.view).toHaveBeenCalledTimes(1);
    expect(toldTexts()).toStrictEqual(['now@7']);

    // A link prefetched again keeps it again, which the authority tells of its digest.
    await noticeSaid({
      notice: { digest: 'digest:kept', life: LIFE, revision: 7, rootKey: 'root:told', seq: 3 },
    });
    const kept = answering();
    await navigated(toldAt(7, 'digest:kept'), kept.view);

    expect(kept.view).not.toHaveBeenCalled();
    expect(toldTexts()).toStrictEqual(['now@7', 'text@7']);

    await navigated(toldAt(7, 'digest:other'), kept.view);

    expect(kept.view).toHaveBeenCalledTimes(1);
  });

  it('asks once more for an answer of before a notice read while it was asked', async () => {
    const { answers, view: asking } = answering();
    await showing();
    await noticeSaid({
      notice: { digest: 'digest:told:6', life: LIFE, revision: 6, rootKey: 'root:told', seq: 2 },
    });
    await navigated(toldAt(4), asking);

    expect(asking).toHaveBeenCalledTimes(1);

    await noticeSaid({
      notice: { digest: TOLD, life: LIFE, revision: 7, rootKey: 'root:told', seq: 3 },
    });
    answers[0]?.resolve(answer(toldAt(6, 'digest:told:6')));
    await settle();

    expect(toldTexts()).toStrictEqual([]);
    expect(asking).toHaveBeenCalledTimes(2);

    answers[1]?.resolve(answer(toldAt(7, TOLD)));
    await settle();

    expect(toldTexts()).toStrictEqual(['now@7']);
  });

  it('shows the newest answer once it asked again, though another notice came meanwhile', async () => {
    const { answers, view: asking } = answering();
    await showing();
    await noticeSaid({
      notice: { digest: 'digest:told:6', life: LIFE, revision: 6, rootKey: 'root:told', seq: 2 },
    });
    await navigated(toldAt(4), asking);
    await noticeSaid({
      notice: { digest: TOLD, life: LIFE, revision: 7, rootKey: 'root:told', seq: 3 },
    });
    answers[0]?.resolve(answer(toldAt(6, 'digest:told:6')));
    await settle();
    await noticeSaid({
      notice: { digest: 'digest:told:8', life: LIFE, revision: 8, rootKey: 'root:told', seq: 4 },
    });
    answers[1]?.resolve(answer(toldAt(7, TOLD)));
    await settle();

    // Once asked again, the root shows what it has, as a catch-up that fails does: its stream
    // sets it right.
    expect(asking).toHaveBeenCalledTimes(2);
    expect(toldTexts()).toStrictEqual(['now@7']);
  });

  it('shows nothing old of a root its route shows again, a notice of it read meanwhile', async () => {
    const { answers, view: asking } = answering();
    await showing();
    const { rerender } = render(keptRoute('visible', toldAt(6), asking));
    await settle();
    // The route left, which the router keeps in a hidden `<Activity>`.
    rerender(keptRoute('hidden', toldAt(6), asking));
    await settle();
    await noticeSaid({
      notice: { digest: TOLD, life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
    });
    await act(async () => {
      rerender(keptRoute('visible', toldAt(6), asking));
      await Promise.resolve();
    });

    expect(toldTexts()).toStrictEqual([]);
    expect(asking).toHaveBeenCalledExactlyOnceWith({
      subscription: toldAt(6).subscription,
      view: {},
    });

    answers[0]?.resolve(answer(toldAt(7, TOLD)));
    await settle();

    expect(toldTexts()).toStrictEqual(['now@7']);
  });

  it('asks again for a returning root whose catch-up answered before notices its stream dropped', async () => {
    const { answers, view: asking } = answering();
    render(rootAt(SHOWN, vi.fn<ViewFunction>(never)));
    await settle();
    await noticeSaid({ notice: { changed: 0, life: LIFE, revision: 5, seq: 1 } });
    const shown: Frame = { ...toldAt(6), count: { changed: 0, life: LIFE, seq: 1 } };
    const { rerender } = render(keptRoute('visible', shown, asking));
    await settle();
    rerender(keptRoute('hidden', shown, asking));
    await settle();
    // A change of the root, read: shown again, the root's catch-up is in its place.
    await noticeSaid({
      notice: { changed: 1, digest: TOLD, life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
    });
    await act(async () => {
      rerender(keptRoute('visible', shown, asking));
      await Promise.resolve();
    });
    answers[0]?.resolve(answer({ ...toldAt(7, TOLD), count: { changed: 1, life: LIFE, seq: 2 } }));
    await settle();

    expect(toldTexts()).toStrictEqual(['now@7']);

    rerender(keptRoute('hidden', shown, asking));
    await settle();
    // A slow stream dropped `''` of the root and the root kept again: the bare one, `changed` unmoved.
    await noticeSaid({ notice: { changed: 1, life: LIFE, revision: 8, seq: 4 } });
    await act(async () => {
      rerender(keptRoute('visible', shown, asking));
      await Promise.resolve();
    });

    expect(asking).toHaveBeenCalledTimes(2);
    expect(toldTexts()).toStrictEqual([]);

    answers[1]?.resolve(answer({ ...toldAt(8), count: { changed: 1, life: LIFE, seq: 4 } }));
    await settle();

    expect(toldTexts()).toStrictEqual(['now@8']);
  });

  it('shows a root its route shows again as it was, where no notice told of it', async () => {
    const { view: asking } = answering();
    await showing();
    const { rerender } = render(keptRoute('visible', toldAt(6), asking));
    await settle();
    rerender(keptRoute('hidden', toldAt(6), asking));
    await settle();
    await act(async () => {
      rerender(keptRoute('visible', toldAt(6), asking));
      await Promise.resolve();
    });

    expect(toldTexts()).toStrictEqual(['text@6']);
    expect(asking).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a named notice behind the page’s count',
      { digest: 'digest:b7', life: LIFE, revision: 7, rootKey: 'root:told', seq: 3 },
    ],
    ['a bare notice that says a miss', { life: LIFE, revision: 7, seq: 6 }],
  ])('asks again for an answered catch-up no root took, of %s', async (_what, notice) => {
    const { answers, view: asking } = answering();
    await showing();
    await noticeSaid({
      notice: { digest: 'digest:b5', life: LIFE, revision: 5, rootKey: 'root:told', seq: 2 },
    });
    // A navigation to the root, let go of before its catch-up answered.
    const left = render(rootAt(toldAt(4), asking));
    await settle();
    left.unmount();
    await noticeSaid({
      notice: { digest: 'digest:a', life: LIFE, revision: 6, rootKey: 'root:a', seq: 4 },
    });
    await act(async () => {
      answers[0]?.resolve(answer(toldAt(5, 'digest:b5')));
      await Promise.resolve();
    });
    await noticeSaid({ notice });

    await navigated(toldAt(4), asking);

    expect(asking).toHaveBeenCalledTimes(2);
    expect(toldTexts()).toStrictEqual([]);

    answers[1]?.resolve(answer(toldAt(7, 'digest:b7')));
    await settle();

    expect(toldTexts()).toStrictEqual(['now@7']);
  });

  it('asks once for a root its route shows again after a notice of no view of it', async () => {
    const { answers, view: asking } = answering();
    await showing();
    const { rerender } = render(draftRoute('visible', toldAt(7), asking));
    await settle();
    fireEvent.change(draftInput() ?? document.body, { target: { value: 'my note' } });
    rerender(draftRoute('hidden', toldAt(7), asking));
    await settle();
    // The view is let go of as the route is hidden, and another root's stream says so.
    await noticeSaid({
      notice: { digest: '', life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
    });
    await act(async () => {
      rerender(draftRoute('visible', toldAt(7), asking));
      await Promise.resolve();
    });
    answers[0]?.resolve(answerWithDraft(toldAt(7, 'digest:now')));
    for (let turn = 0; turn < 5; turn += 1) {
      await settle();
    }

    // Revealed with its draft after one call, and it stays so: the answer, asked after the notice,
    // is not asked for again, though its revision is the floor's and no digest is the floor's.
    expect(asking).toHaveBeenCalledTimes(1);
    expect(toldTexts()).toStrictEqual(['now@7']);
    expect(draftInput()?.value).toBe('my note');
    expect(isShown(draftInput() ?? document.body)).toBe(true);

    // A later notice of the root has it ask once more, as its route is shown again.
    rerender(draftRoute('hidden', toldAt(7), asking));
    await settle();
    await noticeSaid({
      notice: { digest: 'digest:eight', life: LIFE, revision: 8, rootKey: 'root:told', seq: 3 },
    });
    await act(async () => {
      rerender(draftRoute('visible', toldAt(7), asking));
      await Promise.resolve();
    });
    answers[1]?.resolve(answerWithDraft(toldAt(8, 'digest:eight')));
    for (let turn = 0; turn < 5; turn += 1) {
      await settle();
    }

    expect(asking).toHaveBeenCalledTimes(2);
    expect(toldTexts()).toStrictEqual(['now@8']);
    expect(draftInput()?.value).toBe('my note');
  });

  it('keeps a returning root’s tree mounted, hidden, and its draft with it', async () => {
    const { answers, view: asking } = answering();
    await returnedWithDraft(asking);

    expect(toldTexts()).toStrictEqual([]);
    expect(draftInput()?.value).toBe('my note');
    expect(isShown(draftInput() ?? document.body)).toBe(false);
    expect(asking).toHaveBeenCalledTimes(1);

    answers[0]?.resolve(answerWithDraft(toldAt(7, TOLD)));
    await settle();

    expect(toldTexts()).toStrictEqual(['now@7']);
    expect(draftInput()?.value).toBe('my note');
    expect(isShown(draftInput() ?? document.body)).toBe(true);
  });

  it('shows a returning root’s frame, its draft kept, where its catch-up answers nothing', async () => {
    const { answers, view: asking } = answering();
    await returnedWithDraft(asking);
    // An answer of another root is none of this one's.
    answers[0]?.resolve(answerWithDraft(frameAt(9, {}, { rootKey: 'root:other' })));
    await settle();

    expect(toldTexts()).toStrictEqual(['text@6']);
    expect(draftInput()?.value).toBe('my note');
    expect(isShown(draftInput() ?? document.body)).toBe(true);
  });

  it('unmounts a returning root’s tree as its session ends, as before', async () => {
    const { view: asking } = answering();
    await returnedWithDraft(asking);
    await act(async () => {
      opened.at(-1)?.emit('revoked', { code: 'UNAUTHENTICATED', error: 'The session ended.' });
      await Promise.resolve();
    });
    await settle();

    expect(draftInput()).toBeNull();
  });

  it('asks the catch-up a mount under StrictMode waits on once', async () => {
    const { answers, view: asking } = answering();
    await showing();
    await noticeSaid({
      notice: { digest: TOLD, life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
    });
    await act(async () => {
      render(<StrictMode>{rootAt(toldAt(6), asking)}</StrictMode>);
      await Promise.resolve();
    });
    await settle();
    // Of another root: none of this one's, so the root shows its frame, outdated still.
    answers[0]?.resolve(answer(frameAt(9, {}, { rootKey: 'root:other' })));
    await settle();

    expect(toldTexts()).toStrictEqual(['text@6']);
    expect(asking).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['', false],
    [' under StrictMode', true],
  ])(
    'decides a return once, notices during its second ask notwithstanding%s',
    async (_what, strict) => {
      const { answers, view: asking } = answering();
      const show = await leftWithNotice(asking, strict);
      await shownAgain(show);
      // The first answer comes of before a notice read while it was asked: asked once more, and a
      // notice comes during that ask too.
      await toldOf(3, 8);
      await act(async () => {
        answers[0]?.resolve(answerWithDraft(toldAt(7, TOLD)));
        await Promise.resolve();
      });
      await settle();
      await toldOf(4, 9);
      await act(async () => {
        answers[1]?.resolve(answerWithDraft(toldAt(8, 'digest:8')));
        await Promise.resolve();
      });
      for (let turn = 0; turn < 5; turn += 1) {
        await settle();
      }

      expect(asking).toHaveBeenCalledTimes(2);
      expect(toldTexts()).toStrictEqual(['now@8']);
      expect(draftInput()?.value).toBe('my note');

      // While it is shown, its own stream sets it right: notices ask nothing of it.
      for (let seq = 5; seq < 8; seq += 1) {
        await toldOf(seq, seq + 5);
      }
      await settle();

      expect(asking).toHaveBeenCalledTimes(2);
      expect(toldTexts()).toStrictEqual(['now@8']);
    },
  );

  it.each([
    ['', false],
    [' under StrictMode', true],
  ])(
    'shows the frame of a return whose catch-up timed out, and asks anew on the next%s',
    async (_what, strict) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { view: asking } = answering();
      const show = await leftWithNotice(asking, strict);
      await shownAgain(show);
      await toldOf(3, 8);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      for (let turn = 0; turn < 5; turn += 1) {
        await settle();
      }

      expect(asking).toHaveBeenCalledTimes(1);
      expect(toldTexts()).toStrictEqual(['text@6']);
      expect(draftInput()?.value).toBe('my note');

      // The route left and shown again: a new return, which asks.
      await act(async () => {
        show('hidden');
        await Promise.resolve();
      });
      await settle();
      await shownAgain(show);

      expect(asking).toHaveBeenCalledTimes(2);
    },
  );

  it('bounds a pending decision after a return departs and comes back before settlement', async () => {
    const { answers, view: asking } = answering();
    const show = await leftWithNotice(asking, false);
    await shownAgain(show);
    await toldOf(3, 8);
    await act(async () => {
      answers[0]?.resolve(answerWithDraft(toldAt(7, TOLD)));
      await Promise.resolve();
    });
    await settle();
    await act(async () => {
      show('hidden');
      await Promise.resolve();
    });
    await settle();
    await shownAgain(show);
    await toldOf(4, 9);
    await act(async () => {
      answers[1]?.resolve(answerWithDraft(toldAt(8, 'digest:8')));
      await Promise.resolve();
    });
    await settle();

    expect(asking).toHaveBeenCalledTimes(2);
    expect(toldTexts()).toStrictEqual(['now@8']);
  });

  it('fetches a fresh frame when a notice outdates a catch-up that finished while hidden', async () => {
    const { asking, answers, show } = await answeredWhileHidden();
    await toldOf(3, 8);
    await shownAgain(show);

    expect(asking).toHaveBeenCalledTimes(2);
    expect(toldTexts()).toStrictEqual([]);

    answers[1]?.resolve(answerWithDraft(toldAt(8, 'digest:8')));
    await settle();

    expect(toldTexts()).toStrictEqual(['now@8']);
    expect(draftInput()?.value).toBe('my note');
  });

  it('shows a catch-up that finished while hidden when its frame is still current', async () => {
    const { asking, show } = await answeredWhileHidden();
    await shownAgain(show);

    expect(asking).toHaveBeenCalledTimes(1);
    expect(toldTexts()).toStrictEqual(['now@7']);
    expect(draftInput()?.value).toBe('my note');
  });

  it('asks on a later notice even when the hidden catch-up gave the route no frame', async () => {
    const another = answer(frameAt(9, {}, { rootKey: 'root:other' }));
    const { answers, asking, show } = await answeredWhileHidden(another);
    await toldOf(3, 8);
    await shownAgain(show);

    expect(asking).toHaveBeenCalledTimes(2);
    expect(toldTexts()).toStrictEqual([]);

    answers[1]?.resolve(answerWithDraft(toldAt(8, 'digest:8')));
    await settle();

    expect(toldTexts()).toStrictEqual(['now@8']);
  });

  it('shows a carried frame of the digest told at once', async () => {
    await showing();
    await noticeSaid({
      notice: { digest: TOLD, life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
    });

    await navigated(toldAt(7, TOLD), view);

    expect(view).not.toHaveBeenCalled();
    expect(screen.queryByTestId('root:told')?.textContent).toBe('text@7');
  });

  it('shows a carried frame at once where no notice told of its root', async () => {
    await showing();

    await navigated(toldAt(6), view);

    expect(view).not.toHaveBeenCalled();
    expect(screen.queryByTestId('root:told')?.textContent).toBe('text@6');
  });

  it('has the page call the root’s forget a second after a notice of another root', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const forget = vi.fn(async () => {
      await Promise.resolve();
    });
    await showing(forget);
    await noticeSaid({
      notice: { digest: TOLD, life: LIFE, revision: 7, rootKey: 'root:told', seq: 2 },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(999);
    });

    expect(forget).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(forget).toHaveBeenCalledExactlyOnceWith();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['behind the count of what calls its stream opens with: once, a second on', [0, 0], 1, 1],
    ['behind its stream’s count of every notice alone: not at all', [0, 0], 0, 0],
    ['at the count its stream opens with: not at all', [1, 1], 1, 0],
  ] as const)(
    'has the page call forget of a root mounted with a frame %s',
    async (_what, [seq, changed], opening, calls) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      const forget = vi.fn(async () => {
        await Promise.resolve();
      });
      // The frame the root mounted with seeds the page's count before its stream opens.
      const frame: Frame = { ...SHOWN, count: { changed, life: LIFE, seq } };
      render(rootAt(frame, vi.fn<ViewFunction>(never), forget));
      await settle();
      await noticeSaid({ notice: { changed: opening, life: LIFE, revision: 5, seq: 1 } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      expect(forget).toHaveBeenCalledTimes(calls);
    },
  );

  it('shows nothing of a carried frame made before the count the page’s stream opened with', async () => {
    await showing();
    const carried: Frame = { ...toldAt(6), count: { changed: 0, life: LIFE, seq: 0 } };

    await navigated(carried, view);

    expect(view).toHaveBeenCalledExactlyOnceWith({ subscription: carried.subscription, view: {} });
    expect(screen.queryByTestId('root:told')).toBeNull();

    asked.resolve(answer({ ...toldAt(6), count: { changed: 0, life: LIFE, seq: 1 } }));
    await settle();

    expect(screen.queryByTestId('root:told')?.textContent).toBe('now@6');
  });
});
