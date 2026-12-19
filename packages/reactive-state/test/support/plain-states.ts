import { describe, expect, it, onTestFinished } from 'vitest';

import { reporterOf } from '../../src/authority/error-hook.ts';
import { Call } from '../../src/authority/evaluation.ts';
import { Memo } from '../../src/authority/memo.ts';
import { renderRoot } from '../../src/authority/render.ts';
import type { Renderer } from '../../src/authority/renderer.ts';
import type { StateOrigin } from '../../src/authority/skeleton.ts';
import { Tables } from '../../src/authority/tables.ts';
import { SCOPE } from '../../src/authority/tree.ts';
import {
  type ComponentProgram,
  componentRef,
  type Json,
  PROTOCOL_VERSION,
  type RenderScope,
} from '../../src/program.ts';

/**
 * What the authority starts a state of, as a page is sent it: a value the page would get otherwise
 * than the code made it — a Proxy, of which it would get a plain copy of what the traps answer of
 * the keys it owns; an array of another prototype, a plain array without its getters and methods;
 * an element, the data it is shaped as — is refused at the first render, with words that say what
 * was found, and what is sent as it is still starts the state. The same of what a reactive
 * component is handed, a dynamic site's element among it. Registered in Node and in workerd alike.
 */

const BUILD = 'b_plain_states';
const COMPONENT = 'test/started';
const LEAF = componentRef('test/leaf');

/** How deeply the authority takes JSON to nest, as `canonical.ts` bounds it. */
const DEPTH = { most: 64 } as const;
/** How many members a long list holds. */
const LONG = { members: 5000 } as const;

/** What a row starts the state `value` of: of the render's own scope, where it makes an element. */
type Start = ($: RenderScope) => unknown;

/**
 * A render of one call of Alice's, of a database of no table, of the one program `test/started`: its
 * client part's props of `props`, its state `value` started of `start`.
 */
function rendererOf(start: Start, props: Start = () => ({})): Renderer {
  const program: ComponentProgram = {
    buildId: BUILD,
    component: COMPONENT,
    evaluate: (_props, $) => {
      const given = props($) as Readonly<Record<string, Json>>;
      return $.client({ props: given, slots: {}, states: { value: start($) } });
    },
    protocolVersion: PROTOCOL_VERSION,
    updaters: {},
    writable: [],
  };
  const definition = { tables: new Map() };
  const call = new Call('A render', 5000);
  onTestFinished(() => {
    call.close();
  });
  return {
    buildId: BUILD,
    counts: { evaluations: 0, memoHits: 0, renderQueries: 0, siteRenders: 0 },
    definition,
    evaluatedBy: new Map(),
    instances: 0,
    memo: new Memo(),
    programs: new Map([[COMPONENT, program]]),
    report: reporterOf(undefined),
    scope: { call, tables: new Tables(definition), user: () => ({ id: 'alice' }) },
    userId: 'alice',
  };
}

/** Where the state `value` the root `test/started` starts of `start` comes from, as it renders. */
async function startedOf(start: Start): Promise<StateOrigin | undefined> {
  const { root } = await renderRoot(rendererOf(start), { component: COMPONENT, props: {} });
  return root.output.kind === 'client' ? root.output.states['value'] : undefined;
}

/** What the render of a state's start of `start` is refused with: its error. */
async function refusalOf(start: Start): Promise<unknown> {
  try {
    await startedOf(start);
  } catch (error) {
    return error;
  }
  throw new Error('The render took the state’s start.');
}

/** What the root `test/started` sends a page of its client part's props of `props`, as it renders. */
async function propsOf(props: Start): Promise<unknown> {
  const renderer = rendererOf(() => 'x', props);
  const { root } = await renderRoot(renderer, { component: COMPONENT, props: {} });
  return root.output.kind === 'client' ? root.output.props : undefined;
}

/** What the render of a client part's props of `props` is refused with: its error. */
async function propsRefusalOf(props: Start): Promise<unknown> {
  try {
    await propsOf(props);
  } catch (error) {
    return error;
  }
  throw new Error('The render took the client part’s props.');
}

