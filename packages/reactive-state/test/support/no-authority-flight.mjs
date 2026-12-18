import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* eslint-disable perfectionist/sort-imports -- Oxfmt sorts these package imports. */
import swc from 'next/dist/build/swc/index.js';
import { createElement } from 'react';
/* eslint-enable perfectionist/sort-imports */

import { inspectFlight } from './view-flight.mjs';

// The roots a build of no authority wrote of `no-authority-app.ts`, rendered as Next.js renders a
// Server Component: each root and view compiled as a server module, each Client Component a client
// reference. Run from the build's output directory, under `--conditions=react-server`.
// eslint-disable-next-line security/detect-non-literal-fs-filename -- The suite runs the probe in its private build.
const out = pathToFileURL(`${realpathSync(process.cwd())}/`);
const components = new URL('components/', out);

// What a Flight model row of an element names: its type and its properties.
function elementOf([, type, , properties]) {
  return [type, properties];
}

// The URL of `file`, from `base`.
function urlOf(file, base) {
  const url = new URL(file, base);
  return url.href;
}

const proxy = [
  "import flight from 'next/dist/compiled/react-server-dom-webpack/server.edge.js';",
  'const proxy = flight.createClientModuleProxy(import.meta.url);',
  'export default proxy.default;',
].join('\n');

registerHooks({
  load(url, context, next) {
    if (!url.startsWith(components.href) || !url.endsWith('.tsx')) return next(url, context);
    if (url.endsWith('.client.tsx')) return { format: 'module', shortCircuit: true, source: proxy };
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- Only the build's own modules match.
    const { code } = swc.transformSync(readFileSync(new URL(url), 'utf8'), {
      filename: fileURLToPath(url),
      jsc: {
        parser: { syntax: 'typescript', tsx: true },
        target: 'es2022',
        transform: { react: { runtime: 'automatic' } },
      },
      module: { type: 'es6' },
    });
    return { format: 'module', shortCircuit: true, source: code };
  },
  resolve(specifier, context, next) {
    // A root names its Client Component by its stem, as Next.js's bundler resolves it.
    const stem = context.parentURL?.startsWith(components.href) && specifier.endsWith('.client');
    return stem
      ? { shortCircuit: true, url: urlOf(`${specifier}.tsx`, context.parentURL) }
      : next(specifier, context);
  },
});

async function rootOf(name) {
  const { default: root } = await import(urlOf(`${name}.root.tsx`, components));
  return root;
}

// The counter: its server part awaited, its view rendered around the client, the badge in its slot.
const Counter = await rootOf('counter');
const counterClient = urlOf('counter.client.tsx', components);
await inspectFlight(
  createElement(Counter, { label: 'Clicks', start: 1 }),
  counterClient,
  'counter-client',
  async ({ clientExport, model }) => {
    const [, section, , { children }] = await model('0');
    assert.equal(section, 'section');
    const [heading, badge, client] = children;
    assert.deepEqual(elementOf(heading), ['h2', { children: 'Clicks' }]);
    assert.deepEqual(elementOf(badge), ['span', { children: 'badge', title: 'info' }]);
    assert.equal(await clientExport(client[1]), 'default');
    assert.deepEqual(client[3], { states: { count: { value: 2 } } });
  },
);

// The gate: what its server part answers first, and else its part, handed to its client.
const Gate = await rootOf('gate');
const gateClient = urlOf('gate.client.tsx', components);
await inspectFlight(
  createElement(Gate, { open: false, title: 'Opened' }),
  gateClient,
  'gate-client',
  async ({ model }) => {
    assert.deepEqual(elementOf(await model('0')), ['p', { children: 'Closed' }]);
  },
);
await inspectFlight(
  createElement(Gate, { open: true, title: 'Opened' }),
  gateClient,
  'gate-client',
  async ({ clientExport, model }) => {
    const [, reference, , properties] = await model('0');
    assert.equal(await clientExport(reference), 'default');
    assert.deepEqual(properties, { part: { props: { title: 'Opened' }, slots: {}, states: {} } });
  },
);

if (process.argv.includes('profile')) {
  const Profile = await rootOf('profile');
  await inspectFlight(
    createElement(Profile),
    urlOf('profile.client.tsx', components),
    'profile-client',
    async ({ clientExport, model }) => {
      const [, section, , { children }] = await model('0');
      assert.equal(section, 'section');
      const [heading, client] = children;
      assert.deepEqual(elementOf(heading), ['h2', { children: 'Profile' }]);
      assert.equal(await clientExport(client[1]), 'default');
      assert.deepEqual(client[3], { states: { name: { value: 'Alice' } } });
    },
  );
}

if (process.argv.includes('stepper')) {
  const Stepper = await rootOf('stepper');
  await inspectFlight(
    createElement(Stepper, { start: 1 }),
    urlOf('stepper.client.tsx', components),
    'stepper-client',
    async ({ clientExport, model }) => {
      const [, section, , { children }] = await model('0');
      assert.equal(section, 'section');
      const [heading, client] = children;
      assert.deepEqual(elementOf(heading), ['h2', { children: 'Count' }]);
      assert.equal(await clientExport(client[1]), 'default');
      assert.deepEqual(client[3], { states: { count: { value: 3 } } });
    },
  );
}
