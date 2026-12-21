import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import {
  cleaned,
  fetched,
  freePort,
  ran,
  scriptStatuses,
  served,
} from '../support/fixture-servers.ts';

/**
 * The vinext application of `fixtures/vinext-reactive-state`, built through the package's Vite plugin
 * (`./vite`) as vinext builds it — of Node, and of Cloudflare's Workers through Cloudflare's Vite
 * plugin, its React Compiler on — and served as each runs it: `vinext start`, and `vite preview`, in
 * workerd. The page is the components' own: the counter's state starts of what its server part
 * awaited, the title's of a prop its custom hook reads; the RSC payload hands each client its
 * part, and the client of a component of `'use no memo'` is the one the compiler leaves alone.
 */

// Two builds of vinext's and their servers, which take some seconds each.
vi.setConfig({ hookTimeout: 300_000, testTimeout: 300_000 });

const FIXTURE = fileURLToPath(
  new URL('../../../../fixtures/vinext-reactive-state/', import.meta.url),
);
const BIN = path.join(FIXTURE, 'node_modules/.bin');

/** The page's main element, as its server rendered it. */
const MAIN =
  '<main><section><h2>Clicks</h2><button type="button">Count <!-- -->6</button></section><input aria-label="Title" value="DRAFT"/><section><button type="button">Who?</button></section></main>';

/**
 * What the RSC payload of `/` hands the counter's view, the title's client, and the profile's: of
 * its user, the name it reads alone — the build the plugin checked selects its props.
 */
const PARTS = [
  '"states":{"count":{"value":6}}',
  '"part":{"props":{"initial":"Draft"},"slots":{},"states":{}}',
  '"part":{"props":{"user":{"name":"Ada"}}',
];

/** What the profile's client does not read, which neither the page nor its payload holds. */
const UNREAD = 'ada@example.com';

/** Builds the fixture by Vite's configuration `config`, refused with what it said. */
async function builtBy(config: string): Promise<void> {
  // Of nothing an earlier build wrote: what the suite reads is this build's.
  await cleaned(FIXTURE, ['.reactive', 'dist', 'dist-workers']);
  const { code, output } = await ran(FIXTURE, {
    args: ['build', '--configLoader', 'native', '--config', config],
    bin: path.join(BIN, 'vite'),
  });

  expect({ code, output }).toMatchObject({ code: 0 });
}

/** The page and the RSC payload of `/` of the server at `origin`. */
async function pageOf(origin: string): Promise<{ readonly html: string; readonly rsc: string }> {
  const html = await (await fetched(`${origin}/`)).text();
  const rsc = await (await fetched(`${origin}/?_rsc`, { headers: { RSC: '1' } })).text();
  return { html, rsc };
}

/**
 * Checks the page `html` and its RSC payload `rsc`: the components' own, each client handed its
 * part, and the profile's of what its client reads alone.
 */
function expectPage({ html, rsc }: { readonly html: string; readonly rsc: string }): void {
  expect(html).toContain(MAIN);

  for (const part of PARTS) expect(rsc).toContain(part);

  expect(rsc).not.toContain(UNREAD);
  expect(html).not.toContain(UNREAD);
}

/** The code of the module `file` in `scripts`, which an unminified bundle writes under its path. */
function moduleOf(scripts: string, file: string): string {
  const start = scripts.indexOf(`// ${file}\n`);
  if (start === -1) return '';
  const next = scripts.indexOf('\n// ', start + 1);
  return next === -1 ? scripts.slice(start) : scripts.slice(start, next);
}

/** Each script of the browser the build `outDir` wrote. */
async function browserScripts(outDir: string): Promise<readonly string[]> {
  const directory = path.join(FIXTURE, outDir, 'client/_next/static/chunks');
  const files = (await readdir(directory)).filter((file) => file.endsWith('.js'));
  return Promise.all(files.map(async (file) => readFile(path.join(directory, file), 'utf8')));
}

describe('a vinext application that runs no authority, through the Vite plugin', () => {
  it('renders the components on Node, as `vinext start` serves the build', async () => {
    await builtBy('vite.config.ts');
    const port = await freePort();
    const server = await served(
      FIXTURE,
      { args: ['start', '--port', String(port)], bin: path.join(BIN, 'vinext') },
      port,
    );
    try {
      const { html, rsc } = await pageOf(server.origin);

      expectPage({ html, rsc });

      // The browser's scripts are served, which hydrate the page.
      const statuses = await scriptStatuses(server.origin, html);

      expect(Object.keys(statuses).length).toBeGreaterThan(0);
      expect(new Set(Object.values(statuses))).toStrictEqual(new Set([200]));
    } finally {
      await server.close();
    }
  });

  it('renders the components in workerd, as `vite preview` serves the build of Workers', async () => {
    await builtBy('vite.workers.config.ts');
    // The React Compiler memoizes the clients it reads, but the one of `'use no memo'`: the build of
    // Workers keeps each module's code apart, under its path (`minify: false`).
    const scripts = (await browserScripts('dist-workers')).join('\n');
    const memoized = /compiler_runtime\.c\)\(\d+\)/u;

    expect(moduleOf(scripts, '.reactive/components/counter.client.tsx')).toMatch(memoized);
    expect(moduleOf(scripts, 'src/hooks/use-title.ts')).toMatch(memoized);

    const titled = moduleOf(scripts, '.reactive/components/titled.client.tsx');

    expect(titled).toContain('function Titled');
    expect(titled).not.toMatch(memoized);

    const port = await freePort();
    const server = await served(
      FIXTURE,
      {
        args: [
          'preview',
          '--configLoader',
          'native',
          '--config',
          'vite.workers.config.ts',
          '--port',
          String(port),
          '--strictPort',
          '--host',
          '127.0.0.1',
        ],
        bin: path.join(BIN, 'vite'),
      },
      port,
    );
    try {
      const { html, rsc } = await pageOf(server.origin);

      expectPage({ html, rsc });

      // The browser's scripts are served, which hydrate the page.
      const statuses = await scriptStatuses(server.origin, html);

      expect(Object.keys(statuses).length).toBeGreaterThan(0);
      expect(new Set(Object.values(statuses))).toStrictEqual(new Set([200]));
    } finally {
      await server.close();
    }
  });
});
