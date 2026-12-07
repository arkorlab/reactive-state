import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { renderSharedChild } from '../src/next/index.ts';
import { type Elements, renderTree } from '../src/next/render.ts';
import { keepSharedTree, keptSharedTree, sharedChildCounts } from '../src/next/shared-children.ts';
import type { Rendered, RenderedShared } from '../src/program.ts';
import { BUILD } from './support/page.ts';

/**
 * What the host keeps of a shared child's tree for the run of the compile's cached component
 * (`shared-children.ts`), on a clock only the tests move: kept from when the render reaches the
 * child's place, however long the components above it took; once it has, let go of past a minute,
 * or past the most kept once older than ten seconds.
 */

const ELEMENTS: Elements = { actions: {}, build: BUILD, clients: {}, modules: {} };

/** How long a tree is kept however many are, how long at most, and the most kept past the first. */
const KEPT = { held: 10_000, minute: 60_000, most: 256 } as const;

/** The rendering every child here is of. */
const DIGEST = 'd_kept';

/** The shared child `child`, keyed by its name, which renders as a paragraph of it. */
function shared(child: string): RenderedShared {
  return {
    child,
    component: 'components/board',
    digest: DIGEST,
    generation: 1,
    key: child,
    kind: 'shared',
    tree: { children: [child], key: null, kind: 'element', props: {}, type: 'p' },
  };
}

/** The compile's cached component where Next.js's cache holds no rendering: its body runs. */
function Run({ child, digest }: { readonly child: string; readonly digest: string }): ReactNode {
  return renderSharedChild(child, digest, ELEMENTS);
}

/** The compile's cached component where Next.js's cache holds the rendering: no body runs. */
function Hit(): ReactNode {
  return null;
}

/** The clock the stash reads (`performance.now()`), which only the tests move, and only on. */
const clock = { now: 0 };

/** Renders the places of `count` shared children named `<prefix><n>`: each one's tree kept. */
function renderPlaces(prefix: string, count: number): void {
  const places = Array.from({ length: count }, (_, index): Rendered =>
    shared(`${prefix}${String(index)}`),
  );
  renderToStaticMarkup(renderTree(places, { ...ELEMENTS, sharedChild: Hit }));
}

describe('the trees the host keeps for shared children’s cached runs', () => {
  beforeEach(() => {
    // Long after the test before: whatever it kept is past a minute.
    clock.now += KEPT.minute * 2;
    vi.spyOn(performance, 'now').mockImplementation(() => clock.now);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['ten seconds, beside the most others kept', KEPT.held, KEPT.most],
    ['a minute, beside one other kept', KEPT.minute, 1],
  ] as const)(
    'keeps a tree for its cached run where what stood above its place took %s',
    (_what, took, others) => {
      const child = `c_waited_${String(took)}`;
      // The root's render: its tree turned into elements, the child's place among them, which
      // React reaches only once the components above it — an async one, awaiting — are done.
      const place = renderTree(shared(child), { ...ELEMENTS, sharedChild: Run });
      clock.now += took + 1;
      // Other requests' renders, meanwhile.
      renderPlaces('c_other_', others);

      expect(renderToStaticMarkup(place)).toBe(`<p>${child}</p>`);
    },
  );

  it('keeps nothing of a child whose place the render never reached, nor counts it', () => {
    const { references } = sharedChildCounts();
    const place = renderTree(shared('c_unreached'), { ...ELEMENTS, sharedChild: Run });

    expect(isValidElement(place)).toBe(true);
    expect(sharedChildCounts().references).toBe(references);
    expect(() => renderSharedChild('c_unreached', DIGEST, ELEMENTS)).toThrow(
      /No tree of the shared child c_unreached /u,
    );
  });

  it('lets go of a tree its cached run took, past ten seconds, beside the most others', () => {
    renderToStaticMarkup(renderTree(shared('c_taken'), { ...ELEMENTS, sharedChild: Run }));
    clock.now += KEPT.held + 1;
    renderPlaces('c_after_', KEPT.most);

    expect(() => renderSharedChild('c_taken', DIGEST, ELEMENTS)).toThrow(
      /No tree of the shared child c_taken /u,
    );
  });

  it('keeps no more than the most, past ten seconds, of the trees the cache spared a run', () => {
    renderPlaces('c_spared_', KEPT.most + 1);
    clock.now += KEPT.held + 1;
    renderPlaces('c_next_', 1);

    expect(() => renderSharedChild('c_spared_1', DIGEST, ELEMENTS)).toThrow(
      /No tree of the shared child c_spared_1 /u,
    );
    expect(renderToStaticMarkup(renderSharedChild('c_spared_2', DIGEST, ELEMENTS))).toBe(
      '<p>c_spared_2</p>',
    );
  });

  it('lets go of a tree past a minute, however few are kept', () => {
    renderPlaces('c_old_', 1);
    clock.now += KEPT.minute + 1;
    renderPlaces('c_new_', 1);

    expect(() => renderSharedChild('c_old_0', DIGEST, ELEMENTS)).toThrow(
      /No tree of the shared child c_old_0 /u,
    );
  });
});

describe('the kept tree of a shared child', () => {
  it('expires after a minute, even when nothing else was kept', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    keepSharedTree('child', 'digest', 'shared contents');

    vi.advanceTimersByTime(60_000);

    expect(keptSharedTree('child', 'digest')).toBe('shared contents');

    vi.advanceTimersByTime(1);

    expect(() => keptSharedTree('child', 'digest')).toThrow('No tree of the shared child');
  });
});
