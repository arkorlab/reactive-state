import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/* eslint-disable perfectionist/sort-imports -- Oxfmt sorts these package imports. */
import flight from 'next/dist/compiled/react-server-dom-webpack/server.edge.js';
import { createElement } from 'react';
/* eslint-enable perfectionist/sort-imports */

import { withFlightRegistry } from './flight-registry.mjs';
import { inspectFlight, lazyRow } from './view-flight.mjs';

const root = pathToFileURL(process.cwd() + path.sep);
// The authority protocol identifies every unkeyed element with null.
/* eslint-disable unicorn/no-null -- Match the recorded tree and compare its serialized React key. */
const commands = {
  children: [],
  key: null,
  kind: 'module',
  module: 'fixture',
  name: 'commands',
  props: {},
};
const components = [
  'card',
  'adjacent',
  'following',
  'fragment',
  'leading',
  'leading-three',
  'panel',
  'reused',
  'trailing',
  'trailing-three',
  'trailing-four',
  'trailing-five',
];
const owners = ['row:one', 'row:two', 'row:three'];
const scenarios = [
  { keys: [null] },
  { keys: ['row:one'] },
  { keys: owners },
  { keys: owners, shared: true },
];
/* eslint-enable unicorn/no-null */

const headingInputs = new Map([
  ['card', { caption: 'My tools' }],
  ['panel', { heading: 'Draft editor', suffix: '!'.repeat(512), title: 'My tools' }],
  ['reused', { suffix: '!'.repeat(512), title: 'My tools' }],
]);
const emptyPositions = new Map([
  ['leading', 1],
  ['leading-three', 2],
  ['trailing', 1],
  ['trailing-four', 3],
  ['trailing-three', 2],
]);
const originalOwner = new Set(['fragment', 'trailing-five']);

async function checkedSlot(rootRow, { clientExport, component, index, original, properties }) {
  if (component === 'middle' && !original) {
    const [, section, , { children }] = rootRow;
    assert.equal(section, 'section');
    const [left, slot, right] = children;
    const first = left[1] === 'div' ? left[3].children : left;
    const second = right[1] === 'aside' ? right[3].children : right;
    assert.deepEqual(
      [await clientExport(first[1]), await clientExport(second[1])],
      ['FirstControl', 'SecondControl'],
    );
    assert.deepEqual([first[3], second[3]], [{}, {}]);
    return slot;
  }
  const { owner, slot } = ownerAndSlot(rootRow, component, original);
  assert.equal(await clientExport(owner[1]), 'default');
  if (component === 'reused' && index === 0) {
    assert.deepEqual(owner[3], { part: { props: properties, slots: {}, states: {} } });
  } else if (!original && component !== 'reused' && !originalOwner.has(component)) {
    assert.deepEqual(owner[3], component === 'panel' ? { suffix: properties.suffix } : {});
  }
  return slot;
}

// Read every keyed owner while its slot is held. Keying a fragment-returning server view can add
// another Flight row and wrapper; measuring the actual registered host exercises that cost.
async function measure(component, { accessLength, keys, shared }, original, registry) {
  const { elements, generated, renderTree } = registry;
  const module = new URL(component + '.client.tsx', generated);
  const client = flight.createClientModuleProxy(module.href).default;
  const clients = original
    ? { ...elements.clients, [component]: previousView(component, client) }
    : elements.clients;
  const properties =
    accessLength === undefined
      ? (headingInputs.get(component) ?? {})
      : { access: 'a'.repeat(accessLength) };
  const rows = keys.map((key) => {
    return {
      component,
      key,
      kind: 'client',
      part: { props: shared ? properties : { ...properties }, slots: { s0: commands }, states: {} },
    };
  });
  const held = Promise.withResolvers();
  const rendered = renderTree(rows.length === 1 ? rows[0] : rows, {
    ...elements,
    clients,
    modules: { ...elements.modules, 'fixture#commands': () => held.promise },
  });
  let prefix;
  const total = await inspectFlight(
    rendered,
    module.href,
    component,
    async ({ bytesRead, clientExport, model }) => {
      const rootModel = await model('0');
      const roots = rows.length === 1 ? [rootModel] : rootModel;
      assert.equal(roots.length, keys.length);
      const slots = [];
      for (const [index, rootRow] of roots.entries()) {
        assert.equal(rootRow[2], keys.at(index));
        const slot = await checkedSlot(rootRow, {
          clientExport,
          component,
          index,
          original,
          properties,
        });
        slots.push(lazyRow(slot));
      }
      prefix = bytesRead();
      held.resolve('Commands ready');
      for (const row of slots) assert.equal(await model(row), 'Commands ready');
    },
  );
  return component === 'middle' ? { prefix, total } : total;
}

