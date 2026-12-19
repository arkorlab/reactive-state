import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { AuthorityClient } from '../src/client/index.ts';
import type * as Authority from '../src/next/authority.ts';
import type { Elements, ShellOuterProps } from '../src/next/render.ts';
import { renderShellRoot } from '../src/next/shell-root.ts';

/**
 * A visitor's resume of a shell of two parts, for an application that reads its own sessions
 * (`SessionSource`), which answers a session object of its own each time it is read: the authority
 * is asked to resume once in the request, the holes and what completes the frame all of one answer.
 * React's `cache` is stood in for as it keys a request's calls — each argument, an object by its
 * identity — as are the request the Function was invoked with and the authority.
 */

const hoisted = vi.hoisted(() => ({ resumes: 0 }));

/** A resume's token, as the platform hands it: the shell's claims, and a signature never read here. */
const TOKEN = vi.hoisted(() => {
  const claims = {
    capture: 'capture:1',
    epoch: 1,
    generation: 1,
    parts: ['note', 'workspace'],
    view: 'v',
  };
  const encoded = btoa(JSON.stringify(claims))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
  return `${encoded}.signature`;
});

vi.mock(import('react'), async (importOriginal) => {
  const actual = await importOriginal();
  // One request's cache: what a call answered, by its arguments, each compared as React compares it.
  const cache = <Args extends unknown[], Answer>(
    fn: (...args: Args) => Answer,
  ): ((...args: Args) => Answer) => {
    const kept: { readonly args: Args; readonly answer: Answer }[] = [];
    return (...args: Args): Answer => {
      const found = kept.find((each) => {
        return (
          each.args.length === args.length && each.args.every((arg, at) => Object.is(arg, args[at]))
        );
      });
      if (found !== undefined) {
        return found.answer;
      }
      const answer = fn(...args);
      kept.push({ answer, args });
      return answer;
    };
  };
  return { ...actual, cache } as typeof actual;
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
        shellResume: () => {
          hoisted.resumes += 1;
          return Promise.resolve({ ok: true, value: { kind: 'moved' } });
        },
      } as unknown as AuthorityClient;
    },
    // The application's session, a new object each time it is read, as an asserted session is.
    requestSession: () => Promise.resolve({ id: 'k1', user: 'alice' } as never),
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

describe('a visitor’s resume of a shell of an application’s own sessions', () => {
  it('asks the authority once, however many holes the shell has', async () => {
    const { completion, holes } = resumedProps();

    await Promise.all([run(completion), run(holes['note']), run(holes['workspace'])]);

    expect(hoisted.resumes).toBe(1);
  });
});
