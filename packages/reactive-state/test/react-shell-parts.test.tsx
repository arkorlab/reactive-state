// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, Suspense, useEffect, useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ownPart } from '../src/next/own-parts.ts';
import { type Elements, renderPart, renderTree } from '../src/next/render.ts';
import type { FieldReceipt, Frame, Rendered, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { PartDenied, PartFrame } from '../src/react/part-frame.tsx';
import { page, resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { BUILD, FakeEventSource, forgetSources, frameAt } from './support/page.ts';

/**
 * A shell's part as the visitor's resume renders it — in the hole the shell left, inside the frame
 * of the visitor's session — and then as a render of the root for the same visitor renders it, a
 * view after a commit, the route's render: React finds the same element there, and the part keeps
 * what it holds of its own, a draft.
 */

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));

vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;

/** The revision the shell and the visitor's part are at. */
const REVISION = 4;
const SHELL_VIEW = 'view:hub:p1';
const ALICE = 'alice';
const EVENTS = '/api/reactive-state/events';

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

/** What the noted draft held as each of its effects ran. */
const effected = vi.fn<(text: string) => void>();

/** A part's own draft whose effects tell what it holds, each render's. */
function NotedDraft(): ReactNode {
  const [text, setText] = useState('');
  useLayoutEffect(() => {
    effected(text);
  });
  useEffect(() => {
    effected(text);
  });
  return (
    <input
      aria-label="noted"
      value={text}
      onChange={(event) => {
        setText(event.currentTarget.value);
      }}
    />
  );
}

/** Each mount of the counted component. */
const mounted = vi.fn<() => void>();

/** What the shell shows around its hole, which tells each time it is mounted. */
function Counted(): ReactNode {
  useEffect(() => {
    mounted();
  }, []);
  return <h2>Yours</h2>;
}

const ELEMENTS: Elements = {
  actions: {},
  build: BUILD,
  clients: {
    'components/counted': Counted,
    'components/draft': Draft,
    'components/noted': NotedDraft,
  },
  modules: { 'react#Suspense': Suspense },
};

/** The visitor's part: a component's own fragment, holding a part with a draft. */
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

/** A component's own fragment, holding a part with a draft whose effects tell what it holds. */
const NOTED_PART: Rendered = {
  children: [
    {
      component: 'components/noted',
      key: null,
      kind: 'client',
      part: { props: {}, slots: {}, states: {} },
    },
  ],
  key: null,
  kind: 'fragment',
};

/** A shared child, every visitor's, holding a draft of its own. */
const SHARED_PART: Rendered = {
  child: 'child:board',
  component: 'components/board',
  digest: 'digest:board',
  generation: 1,
  key: null,
  kind: 'shared',
  tree: DRAFT_PART,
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

/** The shell's frame: every visitor's, its part still to come. */
function shellFrame(): Frame {
  return {
    ...frameAt(REVISION, {}, { rootKey: 'root:hub:p1:shared', subscription: '' }),
    deferred: true,
    shell: SHELL_VIEW,
  };
}

/** A frame of `visitor`'s root at `revision`, of the shell. */
function visitorFrame(visitor: string, revision: number): Frame {
  return { ...frameAt(revision, {}, { rootKey: `root:hub:p1:${visitor}` }), shell: SHELL_VIEW };
}

/** A frame of Alice's root at `revision`, of the shell. */
function aliceFrame(revision: number): Frame {
  return visitorFrame(ALICE, revision);
}

const update = vi.fn<Update>(never);
const view = vi.fn<ViewFunction>(never);

/**
 * The shell resumed for `visitor`: their `part` in the hole the shell left of the boundary, framed as
 * the visitor's resume frames it (`ShellPart`) — of `around`, the shell's tree around the hole.
 */
function resumed(
  visitor = ALICE,
  part = DRAFT_PART,
  around: (hole: Rendered) => Rendered = (hole) => hole,
): ReactNode {
  const hole = (
    <PartFrame frame={visitorFrame(visitor, REVISION)} own={ownPart(part)} session={visitor}>
      {renderPart(part, ELEMENTS)}
    </PartFrame>
  );
  const deferred: Rendered = { key: null, kind: 'deferred', part: 'part1' };
  return (
    <LiveRoot events={EVENTS} frame={shellFrame()} session="" update={update} view={view}>
      {renderTree(boundary(around(deferred)), ELEMENTS, undefined, { part1: hole })}
    </LiveRoot>
  );
}

/** The root rendered again for Alice, whole, at a newer revision: `part` where the hole was. */
function renderedAgain(part = DRAFT_PART): ReactNode {
  return (
    <LiveRoot
      events={EVENTS}
      frame={aliceFrame(REVISION + 1)}
      session={ALICE}
      update={update}
      view={view}
    >
      {renderTree(boundary(part), ELEMENTS)}
    </LiveRoot>
  );
}

/** The shell's tree around a hole: a fragment, what it shows beside the hole, and the hole. */
function besideCounted(hole: Rendered): Rendered {
  const counted: Rendered = {
    component: 'components/counted',
    key: null,
    kind: 'client',
    part: { props: {}, slots: {}, states: {} },
  };
  return { children: [counted, hole], key: null, kind: 'fragment' };
}

function draft(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>('draft');
}

describe('a shell’s part, the root rendered again for the same visitor', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
    router.refresh.mockClear();
    view.mockClear();
  });

  it('renders another visitor’s part anew, nothing of the first’s held for a render', async () => {
    const { rerender } = render(resumed(ALICE, NOTED_PART));
    await settle();
    fireEvent.change(screen.getByLabelText('noted'), { target: { value: 'Alice’s draft' } });
    effected.mockClear();

    rerender(resumed('bob', NOTED_PART));
    await settle();

    expect(effected).not.toHaveBeenCalledWith('Alice’s draft');
    expect(screen.getByLabelText<HTMLInputElement>('noted').value).toBe('');
  });

  it('renders a shared child of another visitor’s part anew, nothing of the first’s held', async () => {
    const shared: Rendered = { ...SHARED_PART, tree: NOTED_PART };
    const { rerender } = render(resumed(ALICE, shared));
    await settle();
    fireEvent.change(screen.getByLabelText('noted'), { target: { value: 'Alice’s draft' } });
    effected.mockClear();

    rerender(resumed('bob', shared));
    await settle();

    expect(effected).not.toHaveBeenCalledWith('Alice’s draft');
    expect(screen.getByLabelText<HTMLInputElement>('noted').value).toBe('');
  });

  it('keeps what the part holds of its own', async () => {
    const { rerender } = render(resumed());
    await settle();
    fireEvent.change(draft(), { target: { value: 'Alice’s draft' } });

    rerender(renderedAgain());
    await settle();

    expect(draft().value).toBe('Alice’s draft');
  });

  it('keeps what a shared child the shell resumed holds of its own', async () => {
    const { rerender } = render(resumed(ALICE, SHARED_PART));
    await settle();
    fireEvent.change(draft(), { target: { value: 'Alice’s draft' } });

    rerender(renderedAgain(SHARED_PART));
    await settle();

    expect(draft().value).toBe('Alice’s draft');
  });

  it('renders nothing of the shell anew as the visitor’s part completes it', async () => {
    mounted.mockClear();
    const { rerender } = render(resumed(ALICE, DRAFT_PART, besideCounted));
    await settle();
    fireEvent.change(draft(), { target: { value: 'Alice’s draft' } });

    rerender(resumed(ALICE, DRAFT_PART, besideCounted));
    await settle();

    expect(mounted).toHaveBeenCalledTimes(1);
    expect(draft().value).toBe('Alice’s draft');
  });
});

