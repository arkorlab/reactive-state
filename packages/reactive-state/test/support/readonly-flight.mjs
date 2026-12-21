import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/* eslint-disable perfectionist/sort-imports -- Oxfmt sorts these package imports. */
import flight from 'next/dist/compiled/react-server-dom-webpack/server.edge.js';
import { createElement } from 'react';
/* eslint-enable perfectionist/sort-imports */

import { withFlightRegistry } from './flight-registry.mjs';

const source =
  process.argv[2] === 'detail'
    ? pathToFileURL(process.cwd() + path.sep)
    : new URL('../../../../fixtures/next-project-todo/.reactive/', import.meta.url);
const isShadowed = process.argv[2] === 'shadow';

// Compare the actual view's bytes with the same client carrying the projected or full input.
async function checkProjection(rendered, part, shell, projected, manifest) {
  const bytes = await wire(rendered, manifest);
  assert.deepEqual(bytes, await wire(shell(projected), manifest));
  const original = await wire(shell({ part }), manifest);
  assert.ok(bytes.length < original.length);
}

async function checkSettings(elements, generated) {
  const settingsModule = new URL('components/publication-settings.client.tsx', generated);
  const manifest = { [settingsModule.href]: { chunks: [], id: 'publication-client', name: '*' } };
  const settings = {
    props: { projectId: 'p1' },
    slots: {},
    states: {
      internalNote: { binding: 'note-row', field: 'note', set: 'setNote' },
      published: { field: 'published' },
      title: { binding: 'title-row', field: 'title', set: 'setTitle' },
    },
  };
  const Settings = flight.createClientModuleProxy(settingsModule.href).default;
  const settingsShell = (properties) => {
    return createElement(
      'section',
      { 'data-testid': 'publication-settings' },
      createElement('h2', {}, '公開設定'),
      createElement(Settings, properties),
    );
  };
  await checkProjection(
    createElement(elements.clients['components/publication-settings'], { part: settings }),
    settings,
    settingsShell,
    { props: settings.props, states: settings.states },
    manifest,
  );
}

function list(children) {
  return createElement('ul', {}, children);
}

function row(id) {
  return {
    component: 'components/todo-row',
    key: id,
    kind: 'client',
    part: {
      ...(isShadowed && { instance: id }),
      props: { filter: 'active', id, projectId: 'p 1' },
      slots: isShadowed ? { caption: 'Kept by the override' } : {},
      states: {
        completed: { field: `${id}:completed` },
        estimate: { field: `${id}:estimate` },
        title: { field: `${id}:title` },
      },
    },
  };
}

async function wire(element, manifest) {
  const errors = [];
  const stream = flight.renderToReadableStream(element, manifest, {
    onError(error) {
      errors.push(error);
    },
  });
  const response = new Response(stream);
  const bytes = await response.bytes();
  assert.deepEqual(errors, []);
  return bytes;
}

await withFlightRegistry(
  source,
  'components/todo-row.client',
  isShadowed,
  async ({ clientModule, elements, generated, renderTree }) => {
    const detailModule = new URL('components/todo-readonly.client.tsx', generated);
    const manifest = {
      [clientModule.href]: { chunks: [], id: 'row-client', name: '*' },
      [detailModule.href]: { chunks: [], id: 'detail-client', name: '*' },
    };
    const Row = flight.createClientModuleProxy(clientModule.href).default;
    const rows = ['r1', 'r2'].map((id) => row(id));
    const expected = rows.map(({ key, part }) => {
      return createElement(
        Row,
        isShadowed ? { key, part } : { key, props: part.props, states: part.states },
      );
    });
    const actual = list(renderTree(rows, elements));
    assert.deepEqual(await wire(actual, manifest), await wire(list(expected), manifest));

    // A caller of the registered client can still give it its original complete part.
    const direct = (Client) =>
      list(rows.map(({ key, part }) => createElement(Client, { key, part })));
    assert.deepEqual(
      await wire(direct(elements.clients['components/todo-row']), manifest),
      await wire(direct(Row), manifest),
    );

    // The detail's server view keeps its caption and sends only the existing descriptors across Flight.
    const key = 'detail';
    const part = { props: { id: key, projectId: 'p1' }, slots: {}, states: row(key).part.states };
    const client = flight.createClientModuleProxy(detailModule.href).default;
    const detailModel = (properties) => {
      return createElement(
        'section',
        { key },
        createElement(client, properties),
        createElement('p', {}, '閲覧のみ'),
      );
    };
    await checkProjection(
      renderTree({ component: 'components/todo-readonly', key, kind: 'client', part }, elements),
      part,
      detailModel,
      { states: part.states },
      manifest,
    );
    await checkSettings(elements, generated);
  },
);

// Each fixture's registered view keeps a single client at the same position.
const tasks = {
  props: {},
  slots: {},
  states: {
    all: {
      value: [
        { done: false, id: '1', title: 'First' },
        { done: true, id: '2', title: 'Second' },
      ],
    },
  },
};
for (const fixture of ['next-reactive-d1', 'next-reactive-drizzle']) {
  const directory = new URL(`../../../../fixtures/${fixture}/.reactive/`, import.meta.url);
  await withFlightRegistry(
    directory,
    'reactive/task-filter.client',
    false,
    async ({ clientModule, elements }) => {
      const Filter = flight.createClientModuleProxy(clientModule.href).default;
      const manifest = { [clientModule.href]: { chunks: [], id: 'filter-client', name: '*' } };
      function shell(properties) {
        // eslint-disable-next-line unicorn/no-keyword-prefix -- React names this host property className.
        return createElement('section', { className: 'filter' }, createElement(Filter, properties));
      }
      await checkProjection(
        createElement(elements.clients['reactive/task-filter'], { part: tasks }),
        tasks,
        shell,
        { states: tasks.states },
        manifest,
      );
    },
  );
}
