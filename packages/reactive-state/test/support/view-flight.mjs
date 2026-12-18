import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* eslint-disable perfectionist/sort-imports -- Oxfmt sorts these package imports. */
import swc from 'next/dist/build/swc/index.js';
import flight from 'next/dist/compiled/react-server-dom-webpack/server.edge.js';
import { createElement } from 'react';
/* eslint-enable perfectionist/sort-imports */

// Read model rows before the rest of the response resolves, and measure the exact transport bytes.
export async function inspectFlight(element, client, id, verify) {
  const errors = [];
  const stream = flight.renderToReadableStream(
    element,
    { [client]: { chunks: [], id, name: '*' } },
    {
      onError(error) {
        errors.push(error);
      },
    },
  );
  const input = Readable.fromWeb(stream);
  const lines = createInterface({ input })[Symbol.asyncIterator]();
  let bytes = 0;
  input.on('data', (chunk) => {
    bytes += chunk.byteLength;
  });
  const rows = new Map();

  // These fixtures emit short JSON model rows and client import rows terminated by newlines.
  async function row(key) {
    while (!rows.has(key)) {
      const { done, value } = await lines.next();
      assert.ok(!done, `Flight ended before row ${key}`);
      const separator = value.indexOf(':');
      rows.set(value.slice(0, separator), value.slice(separator + 1));
    }
    return rows.get(key);
  }
  async function clientExport(reference) {
    const imported = await row(lazyRow(reference));
    assert.ok(imported.startsWith('I'));
    const [moduleId, , exportName] = JSON.parse(imported.slice(1));
    assert.equal(moduleId, id);
    return exportName;
  }
  async function model(key) {
    return JSON.parse(await row(key));
  }
  await verify({ bytesRead: () => bytes, clientExport, model });
  await Array.fromAsync(lines);
  assert.deepEqual(errors, []);
  return bytes;
}

export function lazyRow(reference) {
  assert.match(reference, /^\$L[\da-f]+$/u);
  return reference.slice(2);
}

export function pendingNode() {
  const { promise, resolve } = Promise.withResolvers();
  return { node: createElement(() => promise), resolve };
}

// Run assertions while rows arrive, then drain the full response and check for render errors.
export async function viewFlight(name, part, verify, names = ['default']) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Each probe names a compiled view in its private fixture.
  const view = pathToFileURL(realpathSync(name + '.view.tsx'));
  const client = new URL(name + '.client.tsx', view);
  registerView(view, client, names);
  const { default: View } = await import(view.href);
  const id = name + '-client';
  return inspectFlight(createElement(View, { part }), client.href, id, verify);
}

// Compile the emitted server view and register its client exports as real Flight references.
function registerView(view, client, exported) {
  // A view that resolves another client of its stem imports the emitted one's default too.
  const names = exported.includes('default') ? exported : ['default', ...exported];
  const declarations = names.map((name) =>
    name === 'default' ? 'export default proxy.default;' : `export const ${name} = proxy.${name};`,
  );
  const proxy = [
    "import flight from 'next/dist/compiled/react-server-dom-webpack/server.edge.js';",
    'const proxy = flight.createClientModuleProxy(import.meta.url);',
    ...declarations,
  ].join('\n');
  registerHooks({
    load(url, context, next) {
      if (url === client.href) return { format: 'module', shortCircuit: true, source: proxy };
      if (url === view.href) {
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- The test selected this view in its private fixture.
        const { code } = swc.transformSync(readFileSync(view, 'utf8'), {
          filename: fileURLToPath(view),
          jsc: {
            parser: { syntax: 'typescript', tsx: true },
            target: 'es2022',
            transform: { react: { runtime: 'automatic' } },
          },
          module: { type: 'es6' },
        });
        return { format: 'module', shortCircuit: true, source: code };
      }
      return next(url, context);
    },
    // The view imports its client by the client's stem too, which resolves another client of the
    // stem where there is one: a bundler resolves it to the emitted client, one module.
    resolve(specifier, context, next) {
      const named = new URL(specifier, view);
      const isStem = context.parentURL === view.href && `${named.href}.tsx` === client.href;
      return isStem ? { shortCircuit: true, url: client.href } : next(specifier, context);
    },
  });
}
