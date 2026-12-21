import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { type Elements, renderTree } from '../src/next/render.ts';
import { type ComponentProgram, moduleRef, PROTOCOL_VERSION } from '../src/program.ts';
import {
  GENERATION_HEADER,
  type RouteRegistration,
  type SharedRenderAnswer,
} from '../src/routing.ts';
import { over, SETTING_BACK_ENDS } from './support/back-ends.ts';
import { nextPageParam } from './support/next-page.ts';
import { bodyOf, follow, headerOf, quiet } from './support/shared-fixture.ts';

const BUILD = 'b_shared_view_prop_order';
const ROOT = 'components/ordered-page';
const ROUTE: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'order/[id]/page.tsx',
  params: ['id'],
  props: { id: 'id' },
  root: ROOT,
  route: '/order/[id]',
  shared: true,
};
const REQUEST = { build: BUILD, props: { id: 'one' }, route: ROUTE.route };

/** An ordinary component observes the carried prop as the site's real renderer does. */
function Display({ data }: { readonly data: unknown }) {
  const order = typeof data === 'object' && data !== null ? Object.keys(data).join(',') : '';
  return createElement('p', { 'data-order': order }, JSON.stringify(data));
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

/** Own data named like a prototype link is an ordinary prop field. */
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
    name: 'publishes changed record key order to the gate and followers',
    data: (changed) => (changed ? { b: 2, a: 1 } : { a: 1, b: 2 }),
    changed: true,
  },
  {
    name: 'publishes changed nested array record key order',
    data: (changed) => ({ list: [changed ? { b: 2, a: 1 } : { a: 1, b: 2 }] }),
    changed: true,
  },
  {
    name: 'publishes reordered null-prototype data with an own proto field',
    data: nullRecord,
    changed: true,
  },
  {
    name: 'keeps the existing new-generation behavior for changed values',
    data: (changed) => ({ a: changed ? 2 : 1, b: 2 }),
    changed: true,
  },
  {
    name: 'keeps the generation for fresh objects with the same key order',
    data: () => ({ a: 1, b: 2 }),
    changed: false,
  },
  {
    name: 'keeps native integer enumeration order despite insertion order',
    data: (changed) => (changed ? { '2': 'b', '1': 'a' } : { '1': 'a', '2': 'b' }),
    changed: false,
  },
  {
    name: 'keeps JSON omission and sparse-slot normalization equivalent',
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
    name: 'keeps arrays distinct from record entry lists',
    data: (changed) => (changed ? [['a', 1]] : { a: 1 }),
    changed: true,
  },
];

/** The original shared-answer guard, outside the test's unconditional observation flow. */
function shared(
  answer: SharedRenderAnswer,
  message: string,
): Extract<SharedRenderAnswer, { readonly kind: 'shared' }> {
  if (answer.kind !== 'shared') throw new Error(message);
  return answer;
}

describe('observable props in shared-view generations', () => {
  it.each(over(SETTING_BACK_ENDS, CASES))(
    '$row.name, of $backEnd.name',
    async ({ backEnd, row }) => {
      const setting = backEnd.setting();
      const program: ComponentProgram = {
        buildId: BUILD,
        component: ROOT,
        evaluate: async (_props, $) => {
          const changed = await setting.read();
          return $.h(moduleRef('views/display', 'default'), {
            data: row.data(changed === true),
          });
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
        programs: [program],
        routes: [ROUTE],
      });
      const asked: boolean[] = [];
      engine.site(async (path, headers) => {
        const answer = await engine.renderShared(null, {
          build: BUILD,
          generation: headers[GENERATION_HEADER],
          props: { id: nextPageParam(path.split('/').at(-1) ?? '') },
          route: ROUTE.route,
        });
        const html = renderToStaticMarkup(renderTree(answer.result.tree, ELEMENTS));
        const generation = answer.kind === 'shared' ? answer.view.generation : 'session';
        asked.push(headers['rsc'] === '1');
        return new Response(`${html}|g${String(generation)}`, {
          headers: { 'content-type': headers['rsc'] === '1' ? 'text/x-component' : 'text/html' },
        });
      });
      const ask = (headers: Readonly<Record<string, string>> = {}) =>
        engine.gate({ headers, method: 'GET', route: ROUTE.route, url: '/order/one' });
      const first = await ask();
      const shown = shared(
        await engine.renderShared(null, REQUEST),
        'The ordered page was not shared.',
      );
      const nativeBefore = renderToStaticMarkup(renderTree(shown.result.tree, ELEMENTS));

      expect({
        answer: first,
        body: bodyOf(first),
        generation: shown.view.generation,
      }).toMatchObject({
        answer: { kind: 'respond', status: 200 },
        body: `${nativeBefore}|g1`,
        generation: 1,
      });

      const heard = await follow(engine, shown.view.token);
      const alreadyHeard = heard.length;
      const { sessionId } = await engine.login('alice');
      await engine.operate(sessionId, {
        args: [],
        build: BUILD,
        module: 'settings',
        name: 'change',
        operationId: 'change-prop-order',
      });
      const next = await ask();
      const rendered = shared(
        await engine.renderShared(null, REQUEST),
        'The ordered page stopped being shared.',
      );
      const nativeAfter = renderToStaticMarkup(renderTree(rendered.result.tree, ELEMENTS));
      await quiet(engine);

      // Observe the application's ordinary renderer before checking artifact or identity reuse.
      expect(nativeAfter !== nativeBefore).toBe(row.changed);
      expect(next).toMatchObject({ kind: 'respond', status: 200 });
      expect(bodyOf(next)).toBe(`${nativeAfter}|g${row.changed ? '2' : '1'}`);
      expect(bodyOf(await ask({ rsc: '1' }))).toBe(bodyOf(next));
      expect({
        epoch: rendered.view.epoch,
        generation: rendered.view.generation,
        sameEtag: headerOf(next, 'etag') === headerOf(first, 'etag'),
      }).toStrictEqual({
        epoch: shown.view.epoch,
        generation: row.changed ? 2 : 1,
        sameEtag: !row.changed,
      });
      expect(asked).toStrictEqual(row.changed ? [false, true, false, true] : [false, true]);
      expect(heard.slice(alreadyHeard)).toStrictEqual(
        row.changed ? [{ epoch: shown.view.epoch, generation: 2, kind: 'ready' }] : [],
      );
    },
  );
});
