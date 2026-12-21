import { Fragment, isValidElement, type ReactElement, type ReactNode, Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { clientPart, renderPart, renderTree, type RootReads } from '../src/next/no-authority.ts';
import type { ClientDescriptor, ClientPart } from '../src/program.ts';

/**
 * What a root of a build that runs no authority hands its Client Components of their props, where
 * the compile proved what each reads (`RootReads`): each prop kept to the paths read, as the property
 * projection keeps the authority's — but only where the framework's build defined the build it
 * checked (`__REACTIVE_STATE_PROPERTY_BUILD__`), and whole elsewhere. Of the component's client
 * part, once its props are copied as JSON carries them; of each Client Component the server part
 * renders, in the tree it answers, through lists, fragments, `<Suspense>` and the DOM's elements,
 * and no further than any other component.
 */

const BUILD = 'b_selection';

interface PartProps {
  readonly part: ClientPart<ReactNode>;
}

/** A client of a part, which shows the props it is handed. */
function Client({ part }: PartProps): ReactNode {
  return JSON.stringify(part.props);
}

/** A Client Component a server part renders, which reads `item.title` and `item.owner.name`. */
function Card({ item }: { readonly item: unknown; readonly children?: ReactNode }): ReactNode {
  return JSON.stringify(item);
}

/** A Client Component a server part renders, which reads each row's title. */
function Rows({ rows }: { readonly rows: unknown }): ReactNode {
  return JSON.stringify(rows);
}

/** An application's wrapper, which may read the props of what it is handed. */
function Wrapper({ children }: { readonly children?: ReactNode }): ReactNode {
  return children;
}

const READS: RootReads = {
  build: BUILD,
  elements: [[Card, { item: [['title'], ['owner', 'name']] }]],
  props: {
    rows: [
      [null, 'id'],
      [null, 'title'],
      [null, 'owner', 'name'],
    ],
  },
};

const ITEM = { owner: { email: 'a@example.com', name: 'Ada' }, secret: 's', title: 'One' };
const PICKED = { owner: { name: 'Ada' }, title: 'One' };

/** The part `placed` hands `Client`. */
function partOf(placed: ReactNode): ClientPart<ReactNode> {
  if (!isValidElement<PartProps>(placed) || placed.type !== Client) {
    throw new TypeError('Expected an element of the client.');
  }
  return placed.props.part;
}

/** The props of `node`, an element. */
function propsOf(node: unknown): Readonly<Record<string, unknown>> {
  if (!isValidElement(node)) throw new TypeError('Expected an element.');
  return node.props as Readonly<Record<string, unknown>>;
}

/** The part a server part answers of `rows`, a label, a state and a slot. */
function answered(rows: unknown): ClientDescriptor<{ readonly open: boolean }> {
  return clientPart<{ readonly open: boolean }>({
    props: { label: 'Rows', rows } as never,
    slots: { badge: <Card item={ITEM} /> },
    states: { open: false },
  });
}

describe('the props of a client part, of a build that checked its reads', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const rows = [
    { id: 1, owner: { email: 'a@example.com', name: 'Ada' }, secret: 's', title: 'One' },
    { id: 2, owner: { email: 'b@example.com', name: 'Bo' }, secret: 't', title: 'Two' },
  ];

  it('are kept to the paths read, each copied as JSON carries it and put in order', () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    const part = partOf(renderPart(Client, 'components/rows', answered(rows), READS));

    expect(part.props).toStrictEqual({
      label: 'Rows',
      rows: [
        { id: 1, owner: { name: 'Ada' }, title: 'One' },
        { id: 2, owner: { name: 'Bo' }, title: 'Two' },
      ],
    });
    // The states and the slots are handed whole: the client may read a slot's element's props.
    expect(part.states).toStrictEqual({ open: { value: false } });
    expect(propsOf(part.slots['badge'])['item']).toBe(ITEM);
  });

  it('are whole where no build, or another, was checked', () => {
    const whole = partOf(renderPart(Client, 'components/rows', answered(rows), READS));

    expect(whole.props['rows']).toStrictEqual(rows);

    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', 'b_other');

    const other = partOf(renderPart(Client, 'components/rows', answered(rows), READS));

    expect(other.props['rows']).toStrictEqual(rows);

    // A root an earlier build wrote names no reads.
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    const earlier = partOf(renderPart(Client, 'components/rows', answered(rows)));

    expect(earlier.props['rows']).toStrictEqual(rows);
  });

  it('refuses what the copy refuses, of a field none reads too, checked or not', () => {
    const dated = [{ id: 1, title: 'One', when: new Date(0) }];

    expect(() => renderPart(Client, 'components/rows', answered(dated), READS)).toThrow(TypeError);

    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);

    expect(() => renderPart(Client, 'components/rows', answered(dated), READS)).toThrow(TypeError);
  });

  it('keeps a prop named `__proto__` a prop of its own, and its fields', () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    const props = JSON.parse('{"__proto__": {"a": 1, "b": 2}}') as never;
    const part = partOf(
      renderPart(Client, 'components/odd', clientPart({ props, slots: {}, states: {} }), {
        build: BUILD,
        props: { ['__proto__']: [['a']] },
      }),
    );

    expect(Object.getPrototypeOf(part.props)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(part.props, '__proto__')?.value).toStrictEqual({ a: 1 });
  });
});