// The previous view already exposed both owners and the slot, but serialized the right host.
function middleWithServerAside(registry) {
  const { elements, generated } = registry;
  const module = new URL('middle.client.tsx', generated);
  const { FirstControl, SecondControl } = flight.createClientModuleProxy(module.href);
  function Middle({ part }) {
    return createElement(
      'section',
      {},
      createElement(FirstControl),
      part.slots.s0,
      createElement('aside', {}, createElement(SecondControl)),
    );
  }
  return {
    ...registry,
    elements: { ...elements, clients: { ...elements.clients, middle: Middle } },
  };
}

function ownerAndSlot(rootRow, component, original) {
  if (originalOwner.has(component) || (original && !headingInputs.has(component))) {
    return { owner: rootRow, slot: rootRow[3].part.slots.s0 };
  }
  const [, tag, , { children }] = rootRow;
  if (headingInputs.has(component)) {
    assert.equal(tag, 'section');
    const [heading] = children;
    const [owner, slot] = children.slice(-2);
    if (component === 'panel') assert.equal(children[1][3].children, 'Draft editor');
    assert.equal(heading[3].children, 'My tools');
    return { owner, slot };
  }
  const before = component === 'adjacent' || component.startsWith('leading');
  const owner = children[before ? 1 : 0];
  const slot = before ? children[0] : children.at(-1);
  const extra = before ? children.slice(2) : children.slice(1, -1);
  assert.deepEqual(
    extra,
    Array.from({ length: emptyPositions.get(component) ?? 0 }, () => ''),
  );
  assert.equal(tag, before ? 'div' : 'article');
  return { owner, slot };
}

// Match the old compiler: it copied the remaining props after moving a text field out.
function previousPart(component, part) {
  if (component === 'card') return { ...part, props: {}, slots: {} };
  if (component === 'reused') return { ...part, slots: {} };
  const properties = { ...part.props };
  delete properties.heading;
  return { ...part, props: properties, slots: {} };
}

function previousView(component, Client) {
  return headingInputs.has(component)
    ? ({ part }) => {
        return createElement(
          'section',
          {},
          createElement('h2', {}, part.props.caption ?? part.props.title),
          ...(component === 'panel' ? [createElement('p', {}, part.props.heading)] : []),
          createElement(Client, { part: previousPart(component, part) }),
          part.slots.s0,
        );
      }
    : Client;
}

// Flight can reuse the props map of all eight rows and send its large label once.
async function sharedLabel({ elements, generated, renderTree }) {
  const component = 'shared-label';
  const module = new URL(`${component}.client.tsx`, generated);
  const originalClient = flight.createClientModuleProxy(module.href).default;
  const manifest = { [module.href]: { chunks: [], id: component, name: '*' } };
  const properties = { label: 'q'.repeat(8192) };
  const rows = Array.from({ length: 8 }, (_, index) => {
    return {
      component,
      key: `k${String(index)}`,
      kind: 'client',
      part: { props: properties, slots: {}, states: {} },
    };
  });
  const body = async (clients) => {
    const tree = renderTree(rows, { ...elements, clients });
    const response = new Response(flight.renderToReadableStream(tree, manifest));
    return Buffer.from(await response.arrayBuffer());
  };
  const before = await body({ ...elements.clients, [component]: originalClient });
  const after = await body(elements.clients);
  assert.equal(after.byteLength, before.byteLength);
  assert.ok(after.equals(before));
  return { component, original: before.byteLength, selected: after.byteLength };
}

await withFlightRegistry(root, 'card.client', false, async (registry) => {
  const results = [];
  const isMiddle = process.argv[2] === 'middle';
  const tested = isMiddle ? ['middle'] : components;
  const serverAside = isMiddle ? middleWithServerAside(registry) : undefined;
  for (const component of tested) {
    const inputs = isMiddle
      ? scenarios.flatMap((scenario) =>
          [1, 512].map((accessLength) => ({ ...scenario, accessLength })),
        )
      : scenarios;
    for (const scenario of inputs) {
      const original = await measure(component, scenario, true, registry);
      const selected = await measure(component, scenario, false, registry);
      const beforePlacement =
        serverAside && (await measure(component, scenario, false, serverAside));
      results.push({ component, ...scenario, beforePlacement, original, selected });
    }
  }
  if (!isMiddle) results.push(await sharedLabel(registry));
  process.stdout.write(JSON.stringify(results));
});