/** A record whose every trap notes its name in `calls` and throws. */
function trapped(calls: string[]): unknown {
  const noted = (trap: string): (() => never) => {
    return () => {
      calls.push(trap);
      throw new Error('A trap ran.');
    };
  };
  return new Proxy(
    { id: 1 },
    {
      get: noted('get'),
      getOwnPropertyDescriptor: noted('getOwnPropertyDescriptor'),
      getPrototypeOf: noted('getPrototypeOf'),
      has: noted('has'),
      ownKeys: noted('ownKeys'),
    },
  );
}

/** A record that gets a name it does not own, in the code's words: `'no other'` of `other`. */
function namingProxy(): unknown {
  return new Proxy(
    { done: true, title: 'milk' },
    {
      get: (target, name): unknown => {
        return typeof name === 'string' && !Object.hasOwn(target, name)
          ? `no ${name}`
          : Reflect.get(target, name);
      },
    },
  );
}

/** A list whose first element its trap answers otherwise. */
function trappedList(): unknown {
  return new Proxy(['x', 'y'], {
    get: (target, name): unknown => (name === '0' ? 'trapped' : Reflect.get(target, name)),
  });
}

/** A list of a class of its own, whose getter answers its first element. */
class Top extends Array<string> {
  get top(): string | undefined {
    return this[0];
  }
}

/** An array of `items`, of the class `Top`. */
function topOf(...items: readonly string[]): Top {
  const list = new Top();
  list.push(...items);
  return list;
}

/** An array of `items`, given a prototype of its own that inherits `Array.prototype`. */
function givenPrototype(...items: readonly string[]): unknown {
  const prototype: Readonly<Record<string, unknown>> = Object.create(Array.prototype, {
    first: {
      get(this: readonly string[]) {
        return this[0];
      },
    },
  });
  return Object.setPrototypeOf([...items], prototype);
}

/** `0` inside `levels` lists of one element each. */
function nested(levels: number): unknown {
  let outer: unknown = 0;
  for (let level = 0; level < levels; level += 1) {
    outer = [outer];
  }
  return outer;
}

const PROXY_WORDS = 'starts from a `Proxy`, or a value that holds one';
const ARRAY_WORDS = 'starts from an array of another prototype than `Array.prototype`';
const NODE_WORDS = 'starts from an element, or a value that holds one';
const JSON_WORDS = 'starts from a value that is not JSON, which no page could be sent.';

const REFUSED: readonly { readonly name: string; readonly start: Start; readonly words: string }[] =
  [
    {
      name: 'a Proxy whose `get` answers a name it does not own',
      start: namingProxy,
      words: PROXY_WORDS,
    },
    {
      name: 'a Proxy whose `ownKeys` hides a key',
      start: () => new Proxy({ done: true, secret: 's' }, { ownKeys: () => ['done'] }),
      words: PROXY_WORDS,
    },
    {
      name: 'a Proxy of a list whose `get` answers another element',
      start: trappedList,
      words: PROXY_WORDS,
    },
    {
      name: 'a Proxy of no trap in a list',
      start: () => [new Proxy({ id: 1 }, {})],
      words: PROXY_WORDS,
    },
    { name: 'a Proxy in an object', start: () => ({ labels: namingProxy() }), words: PROXY_WORDS },
    {
      name: 'an array of a class that extends `Array`',
      start: () => topOf('a', 'b'),
      words: ARRAY_WORDS,
    },
    {
      name: 'an array given another prototype',
      start: () => givenPrototype('a'),
      words: ARRAY_WORDS,
    },
    {
      name: 'an array of no prototype',
      start: () => Object.setPrototypeOf(['a'], null) as unknown,
      words: ARRAY_WORDS,
    },
    {
      name: 'an array of a class in an object',
      start: () => ({ rows: topOf('a') }),
      words: ARRAY_WORDS,
    },
    { name: 'an element', start: ($) => $.h('p', null, 'milk'), words: NODE_WORDS },
    { name: 'an element in a list', start: ($) => [$.h('li', null, 'milk')], words: NODE_WORDS },
    {
      name: 'an element in an object',
      start: ($) => ({ icon: $.h('svg', null) }),
      words: NODE_WORDS,
    },
    {
      name: 'a reactive component’s element in a list',
      start: ($) => [$.h(LEAF, { id: 1 })],
      words: NODE_WORDS,
    },
    {
      name: 'a value nested past 64, as no JSON (a pin)',
      start: () => nested(DEPTH.most + 1),
      words: JSON_WORDS,
    },
    {
      name: 'a date of a row, by its place',
      start: () => ({ rows: [{ at: 0 }, { at: new Date(0) }] }),
      words: `${JSON_WORDS} Its value.rows[1].at is an instance of Date, which JSON does not carry as it is.`,
    },
    {
      name: 'nothing found',
      start: () => [1].find((each) => each === 2),
      words: `${JSON_WORDS} Its value is undefined, which JSON does not carry as it is.`,
    },
    {
      name: 'a function of a table of columns, by its place',
      start: () => [{ key: 'title', render: () => 'milk' }],
      words: `${JSON_WORDS} Its value[0].render is a function, which JSON does not carry as it is.`,
    },
    {
      name: 'a value that holds itself, of no place to name',
      start: () => {
        const row: Record<string, unknown> = {};
        row['itself'] = row;
        return row;
      },
      words: JSON_WORDS,
    },
  ];