describe('a shell a render the route lets go of came with', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
    router.refresh.mockClear();
    view.mockClear();
  });

  it('lets what completes it go with it, the shell shown kept', async () => {
    const newer: Frame = { ...shellFrame(), revision: REVISION + 1 };
    const { rerender } = render(
      <LiveRoot events={EVENTS} frame={newer} session="" update={update} view={view}>
        <p>the newer board</p>
      </LiveRoot>,
    );
    await settle();

    // An older render of the same root, which the root lets go of, and what it completed it with.
    rerender(
      <LiveRoot
        completion={<PartDenied />}
        events={EVENTS}
        frame={shellFrame()}
        session=""
        update={update}
        view={view}
      >
        <p>the older board</p>
      </LiveRoot>,
    );
    await settle();

    expect(screen.getByText('the newer board')).toBeDefined();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('keeps the shell shown hidden where what completes it denied it', async () => {
    const newer: Frame = { ...shellFrame(), revision: REVISION + 1 };
    const { rerender } = render(
      <LiveRoot
        completion={<PartDenied />}
        events={EVENTS}
        frame={newer}
        session=""
        update={update}
        view={view}
      >
        <p>the newer board</p>
      </LiveRoot>,
    );
    await settle();

    expect(screen.queryByText('the newer board')).toBeNull();

    // An older render of the same root, which the root lets go of, completed by nothing.
    rerender(
      <LiveRoot events={EVENTS} frame={shellFrame()} session="" update={update} view={view}>
        <p>the older board</p>
      </LiveRoot>,
    );
    await settle();

    expect(screen.queryByText('the newer board')).toBeNull();
    expect(screen.queryByText('the older board')).toBeNull();
  });
});

describe('a shell shown again before its part comes', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
    router.refresh.mockClear();
    view.mockClear();
  });

  it('keeps the writes the page holds of the visitor, whose session it does not know yet', async () => {
    const first = render(
      <LiveRoot
        events={EVENTS}
        frame={aliceFrame(REVISION)}
        session={ALICE}
        update={update}
        view={view}
      >
        <p>Alice’s root</p>
      </LiveRoot>,
    );
    await settle();
    // A setter's write the authority has not answered yet.
    act(() => {
      page().store.set({
        binding: 'binding:note',
        field: 'notes:n1:text',
        send: never,
        session: ALICE,
        updaterId: 'u_set_text',
        value: 'Draft',
      });
    });
    first.unmount();

    // The page the browser kept of the shell, gone back to: every visitor's, its part to come.
    render(
      <LiveRoot events={EVENTS} frame={shellFrame()} session="" update={update} view={view}>
        <p>the board</p>
      </LiveRoot>,
    );
    await settle();

    expect(page().store.getStatus().pending).toBe(1);
  });

  it('renders the root again at once by the subscription its part brings, older than what the page saw', async () => {
    // A revision a commit or another root showed the page since the browser kept the shell.
    page().saw(REVISION + 1);
    render(resumed());
    await drained();

    expect(view).toHaveBeenCalledWith(
      expect.objectContaining({ subscription: aliceFrame(REVISION).subscription }),
    );
  });
});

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
