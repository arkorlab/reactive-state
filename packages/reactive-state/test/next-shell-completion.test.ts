import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { AuthorityClient } from '../src/client/index.ts';
import type * as Authority from '../src/next/authority.ts';
import type { Elements, ShellOuterProps } from '../src/next/render.ts';
import { renderShellRoot } from '../src/next/shell-root.ts';
import { PartResync } from '../src/react/part-frame.tsx';

/**
 * A visitor's resume of a shell, as its page renders the root (`renderShellRoot`): what completes
 * the shell's frame beside the tree (`completion`) and each hole, of the authority's answer. Of an
 * answer the holes throw for — the route's error boundary, or one of the page's around a hole, shows
 * it — the route renders the root again beside the tree: where the page shows no hole, the shell is
 * not left at its frame. The request the Function was invoked with, a resume's, and the authority
 * are stood in for.
 */

const hoisted = vi.hoisted(() => {
  const held: { answer?: unknown } = {};
  return held;
});

/** A resume's token, as the platform hands it: the shell's claims, and a signature never read here. */
const TOKEN = vi.hoisted(() => {
  const claims = { capture: 'capture:1', epoch: 1, generation: 1, parts: ['workspace'], view: 'v' };
  const encoded = btoa(JSON.stringify(claims))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
  return `${encoded}.signature`;
});

vi.mock(import('next/server'), () => ({ connection: () => Promise.resolve() }));
vi.mock(import('../src/next/invocation.ts'), () => {
  return {
    // A visitor's resume: no capture, the token the edge handed the Function.
    invokedForCapture: () => false,
    invokedWith: (name: string) => (name === 'x-arkor-gate-resume' ? TOKEN : undefined),
  };
});
vi.mock(import('../src/next/authority.ts'), async (importOriginal) => {
  return {
    ...(await importOriginal<typeof Authority>()),
    authority: () => {
      return {
        shellResume: () => Promise.resolve(hoisted.answer),
      } as unknown as AuthorityClient;
    },
    requestSession: () => Promise.resolve({ kind: 'anonymous' } as never),
    sessionName: () => Promise.resolve('alice'),
  };
});

/** The compile's cached component of the shell, which the test reads the props of. */
function Outer(): ReactNode {
  return null;
}

const ELEMENTS: Elements = {
  actions: {},
  build: 'b_site',
  clients: {},
  modules: {},
  shellOuter: Outer,
};

/** An element's server component, run as React runs it. */
async function run(node: ReactNode): Promise<ReactNode> {
  if (!isValidElement(node) || typeof node.type !== 'function') {
    throw new TypeError('Not a component element.');
  }
  const component = node.type as (props: unknown) => Promise<ReactNode>;
  return component(node.props);
}

/** The props the visitor's resume renders the shell's cached component with. */
function resumedProps(): ShellOuterProps {
  const element = renderShellRoot({
    elements: ELEMENTS,
    props: { projectId: 'p1' },
    route: '/hubs/[projectId]',
  });
  if (!isValidElement(element)) {
    throw new TypeError('No shell was rendered.');
  }
  return (element as ReactElement<ShellOuterProps>).props;
}

describe('a visitor’s resume of a shell the authority answers with a failure', () => {
  it('has the route render the root again beside the tree, and leaves the failure to the holes', async () => {
    hoisted.answer = { code: 'GUARD_FAILED', message: 'The guard failed.', ok: false, status: 500 };
    const { completion, holes } = resumedProps();
    const completed = await run(completion);

    expect(isValidElement(completed) && completed.type).toBe(PartResync);
    await expect(run(holes['workspace'])).rejects.toThrow('GUARD_FAILED');
  });
});