const TAKEN: readonly { readonly name: string; readonly start: Start; readonly sent: Json }[] = [
  {
    name: 'a plain object',
    sent: { done: true, title: 'milk' },
    start: () => ({ done: true, title: 'milk' }),
  },
  { name: 'a list', sent: ['a', 'b'], start: () => ['a', 'b'] },
  { name: 'null', sent: null, start: () => null },
  { name: 'text', sent: 'milk', start: () => 'milk' },
  { name: 'a number', sent: 1, start: () => 1 },
  { name: 'a boolean', sent: false, start: () => false },
  {
    name: 'nested objects and lists',
    sent: { meta: { count: 1 }, rows: [{ id: 1, tags: ['a'] }] },
    start: () => ({ meta: { count: 1 }, rows: [{ id: 1, tags: ['a'] }] }),
  },
  {
    name: 'an object of no prototype',
    sent: { id: 1 },
    start: () => Object.assign(Object.create(null) as Record<string, unknown>, { id: 1 }),
  },
  {
    name: 'a frozen value',
    sent: { items: ['a'] },
    start: () => Object.freeze({ items: Object.freeze(['a']) }),
  },
  {
    name: 'a value nested 64 deep',
    sent: nested(DEPTH.most) as Json,
    start: () => nested(DEPTH.most),
  },
  {
    name: 'a list of 5,000 members',
    sent: Array.from({ length: LONG.members }, (_, index) => ({ id: index })),
    start: () => Array.from({ length: LONG.members }, (_, index) => ({ id: index })),
  },
];