describe('the Client Components a server part answers, of a build that checked its reads', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('have their props kept to the paths read, through lists, fragments and the DOM', () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    const listed = [ITEM, ITEM].map((item, index) => <Card key={index} item={item} />);
    const tree = (
      <section>
        <Fragment>{listed}</Fragment>
        <Suspense fallback={null}>
          <div>
            <Card item={ITEM} />
          </div>
        </Suspense>
      </section>
    );
    const rendered = renderTree(tree, READS) as ReactElement<{ readonly children: ReactNode }>;
    const [fragment, suspense] = rendered.props.children as ReactElement<{
      readonly children: ReactNode;
    }>[];
    const cards = (fragment as ReactElement<{ readonly children: ReactNode[] }>).props.children;
    const inner = propsOf(propsOf(suspense)['children'])['children'];

    expect(cards.map((card) => propsOf(card)['item'])).toStrictEqual([PICKED, PICKED]);
    // One value handed twice is copied once, so that Flight writes it once still.
    expect(propsOf(cards[0])['item']).toBe(propsOf(cards[1])['item']);
    expect(propsOf(inner)['item']).toStrictEqual(PICKED);
    expect(cards.map((card) => (card as ReactElement).key)).toStrictEqual(['0', '1']);
  });

  it('are whole under a wrapper of the application, which may read their props', () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    const tree = (
      <Wrapper>
        <Card item={ITEM} />
      </Wrapper>
    );

    expect(renderTree(tree, READS)).toBe(tree);

    // And under one of them: the outer is kept to what it reads, what it is handed whole.
    const nested = (
      <Card item={ITEM}>
        <Card item={ITEM} />
      </Card>
    );
    const outer = propsOf(renderTree(nested, READS));

    expect(outer['item']).toStrictEqual(PICKED);
    expect(propsOf(outer['children'])['item']).toBe(ITEM);
  });

  it('keep whole what is no plain object or list, at any depth', () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    class Owner {
      readonly name = 'Ada';
      readonly email = 'a@example.com';
    }
    const getter = {
      get name(): string {
        return 'Ada';
      },
      email: 'a@example.com',
    };
    const keyed = { [Symbol('tag')]: 1, email: 'a@example.com', name: 'Ada' };
    const owners: unknown[] = [
      new Owner(),
      new Date(0),
      new Map([['name', 'Ada']]),
      getter,
      keyed,
      <span key="owner" />,
      () => 'Ada',
      Promise.resolve('Ada'),
    ];
    const selected = owners.map((owner) => {
      const item = { owner, secret: 's', title: 'One' };
      return propsOf(renderTree(<Card item={item} />, READS))['item'] as {
        readonly owner: unknown;
      };
    });

    expect(selected).toStrictEqual(owners.map((owner) => ({ owner, title: 'One' })));
    expect(selected.every(({ owner }, index) => owner === owners[index])).toBe(true);

    // A record of an accessor's field is kept whole, of a field none reads too: Flight runs it.
    let reads = 0;
    const accessed = {
      get secret(): string {
        reads += 1;
        return 's';
      },
      title: 'One',
    };

    expect(propsOf(renderTree(<Card item={accessed} />, READS))['item']).toBe(accessed);
    expect(reads).toBe(0);

    // A record of another prototype is kept whole where it stands.
    const whole = new Owner();

    expect(propsOf(renderTree(<Card item={whole} />, READS))['item']).toBe(whole);
  });

  it('keep whole a record or a list of its own `toJSON`, which Flight writes of', () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    // `JSON.stringify` writes what `toJSON` answers, a field it masks too; a copy holds no `toJSON`.
    const item = { secret: 's', title: 'One', toJSON: () => ({ title: 'One' }) };

    expect(propsOf(renderTree(<Card item={item} />, READS))['item']).toBe(item);

    const owner = { email: 'a@example.com', name: 'Ada', toJSON: () => ({ name: '***' }) };
    const nested = propsOf(renderTree(<Card item={{ owner, secret: 's', title: 'One' }} />, READS));

    expect((nested['item'] as { readonly owner: unknown }).owner).toBe(owner);

    const rows = Object.assign([{ secret: 's', title: 'One' }], { toJSON: () => [] });
    const listed = renderTree(<Rows rows={rows} />, {
      build: BUILD,
      elements: [[Rows, { rows: [[null, 'title']] }]],
    });

    expect(propsOf(listed)['rows']).toBe(rows);
  });

  it('keep whole a list of an accessor’s item, and copy one of its own iterator by its items', () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    const reads: RootReads = { build: BUILD, elements: [[Rows, { rows: [[null, 'title']] }]] };
    // Flight writes what each read of an item answers: the walk reads none of an accessor's.
    let reads0 = 0;
    const accessed = [{ secret: 's', title: 'Two' }];
    Object.defineProperty(accessed, 0, {
      enumerable: true,
      get: () => {
        reads0 += 1;
        return { secret: 's', title: 'One' };
      },
    });

    expect(propsOf(renderTree(<Rows rows={accessed} />, reads))['rows']).toBe(accessed);
    expect(reads0).toBe(0);

    // A list's own iterator and methods are none of what Flight writes of it, which reads its items.
    const iterated = Object.assign([{ secret: 's', title: 'One' }], {
      entries: () => [[0, { secret: 'x', title: 'Other' }]].values(),
      [Symbol.iterator]: () => [{ secret: 'x', title: 'Other' }].values(),
    });

    expect(propsOf(renderTree(<Rows rows={iterated} />, reads))['rows']).toStrictEqual([
      { title: 'One' },
    ]);
  });

  it('are found in a list of the tree by its items, and not past an accessor’s', () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    const reads: RootReads = { build: BUILD, elements: [[Rows, { rows: [[null, 'title']] }]] };
    const rows = [{ secret: 's', title: 'One' }];
    // Flight renders a list of the tree by its items, of none of its own iterator or methods.
    const iterated = Object.assign([<Rows key="rows" rows={rows} />], {
      entries: () => [].values(),
    });
    const walked = propsOf(renderTree(<div>{iterated}</div>, reads))['children'] as ReactNode[];

    expect(propsOf(walked[0])['rows']).toStrictEqual([{ title: 'One' }]);

    // An accessor's item is none the walk reads, which Flight reads itself: the list stays whole.
    let read = 0;
    const accessed: unknown[] = [];
    Object.defineProperty(accessed, 0, {
      enumerable: true,
      get: () => {
        read += 1;
        return <Rows key="rows" rows={rows} />;
      },
    });
    const tree = <div>{accessed as ReactNode}</div>;

    expect(renderTree(tree, reads)).toBe(tree);
    expect(read).toBe(0);
  });

  it('are read of a proxy as Flight reads it, of what its trap answers', () => {
    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    // A proxy's trap answers a field masked, where its target holds the field itself: Flight writes
    // what the trap answers, and so does the selection of the field.
    const masked = new Proxy(
      { public: 'x', secret: 'token' },
      { get: (target, key): unknown => (key === 'secret' ? '***' : Reflect.get(target, key)) },
    );
    const record = renderTree(<Card item={masked} />, {
      build: BUILD,
      elements: [[Card, { item: [['secret']] }]],
    });

    expect(propsOf(record)['item']).toStrictEqual({ secret: '***' });

    const rows = new Proxy([{ secret: 's', title: 'One' }], {
      get: (target, key): unknown =>
        key === '0' ? { secret: 'x', title: 'Masked' } : Reflect.get(target, key),
    });
    const listed = renderTree(<Rows rows={rows} />, {
      build: BUILD,
      elements: [[Rows, { rows: [[null, 'title']] }]],
    });

    expect(propsOf(listed)['rows']).toStrictEqual([{ title: 'Masked' }]);
  });

  it('are what the server part answered where no build was checked', () => {
    const tree = (
      <div>
        <Card item={ITEM} />
      </div>
    );

    expect(renderTree(tree, READS)).toBe(tree);
    expect(renderPart(Client, 'components/rows', tree, READS)).toBe(tree);

    vi.stubGlobal('__REACTIVE_STATE_PROPERTY_BUILD__', BUILD);
    // An early return of a component with state is walked as a tree of no state is.
    const early = propsOf(renderPart(Client, 'components/rows', tree, READS));

    expect(propsOf(early['children'])['item']).toStrictEqual(PICKED);
  });
});
