// @vitest-environment jsdom
import { rm } from 'node:fs/promises';
import path from 'node:path';

import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { compileApp, writeOutputs } from '../src/compiler/index.ts';
import { clientPart, renderPart } from '../src/next/no-authority.ts';
import {
  type ClientDescriptor,
  type ClientPart,
  type FieldRef,
  REFERENCE,
} from '../src/program.ts';
import { canonicalJson, MAX_JSON_LENGTH, toJson } from '../src/runtime/json.ts';
// Types alone: the fixture's module finds the package by its file URL, which jsdom gives it none of.
import type { Application } from './fixtures/application.ts';
import { NO_AUTHORITY_FILES, noAuthorityApp } from './support/no-authority-app.ts';

/**
 * What a root of a build that runs no authority renders (`renderPart`): the client part its server
 * part answers, handed to the component's Client Component — each state's value copied as JSON
 * carries it, a state of a field of the database refused — or what the server part answered before
 * it. And the roots the compile writes, rendered on the server and hydrated in the browser, whose
 * states the page keeps with no authority to send them to.
 */

// A compile of its own, which a loaded machine runs past five seconds.
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

interface PartProps {
  readonly part: ClientPart<ReactNode>;
}

/** A client that shows the props it is handed. */
function Client({ part }: PartProps): ReactNode {
  return JSON.stringify(part.props);
}

/** `node` rendered on the server, put in a container of the document. */
function served(node: ReactNode): HTMLElement {
  const container = document.createElement('div');
  const sent = new DOMParser().parseFromString(renderToString(node), 'text/html');
  container.append(...sent.body.childNodes);
  document.body.append(container);
  return container;
}

/** The part `placed` hands `Client`, which it must be an element of. */
function partOf(placed: ReactNode): ClientPart<ReactNode> {
  if (!isValidElement<PartProps>(placed) || placed.type !== Client) {
    throw new TypeError('Expected an element of the client.');
  }
  return placed.props.part;
}

function icon(): ReactElement {
  return <svg />;
}

describe('a client part of a root of no authority', () => {
  it('hands the client its part, each state’s value copied as JSON carries it', () => {
    const tags = ['first', 'second'];
    const part = partOf(
      renderPart(
        Client,
        'components/counter',
        clientPart({
          props: { label: 'Clicks', step: -0 },
          slots: { s0: 'badge' },
          states: { count: 2, tags },
        }),
      ),
    );

    expect(part).toStrictEqual({
      props: { label: 'Clicks', step: 0 },
      slots: { s0: 'badge' },
      states: { count: { value: 2 }, tags: { value: ['first', 'second'] } },
    });
    expect((part.states['tags'] as { readonly value: unknown }).value).not.toBe(tags);
  });

  it('hands each object’s keys in order of their names, as the authority does', () => {
    const part = partOf(
      renderPart(
        Client,
        'components/listed',
        clientPart({
          props: { zone: 'z', area: 'a' },
          slots: {},
          states: { items: { b: 'B', a: 'A', c: { y: 1, x: 2 } } },
        }),
      ),
    );
    const { value } = part.states['items'] as {
      readonly value: Readonly<Record<string, Readonly<Record<string, number>> | string>>;
    };

    expect(Object.keys(part.props)).toStrictEqual(['area', 'zone']);
    expect(Object.keys(value)).toStrictEqual(['a', 'b', 'c']);
    expect(Object.keys(value['c'] ?? {})).toStrictEqual(['x', 'y']);
  });

  it('hands what the canonical text of a copy holds, parsed again, and leaves the value its own', () => {
    const owned: Record<string, unknown> = { zeta: [{ b: 1, a: 2 }], 10: 'ten', 2: 'two' };
    Object.defineProperty(owned, '__proto__', {
      configurable: true,
      enumerable: true,
      value: { y: 1, x: [{ d: 4, c: 3 }] },
      writable: true,
    });
    const list = owned['zeta'] as readonly Readonly<Record<string, number>>[];
    const { states } = partOf(
      renderPart(
        Client,
        'components/listed',
        clientPart({ props: {}, slots: {}, states: { owned } }),
      ),
    );
    const { value } = states['owned'] as { readonly value: Readonly<Record<string, unknown>> };
    const parsed = JSON.parse(canonicalJson(toJson(owned))) as Readonly<Record<string, unknown>>;
    /** Each object's keys through `held`, in order. */
    const orders = (held: unknown): readonly (readonly string[])[] => {
      if (typeof held !== 'object' || held === null) {
        return [];
      }
      const items = Array.isArray(held) ? held : Object.values(held);
      return [
        ...(Array.isArray(held) ? [] : [Object.getOwnPropertyNames(held)]),
        ...items.flatMap((item: unknown) => orders(item)),
      ];
    };

    expect(value).toStrictEqual(parsed);
    expect(orders(value)).toStrictEqual(orders(parsed));
    expect(orders(value)[0]).toStrictEqual(['2', '10', '__proto__', 'zeta']);
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    // The application's own value, its list among it, as it was.
    expect(value['zeta']).not.toBe(list);
    expect(Object.keys(list[0] ?? {})).toStrictEqual(['b', 'a']);
  });

  it('answers what the server part answered before its part', () => {
    const closed = <p>Closed</p>;
    const alike: ClientDescriptor<Readonly<Record<string, never>>> = {
      kind: 'client-part',
      props: {},
      sites: {},
      slots: {},
      states: {},
    };

    expect(renderPart(Client, 'components/gate', closed)).toBe(closed);
    expect(renderPart(Client, 'components/gate', null)).toBeNull();
    expect(renderPart(Client, 'components/gate', 'Closed')).toBe('Closed');
    // What `clientPart` did not make is no part, whatever it holds.
    expect(renderPart(Client, 'components/gate', alike)).toBe(alike);
  });

  it('refuses a state of a field of the database, which no authority binds', () => {
    const title: FieldRef<string> = {
      [REFERENCE]: true,
      field: 'title',
      id: 't1',
      kind: 'field',
      table: 'todos',
    };

    const answered = clientPart({ props: {}, slots: {}, states: { title } });

    expect(() => renderPart(Client, 'components/titled', answered)).toThrow(
      'The state `title` of components/titled starts from a field of the database, which only the authority binds: a build that runs no authority (`authority: false`) starts a state of a value alone.',
    );
  });

  it('checks the result of an opaque call at the JSON boundary', () => {
    const answered = clientPart({ props: { badge: icon() as never }, slots: {}, states: {} });

    expect(() => renderPart(Client, 'components/item', answered)).toThrow(/JSON does not carry/u);
  });

  it('refuses what JSON does not carry as it is', () => {
    const answered = clientPart({ props: {}, slots: {}, states: { at: new Date(0) as never } });

    expect(() => renderPart(Client, 'components/dated', answered)).toThrow(
      'The state `at` of components/dated is an instance of Date, which JSON does not carry as it is.',
    );
  });
});