/** Identical rows in Node and in workerd: the authority's render of a state's start. */
export function plainStates(): void {
  describe('a state the authority starts, as a page is sent it', () => {
    it.each(REFUSED)('refuses $name', async ({ start, words }) => {
      const refusal = await refusalOf(start);

      expect(refusal).toBeInstanceOf(TypeError);
      expect((refusal as Error).message).toContain(`The state \`value\` of ${COMPONENT} ${words}`);
    });

    it.each(TAKEN)('starts of $name as it is', async ({ start, sent }) => {
      await expect(startedOf(start)).resolves.toStrictEqual({ value: sent });
    });

    it.each([
      { held: (proxy: unknown) => proxy, where: 'as the start itself' },
      { held: (proxy: unknown) => ({ nested: [proxy] }), where: 'nested in the start' },
    ])('runs none of the traps of a Proxy $where', async ({ held }) => {
      const calls: string[] = [];
      const refusal = await refusalOf(() => held(trapped(calls)));

      expect((refusal as Error).message).toContain(PROXY_WORDS);
      expect(calls).toStrictEqual([]);
    });

    it('refuses a revoked Proxy as the start itself', async () => {
      const { proxy, revoke } = Proxy.revocable({ id: 1 }, {});
      revoke();
      const refusal = await refusalOf(() => proxy);

      expect(refusal).toBeInstanceOf(TypeError);
      expect((refusal as Error).message).toContain(
        `The state \`value\` of ${COMPONENT} ${PROXY_WORDS}`,
      );
    });

    // Pins: a promise is no JSON already, and nothing awaits it before it is refused.
    it('refuses a thenable as no JSON, calling none of its `then`', async () => {
      let called = false;
      const thenable = {
        // eslint-disable-next-line unicorn/no-thenable -- what is refused before anything awaits it.
        then(resolve: (value: unknown) => void) {
          called = true;
          resolve(1);
        },
      };
      const refusal = await refusalOf(() => thenable);

      expect((refusal as Error).message).toContain(JSON_WORDS);
      expect(called).toBe(false);
    });

    it('refuses a promise that fulfils as no JSON', async () => {
      const refusal = await refusalOf(() => Promise.resolve(1));

      expect((refusal as Error).message).toContain(JSON_WORDS);
    });
  });

  describe('what a client part’s props hold, as a page is sent them', () => {
    it.each([
      {
        name: 'a Proxy',
        props: () => ({ labels: namingProxy() }),
        words:
          'The prop `labels` of test/started, as its server part leaves it, is a `Proxy`, or holds one',
      },
      {
        name: 'an array of a class that extends `Array`',
        props: () => ({ rows: topOf('a') }),
        words:
          'The prop `rows` of test/started, as its server part leaves it, is an array of another prototype than `Array.prototype`, or holds one',
      },
      {
        name: 'an array given another prototype in an object, past a prop left out',
        props: () => ({ empty: undefined, meta: { rows: givenPrototype('a') } }),
        words:
          'The prop `meta` of test/started, as its server part leaves it, is an array of another prototype than `Array.prototype`, or holds one',
      },
    ])('refuses $name', async ({ props, words }) => {
      const refusal = await propsRefusalOf(props);

      expect(refusal).toBeInstanceOf(TypeError);
      expect((refusal as Error).message).toContain(words);
    });

    it('runs none of the traps of a Proxy they hold', async () => {
      const calls: string[] = [];
      const refusal = await propsRefusalOf(() => ({ labels: trapped(calls) }));

      expect((refusal as Error).message).toContain('is a `Proxy`, or holds one');
      expect(calls).toStrictEqual([]);
    });

    // A pin: what is sent as it is still is, and what is no JSON keeps its refusal.
    it('sends plain props as they are, and refuses what is no JSON as before', async () => {
      await expect(
        propsOf(() => ({ labels: { title: 'milk' }, rows: ['a'] })),
      ).resolves.toStrictEqual({
        labels: { title: 'milk' },
        rows: ['a'],
      });
      await expect(propsOf(() => ({ when: new Date(0) }))).rejects.toThrow('JSON props');
      await expect(propsOf(($) => ({ header: $.h('h1', null) }))).rejects.toThrow('JSON props');
    });
  });

  describe('what a reactive component is handed, as a dynamic site’s element is', () => {
    it.each([
      { name: 'a Proxy', value: namingProxy, words: 'is a `Proxy`, or holds one' },
      {
        name: 'a Proxy in a list',
        value: () => [trappedList()],
        words: 'is a `Proxy`, or holds one',
      },
      {
        name: 'an array of a class that extends `Array`',
        value: () => topOf('a'),
        words: 'is an array of another prototype than `Array.prototype`, or holds one',
      },
      {
        name: 'an array given another prototype in an object',
        value: () => ({ rows: givenPrototype('a') }),
        words: 'is an array of another prototype than `Array.prototype`, or holds one',
      },
    ])('refuses $name', ({ value, words }) => {
      expect(() => SCOPE.h(LEAF, { rows: value() })).toThrow(
        `The prop \`rows\` of ${LEAF.component} ${words}`,
      );
    });

    it('hands it a plain list as it is, and an element as a node', () => {
      const header = SCOPE.h('h1', null, 'milk');
      const rows = ['a'];

      expect(SCOPE.h(LEAF, { header, rows })).toMatchObject({
        nodes: { header },
        props: { rows },
      });
    });
  });
}
