// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldReceipt, Frame, Result } from '../src/program.ts';
import { LiveRoot } from '../src/react/index.tsx';
import { PartFrame } from '../src/react/part-frame.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { FakeEventSource, forgetSources, frameAt } from './support/page.ts';

/**
 * A shell's root, every visitor's, rendered by the route for one visitor and then another — a
 * sign-in, a sign-out, another account — the same cached shell each time, its part rendered for
 * each: what the page held of its own for the first is never the next one's, as a root rendered for
 * a session of its own is rendered anew for another (`LiveRoot`). The same visitor's renders, and
 * the first part that completes the shell, keep it.
 */

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));

vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));

type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;

/** The revision the shell and its parts are at. */
const REVISION = 4;
const SHELL_VIEW = 'view:hub:p1';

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
    ...frameAt(REVISION, {}, { rootKey: 'root:hub:p1:shared', subscription: '' }),
    deferred: true,
    shell: SHELL_VIEW,
  };
}

/** The frame a visitor's part completes the shell with: of their session's root, of the shell. */
function partFrame(visitor: string): Frame {
  return { ...frameAt(REVISION, {}, { rootKey: `root:hub:p1:${visitor}` }), shell: SHELL_VIEW };
}

/** How many times the board's client part was mounted. */
const mounts = vi.fn<() => void>();

/** A client part of the board, every visitor's, holding a draft of its own. */
function Draft(): ReactNode {
  const [text, setText] = useState('');
  useEffect(() => {
    mounts();
  }, []);
  return (
    <input
      aria-label="draft"
      onChange={(event) => {
        setText(event.target.value);
      }}
      value={text}
    />
  );
}

const view = vi.fn<ViewFunction>(never);
const update = vi.fn<Update>(never);

/** The shell as the route renders it for `visitor`: the board, and the visitor's part. */
function shellFor(visitor: string): ReactNode {
  return (
    <LiveRoot
      events="/api/reactive-state/events"
      frame={shellFrame()}
      session=""
      update={update}
      view={view}
    >
      <Draft />
      <PartFrame frame={partFrame(visitor)} session={visitor}>
        <p>{`${visitor}’s note`}</p>
      </PartFrame>
    </LiveRoot>
  );
}

/**
 * The root as the route renders it for `visitor` itself, past the shell — a refresh, an action's
 * answer, the router's payload — a session's own, `''` of a visitor of none, as the host names it.
 */
function rootFor(visitor: string): ReactNode {
  return (
    <LiveRoot
      events="/api/reactive-state/events"
      frame={frameAt(REVISION + 1, {}, { rootKey: `root:hub:p1:${visitor}` })}
      session={visitor}
      update={update}
      view={view}
    >
      <Draft />
      <p>{`${visitor}’s own render`}</p>
    </LiveRoot>
  );
}

function draft(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>('draft');
}

describe('a shell rendered for one visitor, then another', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    resetPage();
    forgetSources();
    vi.unstubAllGlobals();
    router.refresh.mockClear();
    mounts.mockClear();
  });

  it('keeps the board as the first visitor’s part completes it', async () => {
    render(shellFor('alice'));
    await settle();

    expect(screen.getByText('alice’s note')).toBeDefined();
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('keeps what the board holds across the same visitor’s renders', async () => {
    const { rerender } = render(shellFor('alice'));
    await settle();
    fireEvent.change(draft(), { target: { value: 'Alice’s draft' } });

    rerender(shellFor('alice'));
    await settle();

    expect(draft().value).toBe('Alice’s draft');
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('renders the board anew for another visitor’s part', async () => {
    const { rerender } = render(shellFor('alice'));
    await settle();
    fireEvent.change(draft(), { target: { value: 'Alice’s draft' } });

    rerender(shellFor('bob'));
    await settle();

    expect(screen.getByText('bob’s note')).toBeDefined();
    expect(draft().value).toBe('');
  });

  it('keeps what the board holds as the route renders the root for the same visitor', async () => {
    const { rerender } = render(shellFor('alice'));
    await settle();
    fireEvent.change(draft(), { target: { value: 'Alice’s draft' } });

    rerender(rootFor('alice'));
    await settle();

    expect(screen.getByText('alice’s own render')).toBeDefined();
    expect(draft().value).toBe('Alice’s draft');
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('renders the board anew as the route renders the root for a visitor of no session', async () => {
    const { rerender } = render(shellFor('alice'));
    await settle();
    fireEvent.change(draft(), { target: { value: 'Alice’s draft' } });

    rerender(rootFor(''));
    await settle();

    expect(screen.getByText('’s own render')).toBeDefined();
    expect(draft().value).toBe('');
  });

  it('renders the root anew for another visitor as the route renders it for each', async () => {
    const { rerender } = render(rootFor('alice'));
    await settle();
    fireEvent.change(draft(), { target: { value: 'Alice’s draft' } });

    rerender(rootFor('bob'));
    await settle();

    expect(draft().value).toBe('');
  });

  it('renders the board anew for a visitor of no session after one of a session', async () => {
    const { rerender } = render(shellFor('alice'));
    await settle();
    fireEvent.change(draft(), { target: { value: 'Alice’s draft' } });

    rerender(shellFor(''));
    await settle();

    expect(draft().value).toBe('');
  });
});
