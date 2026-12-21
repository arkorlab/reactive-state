import { describe, expect, it } from 'vitest';

import { renderingDigest } from '../src/authority/rendering-digest.ts';
import type { ClientPart, Json, Rendered, RenderedSite } from '../src/program.ts';

/** A shared child as a rendering holds one, of `tree`, under `digest`. */
function shared(tree: Rendered, digest = 'v1'): Rendered {
  return {
    child: 'document',
    component: 'components/board-contents',
    digest,
    generation: 1,
    key: null,
    kind: 'shared',
    tree,
  };
}

/** Data shaped as a shared child is, holding `tree`: what a prop computed of the database may be. */
function lookalike(tree: string): Json {
  return { child: 'document', digest: 'v1', generation: 1, kind: 'shared', tree };
}

/** A client part of `props`, and of what `part` gives it besides. */
function client(
  props: Readonly<Record<string, Json>>,
  part: Partial<Pick<ClientPart, 'sites' | 'slots' | 'states'>> = {},
): Rendered {
  const { sites, slots = {}, states = {} } = part;
  return {
    component: 'components/row.client',
    key: null,
    kind: 'client',
    part: { props, slots, states, ...(sites !== undefined && { instance: 'i1', sites }) },
  };
}

/** A client part of one site, `site`. */
function sited(site: RenderedSite): Rendered {
  return client({}, { sites: { s1: site } });
}

/** An element of the browser's own, of `props` and `children`. */
function element(props: Readonly<Record<string, Json>>, children: readonly Rendered[]): Rendered {
  return { children, key: null, kind: 'element', props, type: 'section' };
}

describe('renderingDigest', () => {
  it.each([
    {
      how: 'a client part’s props',
      of: (tree: string) => client({ data: lookalike(tree) }),
    },
    {
      how: 'a client part’s states',
      of: (tree: string) => client({}, { states: { picked: { value: lookalike(tree) } } }),
    },
    {
      how: 'an element’s props',
      of: (tree: string) => element({ 'data-board': lookalike(tree) }, []),
    },
    {
      how: 'a site’s inputs',
      of: (tree: string) => sited({ content: 'x', inputs: { q: lookalike(tree) } }),
    },
    {
      how: 'an item of a list site',
      of: (tree: string) =>
        sited({ inputs: {}, items: [{ content: 'x', item: lookalike(tree), key: 'k' }] }),
    },
    {
      how: 'data within a client part’s props, in a list',
      of: (tree: string) => client({ rows: [{ nested: lookalike(tree) }] }),
    },
  ])('writes whole data shaped as a shared child in $how', ({ of }) => {
    expect(renderingDigest(of('first'))).not.toBe(renderingDigest(of('second')));
  });

  it.each([
    { how: 'the rendering itself', of: (child: Rendered) => child },
    { how: 'an element’s children', of: (child: Rendered) => element({}, ['a', child]) },
    {
      how: 'a client part’s slots',
      of: (child: Rendered) => client({}, { slots: { board: child } }),
    },
    { how: 'a site’s content', of: (child: Rendered) => sited({ content: child, inputs: {} }) },
    {
      how: 'an item of a list site',
      of: (child: Rendered) =>
        sited({ inputs: {}, items: [{ content: child, item: 1, key: 'k' }] }),
    },
  ])('writes a shared child in $how by its own digest', ({ of }) => {
    const digestOf = (tree: string, digest?: string): string => {
      const rendering = of(shared(tree, digest));
      return renderingDigest(rendering);
    };

    expect(digestOf('first')).toBe(digestOf('second'));
    expect(digestOf('first')).not.toBe(digestOf('first', 'v2'));
  });

  it('tells a change of order alone', () => {
    const listed = [element({}, ['a', 'b']), element({}, ['b', 'a'])].map((each) =>
      renderingDigest(each),
    );
    const keyed = [client({ a: 1, b: 2 }), client({ b: 2, a: 1 })].map((each) =>
      renderingDigest(each),
    );

    expect(listed[0]).not.toBe(listed[1]);
    expect(keyed[0]).not.toBe(keyed[1]);
  });
});
