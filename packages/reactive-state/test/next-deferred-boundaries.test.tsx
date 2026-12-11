// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactNode, Suspense } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { AUTHORITY_UNAVAILABLE } from '../src/client/index.ts';
import { DeferredPart, type DeferredPartProps } from '../src/next/deferred-part.ts';
import { type Elements, renderTree } from '../src/next/render.ts';
import type { PartsAnswer, Rendered, Result } from '../src/program.ts';
import { BUILD, frameAt } from './support/page.ts';

const ELEMENTS: Elements = {
  actions: {},
  build: BUILD,
  clients: {},
  modules: { 'react#Suspense': Suspense },
};
const FRAME = frameAt(4, {});
const serverPart: (props: DeferredPartProps) => Promise<ReactNode> = DeferredPart;
const UNAVAILABLE: Result<PartsAnswer> = {
  code: AUTHORITY_UNAVAILABLE,
  message: 'gone',
  ok: false,
  status: 503,
};
const FALLBACK: Rendered = {
  children: ['Loading'],
  key: null,
  kind: 'element',
  props: {},
  type: 'p',
};

function boundary(children: readonly Rendered[]): Rendered {
  return {
    children,
    key: null,
    kind: 'module',
    module: 'react',
    name: 'Suspense',
    props: { fallback: FALLBACK },
  };
}

function part(name: string): Rendered {
  return { key: name, kind: 'deferred', part: name };
}

function paragraph(text: string): Rendered {
  return { children: [text], key: null, kind: 'element', props: {}, type: 'p' };
}

function answered(parts: Readonly<Record<string, Rendered>>): Result<PartsAnswer> {
  return { ok: true, value: { frame: FRAME, parts } };
}

/** The server components settled as Flight hands their output to the browser. */
async function flightOf(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) {
    return Promise.all(node.map(async (child: ReactNode) => flightOf(child)));
  }
  if (!isValidElement<{ readonly children?: ReactNode }>(node)) {
    return node;
  }
  if (node.type === DeferredPart) {
    const props = node.props as DeferredPartProps;
    const shown = await serverPart(props);
    return isValidElement(shown) && node.key !== null
      ? cloneElement(shown, { key: node.key })
      : shown;
  }
  const { children } = node.props;
  if (children === undefined) return node;
  const list = Array.isArray(children) ? (children as readonly ReactNode[]) : [children];
  return cloneElement(
    node,
    undefined,
    ...(await Promise.all(list.map(async (child) => flightOf(child)))),
  );
}

function rendered(tree: Rendered, result: Result<PartsAnswer>): ReactNode {
  return renderTree(tree, ELEMENTS, { answer: Promise.resolve(result) });
}

describe('the fallback of a boundary with several deferred parts', () => {
  afterEach(() => {
    cleanup();
  });

  it.each([
    ['the authority is unavailable', UNAVAILABLE],
    ['all parts are absent', answered({})],
  ] as const)('shows its fallback once when %s', async (_what, result) => {
    const tree = rendered(boundary([part('first'), part('second')]), result);
    const shown = render(await flightOf(tree));

    expect(screen.getAllByText('Loading')).toHaveLength(1);

    // React may replay the server component; showing the fallback is not a one-time claim.
    shown.rerender(await flightOf(tree));

    expect(screen.getAllByText('Loading')).toHaveLength(1);
  });

  it('shows every successfully rendered part without its fallback', async () => {
    const tree = rendered(
      boundary([part('first'), part('second')]),
      answered({ first: paragraph('First'), second: paragraph('Second') }),
    );
    render(await flightOf(tree));

    expect(screen.getByText('First')).toBeDefined();
    expect(screen.getByText('Second')).toBeDefined();
    expect(screen.queryByText('Loading')).toBeNull();
  });

  it.each(['first', 'second'])('keeps a fallback for only the missing %s part', async (missing) => {
    const parts: Readonly<Record<string, Rendered>> =
      missing === 'first' ? { second: paragraph('Second') } : { first: paragraph('First') };
    const tree = rendered(boundary([part('first'), part('second')]), answered(parts));
    render(await flightOf(tree));

    expect(screen.getAllByText('Loading')).toHaveLength(1);
    expect(screen.getByText(missing === 'first' ? 'Second' : 'First')).toBeDefined();
  });

  it('keeps separate fallbacks for boundaries sharing the same answer and fallback', async () => {
    const tree = rendered([boundary([part('first')]), boundary([part('second')])], UNAVAILABLE);
    render(await flightOf(tree));

    expect(screen.getAllByText('Loading')).toHaveLength(2);
  });

  it('shares the boundary fallback through deferred lists and fragments', async () => {
    const tree = rendered(
      boundary([[part('first')], { children: [part('second')], key: 'group', kind: 'fragment' }]),
      UNAVAILABLE,
    );
    render(await flightOf(tree));

    expect(screen.getAllByText('Loading')).toHaveLength(1);
  });

  it('replaces the fallback when a later render returns the parts', async () => {
    const tree = boundary([part('first'), part('second')]);
    const initial = rendered(tree, UNAVAILABLE);
    const shown = render(await flightOf(initial));

    expect(screen.getAllByText('Loading')).toHaveLength(1);

    const complete = answered({ first: paragraph('First'), second: paragraph('Second') });
    const recovered = rendered(tree, complete);
    shown.rerender(await flightOf(recovered));

    expect(screen.getByText('First')).toBeDefined();
    expect(screen.getByText('Second')).toBeDefined();
    expect(screen.queryByText('Loading')).toBeNull();
  });
});
