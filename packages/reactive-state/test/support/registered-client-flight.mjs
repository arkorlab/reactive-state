import assert from 'node:assert/strict';

/* eslint-disable perfectionist/sort-imports -- Oxfmt sorts these package imports. */
import flight from 'next/dist/compiled/react-server-dom-webpack/server.edge.js';
import { createElement } from 'react';
/* eslint-enable perfectionist/sort-imports */

import { withFlightRegistry } from './flight-registry.mjs';

const fixture = process.argv[2];
const components = new Map([
  ['next-project-todo', 'components/own-project-note'],
  ['next-reactive-d1', 'reactive/task-title'],
  ['next-reactive-drizzle', 'reactive/task-title'],
  ['next-reactive-state', 'todo-editor'],
]);
const component = components.get(fixture);
assert.ok(component);
const source = new URL(`../../../../fixtures/${fixture}/.reactive/`, import.meta.url);
const isShadowed = process.argv[3] === 'shadow';

await withFlightRegistry(
  source,
  `${component}.client`,
  isShadowed,
  async ({ clientModule, elements, renderTree }) => {
    const Client = flight.createClientModuleProxy(clientModule.href).default;
    const manifest = { [clientModule.href]: { chunks: [], id: 'fixture-client', name: '*' } };
    const rows = ['first', 'second'].map((key) => {
      return {
        component,
        key,
        kind: 'client',
        part: {
          props: component === 'todo-editor' ? { id: key } : {},
          slots: {},
          states:
            component === 'components/own-project-note'
              ? {
                  memo: { binding: key, field: key, set: 'set-memo' },
                  noteUser: { value: key },
                }
              : {
                  [component === 'todo-editor' ? 'completed' : 'done']: {
                    binding: `${key}:done-binding`,
                    field: `${key}:done`,
                    set: 'set-done',
                  },
                  title: {
                    binding: `${key}:title-binding`,
                    field: `${key}:title`,
                    set: 'set-title',
                  },
                },
        },
      };
    });

    async function model(children) {
      const errors = [];
      const stream = flight.renderToReadableStream(createElement('form', {}, children), manifest, {
        onError(error) {
          errors.push(error);
        },
      });
      const response = new Response(stream);
      const wire = await response.text();
      assert.deepEqual(errors, []);
      return wire;
    }

    const actual = await model(renderTree(rows, elements));
    const expected = await model(
      rows.map(({ key, part }) => {
        if (isShadowed) return createElement(Client, { key, part });
        if (component === 'todo-editor')
          return createElement(Client, { key, props: part.props, states: part.states });
        return createElement(Client, { key, states: part.states });
      }),
    );
    assert.equal(actual, expected);
  },
);
