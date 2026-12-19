import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

/* eslint-disable perfectionist/sort-imports -- Oxfmt sorts these package imports. */
import swc from 'next/dist/build/swc/index.js';
/* eslint-enable perfectionist/sort-imports */

// The roots a build of no authority wrote of `no-authority-selection-app.ts`, rendered once with
// the build its record names defined, as a framework's build that checked it defines it, and once
// with none: in Flight, as Next.js renders a Server Component — each Client Component a client
// reference — under `--conditions=react-server` (`flight`); or to HTML, each Client Component run as
// the server renders it (`html`). Run from the app's root; prints, as JSON, what each rendering
// wrote, of each root.

const mode = process.argv[2];
// eslint-disable-next-line security/detect-non-literal-fs-filename -- The suite runs the probe in its private application.
const root = pathToFileURL(`${realpathSync(process.cwd())}/`);
const out = new URL('.reactive/', root);
const sources = new URL('src/', root);
const components = new URL('components/', out);
// eslint-disable-next-line security/detect-non-literal-fs-filename -- The record the build wrote of the application.
const { buildId } = JSON.parse(readFileSync(new URL('property-build.json', out), 'utf8'));

// The defined build a framework's build that checked it writes into the server's bundle.
const DEFINE = '__REACTIVE_STATE_PROPERTY_BUILD__';

// A module of the app's, or of the build's, compiled of its TypeScript and JSX.
function compiled(url) {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- Only the app's own modules match.
  const text = readFileSync(new URL(url), 'utf8');
  return swc.transformSync(text, {
    filename: fileURLToPath(url),
    jsc: {
      parser: { syntax: 'typescript', tsx: true },
      target: 'es2022',
      transform: { react: { runtime: 'automatic' } },
    },
    module: { type: 'es6' },
  }).code;
}

// What a Client Component is to Flight: a reference to its module.
const proxy = [
  "import flight from 'next/dist/compiled/react-server-dom-webpack/server.edge.js';",
  'const proxy = flight.createClientModuleProxy(import.meta.url);',
  'export default proxy.default;',
  'export const LiveCard = proxy.LiveCard;',
].join('\n');

const card = new URL('components/live-card.tsx', sources);

function isClient(url) {
  return url.endsWith('.client.tsx') || url === card.href;
}

registerHooks({
  load(url, context, next) {
    if (!(url.startsWith(out.href) || url.startsWith(sources.href)) || !/\.tsx?$/u.test(url)) {
      return next(url, context);
    }
    const source = mode === 'flight' && isClient(url) ? proxy : compiled(url);
    return { format: 'module', shortCircuit: true, source };
  },
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) {
      for (const extension of ['.tsx', '.ts']) {
        const url = new URL(`${specifier.slice(2)}${extension}`, sources);
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- A module of the app's own.
        if (existsSync(url)) return { shortCircuit: true, url: url.href };
      }
    }
    // A root names its Client Component by its stem, as a framework's bundler resolves it.
    const stem = specifier.startsWith('.') && !/\.tsx?$/u.test(specifier);
    if (!stem || !context.parentURL?.startsWith(out.href)) return next(specifier, context);
    const url = new URL(`${specifier}.tsx`, context.parentURL);
    return { shortCircuit: true, url: url.href };
  },
});

const { createElement } = await import('react');

async function rootOf(name) {
  const url = new URL(`${name}.root.tsx`, components);
  const { default: Root } = await import(url.href);
  return Root;
}

const rows = Array.from({ length: 20 }, (_, index) => {
  return {
    id: `r${index}`,
    owner: { email: `owner${index}@example.com`, name: `Owner ${index}` },
    secret: `the secret of row ${index}, which no client reads`,
    title: `Row ${index}`,
  };
});
const Rows = await rootOf('rows');
const Overview = await rootOf('overview');
const Tagged = await rootOf('tagged');
const elements = new Map([
  ['overview', () => createElement(Overview, { id: 'one' })],
  ['rows', () => createElement(Rows, { rows })],
  ['tagged', () => createElement(Tagged, { start: 1, tag: { label: 'New', secret: 's' } })],
]);

// The build defined as the server's bundle defines it, or none.
function defined(value) {
  Object.defineProperty(globalThis, DEFINE, { configurable: true, value, writable: true });
}

// What `element` renders to: Flight's text, or HTML.
async function rendered(element) {
  if (mode === 'flight') {
    const { default: flight } =
      await import('next/dist/compiled/react-server-dom-webpack/server.edge.js');
    const manifest = new Proxy(
      {},
      {
        get: (_target, id) => ({ chunks: [], id: String(id), name: '*' }),
      },
    );
    const errors = [];
    const stream = flight.renderToReadableStream(element, manifest, {
      onError(error) {
        errors.push(String(error));
      },
    });
    const response = new Response(stream);
    const text = await response.text();
    if (errors.length > 0) throw new Error(errors.join('\n'));
    return text;
  }
  const { renderToString } = await import('react-dom/server');
  // A Server Component's root, called as the framework calls it, then rendered with its clients.
  const answered = await element.type(element.props);
  return renderToString(answered);
}

const results = [];
for (const [name, make] of elements) {
  defined();
  const whole = await rendered(make());
  defined(buildId);
  const selected = await rendered(make());
  results.push([name, { selected, whole }]);
}
process.stdout.write(JSON.stringify(Object.fromEntries(results)));
