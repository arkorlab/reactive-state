import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { type Elements, renderTree } from '../src/next/render.ts';
import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  PROTOCOL_VERSION,
  type Rendered,
  type RenderedShared,
  type RenderResult,
} from '../src/program.ts';
import { currentUser } from '../src/server/index.ts';
import { over, SETTING_BACK_ENDS } from './support/back-ends.ts';

const BUILD = 'b_shared_prop_order';
const CHILD = 'components/ordered-child';
const ROOT = 'components/private-parent';

/** An ordinary component observes enumeration order after the authority carries its props. */
function Display({ data }: { readonly data: unknown }) {
  const keys = typeof data === 'object' && data !== null ? Object.keys(data).join(',') : '';
  return createElement('p', { 'data-order': keys }, JSON.stringify(data));
}

const ELEMENTS: Elements = {
  actions: {},
  build: BUILD,
  clients: {},
  modules: { 'views/display#default': Display },
};

interface Case {
  readonly name: string;
  readonly data: (changed: boolean) => unknown;
  readonly changed: boolean;
}

/** A carried object can retain a proto-named field without acquiring a custom prototype. */
function nullRecord(changed: boolean): unknown {
  const entries = changed
    ? [
        ['b', 2],
        ['a', 1],
      ]
    : [
        ['a', 1],
        ['b', 2],
      ];
  const value = Object.create(null) as Record<string, unknown>;
  for (const [key, item] of entries) {
    Object.defineProperty(value, String(key), { enumerable: true, value: item });
  }
  Object.defineProperty(value, '__proto__', { enumerable: true, value: 'own data' });
  return value;
}

const CASES: readonly Case[] = [
  {
    name: 'ordinary component sees changed record key order',
    data: (changed) => (changed ? { b: 2, a: 1 } : { a: 1, b: 2 }),
    changed: true,
  },
  {
    name: 'ordinary component sees changed nested array record order',
    data: (changed) => ({ list: [changed ? { b: 2, a: 1 } : { a: 1, b: 2 }] }),
    changed: true,
  },
  {
    name: 'null prototype and proto-named data retain record order',
    data: nullRecord,
    changed: true,
  },
  {
    name: 'changed data values already get a new rendering',
    data: (changed) => ({ a: changed ? 2 : 1, b: 2 }),
    changed: true,
  },
  {
    name: 'fresh objects with the same order keep their rendering',
    data: () => ({ a: 1, b: 2 }),
    changed: false,
  },
  {
    name: 'integer keys keep their native numeric enumeration order',
    data: (changed) => (changed ? { '2': 'b', '1': 'a' } : { '1': 'a', '2': 'b' }),
    changed: false,
  },
  {
    name: 'omitted undefined and carried sparse slots keep their rendering',
    data: (changed) => {
      if (changed) return { list: [undefined, 1], omitted: undefined };
      const list: unknown[] = [];
      list.length = 2;
      list[1] = 1;
      return { list };
    },
    changed: false,
  },
  {
    name: 'arrays and records remain different rendered values',
    data: (changed) => (changed ? [['a', 1]] : { a: 1 }),
    changed: true,
  },
];

/** Each case over each back end: a setting the authority keeps, and one in D1 it follows. */
const ROWS = over(SETTING_BACK_ENDS, CASES);

/** Each shared child inside the authority's ordinary root fragment. */
function sharedIn(tree: Rendered): RenderedShared[] {
  if (typeof tree !== 'object' || tree === null) return [];
  if (Array.isArray(tree)) {
    return (tree as readonly Rendered[]).flatMap((each) => sharedIn(each));
  }
  const node = tree as Exclude<Rendered, readonly Rendered[] | boolean | number | string | null>;
  if (node.kind === 'shared') return [node];
  if (node.kind === 'client' || node.kind === 'deferred') return [];
  return node.children.flatMap((each) => sharedIn(each));
}

function childOf(result: RenderResult): RenderedShared {
  expect(result.status).toBe('rendered');

  const found = sharedIn(result.tree);

  expect(found).toHaveLength(1);

  const [child] = found;
  if (child === undefined) throw new Error('No shared child was rendered.');
  return child;
}

/** The generated cached component takes only child and digest; generation is not an argument. */
function renderedCache(): (child: RenderedShared) => string {
  const html = new Map<string, string>();
  return (child) => {
    const key = JSON.stringify([child.child, child.digest]);
    let kept = html.get(key);
    if (kept === undefined) {
      kept = renderToStaticMarkup(renderTree(child, ELEMENTS));
      html.set(key, kept);
    }
    return kept;
  };
}

describe('observable props in shared-child cache identities', () => {
  it.each(ROWS)('$row.name, of $backEnd.name', async ({ backEnd, row }) => {
    const setting = backEnd.setting();
    const child: ComponentProgram = {
      buildId: BUILD,
      component: CHILD,
      evaluate: async (_props, $) => {
        const changed = await setting.read();
        return $.h(moduleRef('views/display', 'default'), {
          data: row.data(changed === true),
        });
      },
      protocolVersion: PROTOCOL_VERSION,
      shareable: true,
      updaters: {},
      writable: [],
    };
    const parent: ComponentProgram = {
      buildId: BUILD,
      component: ROOT,
      evaluate: async (_props, $) => {
        await currentUser();
        return $.h(componentRef(CHILD), {});
      },
      protocolVersion: PROTOCOL_VERSION,
      updaters: {},
      writable: [],
    };
    const engine = await setting.open({
      buildId: BUILD,
      operations: {
        settings: {
          async change() {
            await setting.change();
          },
        },
      },
      programs: [parent, child],
    });
    const session = (await engine.login('alice')).sessionId;
    const request = { build: BUILD, component: ROOT, props: {} };
    const first = childOf(await engine.render(session, request));
    const cached = renderedCache();
    const before = cached(first);

    await engine.operate(session, {
      args: [],
      build: BUILD,
      module: 'settings',
      name: 'change',
      operationId: 'op:change',
    });

    const next = childOf(await engine.render(session, request));
    const native = renderToStaticMarkup(renderTree(next, ELEMENTS));

    expect(native !== before).toBe(row.changed);
    expect(next.child).toBe(first.child);
    expect(cached(next)).toBe(native);
    expect(next.digest === first.digest).toBe(!row.changed);
    expect(next.generation === first.generation).toBe(!row.changed);
  });
});