/** A draft whose state starts of a prop, which the browser's module resolution reads alone. */
const DRAFT = [
  "import { useState } from 'react';",
  '',
  'export default function Draft({ text }: { text: string }) {',
  '  const [draft, setDraft] = useState(text);',
  '  return (',
  '    <input aria-label="Draft" value={draft} onChange={(event) => setDraft(event.currentTarget.value)} />',
  '  );',
  '}',
  '',
].join('\n');

describe('the roots a build of no authority writes', () => {
  /** A root the compile wrote, as the suite calls it. */
  type Root<P> = (props: P) => ReactNode | Promise<ReactNode>;

  let app: Application;

  /** The default export of the root of `name`, a component of the application's. */
  async function rootOf(name: string): Promise<unknown> {
    const file = path.join(app.out, 'components', `${name}.root.tsx`);
    const { default: root } = (await import(file)) as { readonly default: unknown };
    return root;
  }

  beforeAll(async () => {
    const { testPath } = expect.getState();
    if (testPath === undefined) {
      throw new Error('The suite runs with no path of its own.');
    }
    app = await noAuthorityApp(path.resolve(path.dirname(testPath), '..'), {
      ...NO_AUTHORITY_FILES,
      'components/draft.reactive.tsx': DRAFT,
      'components/initial.reactive.tsx': [
        "import { useState } from 'react';",
        'export default async function Initial({ source }: { source: { count: number } }) {',
        '  const user = await Promise.resolve(source);',
        '  const [count, setCount] = useState(user.count);',
        '  return <button onClick={() => setCount(n => n + 1)}>Count {count}</button>;',
        '}',
      ].join('\n'),
    });
    const compiled = compileApp({
      appDir: app.appDir,
      authority: false,
      outDir: app.out,
      srcDir: app.src,
    });
    if (compiled.refusals.length > 0) {
      throw new Error(compiled.refusals.map((each) => each.message).join('\n'));
    }
    writeOutputs(compiled.outputs, app.out);
  });

  afterEach(cleanup);

  afterAll(async () => {
    await rm(app.root, { force: true, recursive: true });
  });

  it('hydrates native state once and keeps it through refreshes until remount', async () => {
    const initial = (await rootOf('initial')) as Root<{ source: { count: number } }>;
    const read = vi.fn(() => 6);
    const source = Object.defineProperty({}, 'count', { get: read }) as { count: number };
    const first = await initial({ source });
    const container = served(first);
    const ui = within(container);
    const button = ui.getByRole('button', { name: 'Count 6' });
    const onRecoverableError = vi.fn();
    const { rerender, unmount } = render(first, { container, hydrate: true, onRecoverableError });
    rerender(await initial({ source: { count: 10 } }));

    expect(ui.getByRole('button', { name: 'Count 6' })).toBe(button);

    fireEvent.click(button);
    const latest = await initial({ source: { count: 20 } });
    rerender(latest);

    expect(ui.getByRole('button', { name: 'Count 7' })).toBe(button);
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);

    unmount();

    expect(render(latest).getByRole('button', { name: 'Count 20' })).toBeDefined();
  });

  it('checks the selected value before handing a native initializer to React', async () => {
    const initial = (await rootOf('initial')) as Root<{ source: { count: unknown } }>;
    for (const count of [null, false, true, 0, 'Alice']) {
      await expect(initial({ source: { count } })).resolves.toBeDefined();
    }
    const field: FieldRef<number> = {
      [REFERENCE]: true,
      field: 'count',
      id: 't1',
      kind: 'field',
      table: 'todos',
    };
    const lazy = vi.fn(() => 1);
    for (const count of [
      field,
      undefined,
      {},
      [],
      new Date(0),
      lazy,
      1n,
      Symbol('id'),
      NaN,
      Infinity,
    ]) {
      await expect(initial({ source: { count } })).rejects.toThrow(/useState for count/u);
    }

    expect(lazy).not.toHaveBeenCalled();
  });

  it('keeps the mounted counter through refreshes before and after a click', async () => {
    const counter = (await rootOf('counter')) as Root<{ label: string; start: number }>;
    const first = await counter({ label: 'Clicks', start: 1 });
    const container = served(first);
    const ui = within(container);
    const count = ui.getByRole('button', { name: 'Count 2' });

    expect(ui.getByRole('heading', { name: 'Clicks' }).nextElementSibling?.outerHTML).toBe(
      '<span title="info">badge</span>',
    );

    const onRecoverableError = vi.fn();
    const { rerender } = render(first, { container, hydrate: true, onRecoverableError });
    // A fresh server value does not reinitialize the mounted useState.
    rerender(await counter({ label: 'Clicks', start: 2 }));

    expect(ui.getByRole('button', { name: 'Count 2' })).toBe(count);

    fireEvent.click(count);

    expect(ui.getByRole('button', { name: 'Count 3' })).toBe(count);

    rerender(await counter({ label: 'Clicks', start: 3 }));
    fireEvent.click(ui.getByRole('button', { name: 'Open' }));

    expect(ui.getByRole('button', { name: 'Count 3' })).toBe(count);
    expect(ui.getByRole('button', { name: 'Close' })).toBeDefined();
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('keeps a large draft when the initial prop changes', async () => {
    const draft = (await rootOf('draft')) as Root<{ text: string }>;
    const first = await draft({ text: 'a'.repeat(MAX_JSON_LENGTH) });
    const container = served(first);
    const input = within(container).getByRole<HTMLInputElement>('textbox', { name: 'Draft' });
    const onRecoverableError = vi.fn();
    const { rerender } = render(first, { container, hydrate: true, onRecoverableError });

    expect(input.value).toBe('a'.repeat(MAX_JSON_LENGTH));

    rerender(await draft({ text: 'b'.repeat(MAX_JSON_LENGTH) }));

    expect(input.value).toBe('a'.repeat(MAX_JSON_LENGTH));
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('renders what the server part answers before its part, and else the client', async () => {
    const gate = (await rootOf('gate')) as Root<{ open: boolean; title: string }>;

    expect(renderToString(await gate({ open: false, title: 'Opened' }))).toBe('<p>Closed</p>');

    const opened = (await gate({ open: true, title: 'Opened' })) as ReactElement;
    const container = served(opened);
    const ui = within(container);
    const button = ui.getByRole('button', { name: 'Opened 0' });
    const onRecoverableError = vi.fn();
    render(opened, { container, hydrate: true, onRecoverableError });
    fireEvent.click(button);

    expect(ui.getByRole('button', { name: 'Opened 1' })).toBe(button);
    expect(onRecoverableError).not.toHaveBeenCalled();
  });
});
