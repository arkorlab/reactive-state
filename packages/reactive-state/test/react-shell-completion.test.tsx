// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthorityClient } from '../src/client/index.ts';
import type * as Authority from '../src/next/authority.ts';
import type { Elements } from '../src/next/render.ts';
import { renderShellOuter } from '../src/next/shell-root.ts';
import type { FieldReceipt, Frame, Rendered, Result } from '../src/program.ts';
import { PartDenied, PartFrame, PartResync } from '../src/react/part-frame.tsx';
import { resetPage } from '../src/runtime/page.ts';
import type { ViewAnswer } from '../src/runtime/view.ts';
import { BUILD, FakeEventSource, forgetSources, frameAt, opened } from './support/page.ts';

/**
 * A shell's root as its cached component renders it (`renderShellOuter`), resumed for a visitor
 * whose page never shows the shell's hole before its part comes — the hole a tab not shown holds,
 * say: the visitor's resume completes the shell's frame all the same, beside the tree
 * (`completion`), as the parts' answer of a root of a session's own does; and it has the root
 * rendered again, or hidden, as the hole would have. The authority and the request the Function
 * was invoked with, a capture's, are stood in for.
 */

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));

vi.mock(import('next/navigation'), () => ({ useRouter: () => router as never }));
vi.mock(import('../src/next/invocation.ts'), () => {
  return {
    // A capture's request, of the token the authority asked with.
    invokedForCapture: () => true,
    invokedWith: () => 'capture.token',
  };
});

/** The revision the shell and its parts are at. */
const REVISION = 4;
const SHELL_VIEW = 'view:hub:p1';

/** The shell's frame, as the authority renders it: every visitor's, its parts still to come. */
function shellFrame(): Frame {
  return {
    ...frameAt(REVISION, {}, { rootKey: 'root:hub:p1:shared', subscription: '' }),
    deferred: true,
    shell: SHELL_VIEW,
  };
}

/** The frame Alice's resume completes the shell with: of their session's root, of the shell. */
function aliceFrame(): Frame {
  return { ...frameAt(REVISION, {}, { rootKey: 'root:hub:p1:alice' }), shell: SHELL_VIEW };
}

/** The board, every visitor's, and the workspace each visitor's, a part to come. */
const TREE: Rendered = ['the board', { key: null, kind: 'deferred', part: 'workspace' }];

vi.mock(import('../src/next/authority.ts'), async (importOriginal) => {
  return {
    ...(await importOriginal<typeof Authority>()),
    authority: () => {
      return {
        renderShared: () => {
          return Promise.resolve({
            ok: true,
            value: { kind: 'shared', result: { frame: shellFrame(), tree: TREE } },
          });
        },
      } as unknown as AuthorityClient;
    },
  };
});

const ELEMENTS: Elements = { actions: {}, build: BUILD, clients: {}, modules: {} };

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

/** What renders nothing of what it is handed: a tab not shown, say. */
const Hidden: ComponentType<{ readonly children?: ReactNode }> = () => null;

/** The subscriptions of the streams the page holds open. */
function following(): readonly (string | null)[] {
  return opened.filter((source) => !source.closed).map((source) => source.subscription);
}

/**
 * The shell, as its cached component renders it, with what completes it (`completion`) — what the
 * visitor's resume renders there — its hole in a tab not shown, which never shows the part.
 */
async function shellWith(completion: ReactNode): Promise<ReactNode> {
  type Update = (input: unknown) => Promise<Result<FieldReceipt>>;
  type ViewFunction = (input: unknown) => Promise<Result<ViewAnswer<ReactNode>>>;
  return renderShellOuter(
    {
      build: BUILD,
      capture: 'capture:1',
      epoch: 1,
      generation: 1,
      props: { projectId: 'p1' },
      route: '/hubs/[projectId]',
      shell: SHELL_VIEW,
    },
    {
      completion,
      holes: {
        workspace: (
          <Hidden>
            <PartFrame frame={aliceFrame()} session="alice">
              <p>alice’s workspace</p>
            </PartFrame>
          </Hidden>
        ),
      },
    },
    { elements: ELEMENTS, update: vi.fn<Update>(never), view: vi.fn<ViewFunction>(never) },
  );
}

describe('a shell whose hole the page never shows', () => {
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

  it('follows nothing while nothing completes the shell’s frame, every visitor’s', async () => {
    render(await shellWith(null));
    await settle();

    expect(screen.getByText('the board')).toBeDefined();
    expect(following()).toStrictEqual([]);
  });

  it('follows the visitor’s session once the resume completes the shell beside the tree', async () => {
    render(await shellWith(<PartFrame frame={aliceFrame()} session="alice" />));
    await settle();

    expect(screen.getByText('the board')).toBeDefined();
    expect(screen.queryByText('alice’s workspace')).toBeNull();
    expect(following()).toStrictEqual([aliceFrame().subscription]);
  });

  it('has the route render the root again where the resume found the shell no more current', async () => {
    render(await shellWith(<PartResync />));
    await settle();

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('hides the board where the visitor may see the root no more', async () => {
    render(await shellWith(<PartDenied />));
    await settle();

    expect(screen.queryByText('the board')).toBeNull();
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});
