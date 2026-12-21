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
 * The rshono application of `fixtures/rshono-reactive-state`, built through the package's Rspack
 * rule (`./rspack`, rshono's `rspack` hook) as rshono builds it — of Node, and of Cloudflare's
 * Workers — and served as each runs it: `rshono start`, and `wrangler dev`, in workerd. Both builds
 * write `dist`, so they run one after the other. The page is the components' own, as of vinext's.
 */

// Two builds of rshono's and their servers, which take some seconds each.
vi.setConfig({ hookTimeout: 300_000, testTimeout: 300_000 });

const FIXTURE = fileURLToPath(
  new URL('../../../../fixtures/rshono-reactive-state/', import.meta.url),
);
const BIN = path.join(FIXTURE, 'node_modules/.bin');

/** The page's main element, as its server rendered it. */
const MAIN =
  '<main><section><h2>Clicks</h2><button type="button">Count <!-- -->6</button></section><input aria-label="Title" value="DRAFT"/><section><button type="button">Who?</button></section></main>';

/**
 * What the RSC payload of `/` hands the counter's view, the title's client, and the profile's: of
 * its user, the name it reads alone — the build the rule checked selects its props, the runtime
 * bundled in the server's bundle of each platform, of Node's preset too.
 */
const PARTS = [
  '"states":{"count":{"value":6}}',
  '"part":{"props":{"initial":"Draft"},"slots":{},"states":{}}',
  '"part":{"props":{"user":{"name":"Ada"}}',
];

/** What the profile's client does not read, which neither the page nor its payload holds. */
const UNREAD = 'ada@example.com';

/** Builds the fixture for the platform `deploy` names, refused with what it said. */
async function builtFor(target: 'node' | 'workers'): Promise<void> {
  // Of nothing an earlier build wrote: what the suite reads is this build's.
  await cleaned(FIXTURE, ['.reactive', 'dist']);
  const { code, output } = await ran(
    FIXTURE,
    { args: ['build'], bin: path.join(BIN, 'rshono') },
    { REACTIVE_TARGET: target },
  );

  expect({ code, output }).toMatchObject({ code: 0 });
}

/** The page and the RSC payload of `/` of the server at `origin`. */
async function pageOf(origin: string): Promise<{ readonly html: string; readonly rsc: string }> {
  const html = await (await fetched(`${origin}/`)).text();
  const rsc = await (await fetched(`${origin}/`, { headers: { RSC: '1' } })).text();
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

describe('an rshono application that runs no authority, through the Rspack rule', () => {
  it('renders the components on Node, as `rshono start` serves the build', async () => {
    await builtFor('node');
    const port = await freePort();
    const server = await served(FIXTURE, { args: ['start'], bin: path.join(BIN, 'rshono') }, port, {
      HOST: '127.0.0.1',
      PORT: String(port),
    });
    try {
      const page = await pageOf(server.origin);
      const { html } = page;

      expectPage(page);

      // The browser's scripts are served, which hydrate the page.
      const statuses = await scriptStatuses(server.origin, html);

      expect(Object.keys(statuses).length).toBeGreaterThan(0);
      expect(new Set(Object.values(statuses))).toStrictEqual(new Set([200]));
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
      const page = await pageOf(server.origin);
      const { html } = page;

      expectPage(page);

      // The browser's scripts are served, which hydrate the page.
      const statuses = await scriptStatuses(server.origin, html);

      expect(Object.keys(statuses).length).toBeGreaterThan(0);
      expect(new Set(Object.values(statuses))).toStrictEqual(new Set([200]));
    } finally {
      await server.close();
    }
  });
});
