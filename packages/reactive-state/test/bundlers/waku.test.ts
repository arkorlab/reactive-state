import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { cleaned, fetched, freePort, ran, served } from '../support/fixture-servers.ts';

/**
 * The Waku application of `fixtures/waku-reactive-state`, built through the package's Vite plugin
 * (`./vite`) as Waku builds it — of Node, and of Cloudflare's Workers (`CLOUDFLARE=1`) — and served
 * as each runs it: `waku start`, and `wrangler dev`, in workerd. Both builds write `dist`, so they
 * run one after the other. Waku reads its configuration in Vite's module runner, closed once it is
 * read, and renders its static pages of the server's bundle as its build ends — through a preview
 * of the same plugins, of Workers. The dynamic page is the components' own, as of vinext's; the
 * static one, written as the build ends, hands the profile's client the name it reads alone too.
 */

// Two builds of Waku's and their servers, which take some seconds each.
vi.setConfig({ hookTimeout: 300_000, testTimeout: 300_000 });

const FIXTURE = fileURLToPath(
  new URL('../../../../fixtures/waku-reactive-state/', import.meta.url),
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

/** What the static page's RSC payload hands the profile's client, of its user. */
const STATIC_PART = '"part":{"props":{"user":{"name":"Grace"}}';

/** What the profile's clients do not read, which no page nor its payload holds. */
const UNREAD = ['ada@example.com', 'grace@example.com'];

/**
 * The environment of a production build and of its server, as a deployment's: Waku keeps a
 * `NODE_ENV` it is given, the test's of the suite's own, and React's build of development hands the
 * page each server component's props for its tools.
 */
const PRODUCTION = { NODE_ENV: 'production' } as const;

/** Builds the fixture for the platform `target` names, refused with what it said. */
async function builtFor(target: 'node' | 'workers'): Promise<void> {
  // Of nothing an earlier build wrote: what the suite reads is this build's.
  await cleaned(FIXTURE, ['.reactive', 'dist']);
  const { code, output } = await ran(
    FIXTURE,
    { args: ['build'], bin: path.join(BIN, 'waku') },
    target === 'workers' ? { ...PRODUCTION, CLOUDFLARE: '1' } : PRODUCTION,
  );

  expect({ code, output }).toMatchObject({ code: 0 });
}

/**
 * The status of each module the page `html` of `origin` preloads, by its path: Waku loads its
 * browser's entry by an inline script, of the modules it preloads.
 */
async function preloadStatuses(
  origin: string,
  html: string,
): Promise<Readonly<Record<string, number>>> {
  const sources = [...html.matchAll(/<link rel="modulepreload" href="(?<href>[^"]+)"/gu)].map(
    (match) => match.groups?.['href'] ?? '',
  );
  const statuses = await Promise.all(
    sources.map(
      async (source) => [source, (await fetched(new URL(source, origin))).status] as const,
    ),
  );
  return Object.fromEntries(statuses);
}

/** A page and its RSC payload. */
interface Page {
  readonly html: string;
  readonly rsc: string;
}

/** The page and the RSC payload of the route `route` of the server at `origin`, at `pathname`. */
async function pageOf(origin: string, pathname: string, route: string): Promise<Page> {
  const html = await (await fetched(`${origin}${pathname}`)).text();
  const rsc = await (await fetched(`${origin}/RSC/R/${route}.txt`)).text();
  return { html, rsc };
}

/** Each page of the server at `origin`, and the status of each module the dynamic one preloads. */
async function pagesOf(origin: string): Promise<{
  readonly dynamic: Page;
  readonly fixed: Page;
  readonly statuses: Readonly<Record<string, number>>;
}> {
  const dynamic = await pageOf(origin, '/', '_root');
  const fixed = await pageOf(origin, '/profile', 'profile');
  return { dynamic, fixed, statuses: await preloadStatuses(origin, dynamic.html) };
}

/**
 * Checks each page of a server: the dynamic one, the components' own, each client handed its part,
 * and the profile's of what its client reads alone; and the static one, of the same; and that the
 * dynamic one preloads the browser's modules, which hydrate it.
 */
function expectPages({ dynamic, fixed, statuses }: Awaited<ReturnType<typeof pagesOf>>): void {
  expect(dynamic.html).toContain(MAIN);

  for (const part of PARTS) expect(dynamic.rsc).toContain(part);

  expect(fixed.rsc).toContain(STATIC_PART);

  for (const { html, rsc } of [dynamic, fixed]) {
    for (const unread of UNREAD) {
      expect(rsc).not.toContain(unread);
      expect(html).not.toContain(unread);
    }
  }

  expect(Object.keys(statuses).length).toBeGreaterThan(0);
}

describe('a Waku application that runs no authority, through the Vite plugin', () => {
  it('renders the components on Node, as `waku start` serves the build', async () => {
    await builtFor('node');
    const port = await freePort();
    const server = await served(
      FIXTURE,
      {
        args: ['start', '--port', String(port), '--host', '127.0.0.1'],
        bin: path.join(BIN, 'waku'),
      },
      port,
      PRODUCTION,
    );
    try {
      const pages = await pagesOf(server.origin);

      expectPages(pages);

      // Each module the page preloads is served.
      expect(new Set(Object.values(pages.statuses))).toStrictEqual(new Set([200]));
    } finally {
      await server.close();
    }
  });

  it('renders the components in workerd, as `wrangler dev` serves the build of Workers', async () => {
    await builtFor('workers');
    const port = await freePort();
    const server = await served(
      FIXTURE,
      {
        args: [
          'dev',
          '--config',
          'dist/server/wrangler.json',
          '--port',
          String(port),
          '--ip',
          '127.0.0.1',
          '--show-interactive-dev-session=false',
        ],
        bin: path.join(BIN, 'wrangler'),
      },
      port,
    );
    try {
      const pages = await pagesOf(server.origin);

      expectPages(pages);

      // Each module the page preloads is served.
      expect(new Set(Object.values(pages.statuses))).toStrictEqual(new Set([200]));
    } finally {
      await server.close();
    }
  });
});
