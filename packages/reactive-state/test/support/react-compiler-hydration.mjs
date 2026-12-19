import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* eslint-disable perfectionist/sort-imports -- Oxfmt sorts these package imports. */
import babel from '@babel/core';
import syntaxTypeScriptModule from '@babel/plugin-syntax-typescript';
import reactCompilerModule from 'babel-plugin-react-compiler';
import { JSDOM } from 'jsdom';
import swc from 'next/dist/build/swc/index.js';
/* eslint-enable perfectionist/sort-imports */

// The roots a build of no authority wrote, rendered on the server and hydrated in a document, with
// every module the browser runs of them — the clients, their views, the copies of the custom hooks,
// and the framework's browser half (`src/react`) — compiled by the React Compiler first, as an app's
// bundler compiles them: a state the page follows each value the server renders of it until the
// page sets it, and keeps after. Run from the build's output directory; prints, as JSON, which
// modules the compiler compiled, and every error React reported, which the suite expects none of.

// The packages are CommonJS: each plugin is its module's `default`.
const syntaxTypeScript = syntaxTypeScriptModule.default ?? syntaxTypeScriptModule;
const reactCompiler = reactCompilerModule.default ?? reactCompilerModule;

// eslint-disable-next-line security/detect-non-literal-fs-filename -- The suite runs the probe in its private build.
const out = pathToFileURL(`${realpathSync(process.cwd())}/`);
const browserHalf = new URL('../../src/react/', import.meta.url);
const compiled = new Set();
const errors = [];

// The globals of a document React's DOM binding reads, of the window `dom` makes.
const GLOBALS = [
  'Comment',
  'DocumentFragment',
  'Element',
  'Event',
  'HTMLButtonElement',
  'HTMLElement',
  'HTMLInputElement',
  'MouseEvent',
  'MutationObserver',
  'Node',
  'Text',
  'cancelAnimationFrame',
  'document',
  'getComputedStyle',
  'navigator',
  'requestAnimationFrame',
];

// The button of `container` whose text starts with `text`.
function buttonOf(container, text) {
  return [...container.querySelectorAll('button')].find((button) =>
    button.textContent.startsWith(text),
  );
}

// Whether the module at `url` is one the browser runs, which the React Compiler compiles.
function isCompiled(url) {
  return (url.startsWith(out.href) || url.startsWith(browserHalf.href)) && /\.tsx?$/u.test(url);
}

// The module at `url`, compiled by the React Compiler, then of its TypeScript and JSX.
function memoized(url) {
  const filename = fileURLToPath(url);
  const tsx = url.endsWith('.tsx');
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Only the build's and the package's own modules match.
  const written = babel.transformSync(readFileSync(filename, 'utf8'), {
    babelrc: false,
    configFile: false,
    filename,
    plugins: [
      [syntaxTypeScript, { isTSX: tsx }],
      // As a bundler runs it: a function it cannot compile is left as it is, not refused.
      [reactCompiler, { compilationMode: 'infer', panicThreshold: 'none' }],
    ],
    sourceType: 'module',
  });
  if (written.code.includes('react/compiler-runtime')) {
    compiled.add(
      url.startsWith(out.href)
        ? url.slice(out.href.length)
        : `src/react/${url.slice(browserHalf.href.length)}`,
    );
  }
  return swc.transformSync(written.code, {
    filename,
    jsc: {
      parser: { syntax: 'typescript', tsx },
      target: 'es2022',
      transform: { react: { runtime: 'automatic' } },
    },
    module: { type: 'es6' },
  }).code;
}

registerHooks({
  load: (url, context, next) => {
    return isCompiled(url)
      ? { format: 'module', shortCircuit: true, source: memoized(url) }
      : next(url, context);
  },
  resolve(specifier, context, next) {
    // An output names a module beside it by its stem, as an app's bundler resolves it.
    const stem = specifier.startsWith('.') && !/\.tsx?$/u.test(specifier);
    if (stem && context.parentURL?.startsWith(out.href)) {
      for (const extension of ['.tsx', '.ts']) {
        const url = new URL(`${specifier}${extension}`, context.parentURL);
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- A sibling of the build's own module.
        if (existsSync(url)) return { shortCircuit: true, url: url.href };
      }
    }
    return next(specifier, context);
  },
});

// A document, before React's DOM binding reads one.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
for (const name of GLOBALS) {
  // eslint-disable-next-line security/detect-object-injection -- Each name is one of the list above.
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
console.error = (...parts) => {
  errors.push(parts.map(String).join(' '));
};

const { act } = await import('react');
const { hydrateRoot } = await import('react-dom/client');
const { renderToString } = await import('react-dom/server');

// `button` clicked, and what React does of it done.
async function click(button) {
  await act(async () => {
    button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  });
}

// `node` rendered on the server, put in a container of the document, and hydrated there.
async function hydrated(node) {
  const container = document.createElement('div');
  const parser = new dom.window.DOMParser();
  const sent = parser.parseFromString(renderToString(node), 'text/html');
  container.append(...sent.body.childNodes);
  document.body.append(container);
  let root;
  await act(async () => {
    root = hydrateRoot(container, node, {
      onRecoverableError(error) {
        errors.push(`recoverable: ${String(error)}`);
      },
    });
  });
  return { container, root };
}

// The default export of the root of `name`, a component of the app's.
async function rootOf(name) {
  const url = new URL(`components/${name}.root.tsx`, out);
  const { default: root } = await import(url.href);
  return root;
}

// The counter: React preserves the mounted state across both refreshes.
const Counter = await rootOf('counter');
const counter = await hydrated(await Counter({ label: 'Clicks', start: 1 }));
const count = buttonOf(counter.container, 'Count');
assert.equal(count?.textContent.trim(), 'Count 2');
const refreshed = await Counter({ label: 'Clicks', start: 2 });
await act(async () => {
  counter.root.render(refreshed);
});
assert.equal(buttonOf(counter.container, 'Count'), count);
assert.equal(count.textContent.trim(), 'Count 2');
await click(count);
assert.equal(count.textContent.trim(), 'Count 3');
const kept = await Counter({ label: 'Clicks', start: 3 });
await act(async () => {
  counter.root.render(kept);
});
await click(buttonOf(counter.container, 'Open'));
assert.equal(count.textContent.trim(), 'Count 3');
assert.ok(buttonOf(counter.container, 'Close'));

// The gate: its client, of a state of React's own, after what its server part answered.
const Gate = await rootOf('gate');
const gate = await hydrated(await Gate({ open: true, title: 'Opened' }));
const opened = buttonOf(gate.container, 'Opened');
await click(opened);
assert.equal(opened.textContent.trim(), 'Opened 1');

const names = [...compiled].toSorted((left, right) => left.localeCompare(right));
process.stdout.write(JSON.stringify({ compiled: names, errors }));
