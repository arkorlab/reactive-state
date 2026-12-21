import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import type { NextAdapter } from 'next';
import { describe, expect, it } from 'vitest';

import { writeOutputs } from '../src/compiler/index.ts';
import { createReactiveAdapter } from '../src/next/adapter.ts';
import { routeKeyOf, type RegisteredRoute } from '../src/routing.ts';
import { application, type Application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const PAGE = 'export default function Page() { return <p>ordinary</p>; }';
const HANDLER = "export function GET() { return new Response('ordinary'); }";
const ENVELOPE =
  "import type { RouteMiddleware } from '@arkorlab/reactive-state/server'; export default (async (_context, next) => next()) satisfies RouteMiddleware;";

const CASES = [
  { name: 'case-variant App page', delivered: 'Feed', other: 'feed', kind: 'page', refused: true },
  {
    name: 'case-variant App handler',
    delivered: 'Feed',
    other: 'feed',
    kind: 'handler',
    refused: true,
  },
  {
    name: 'case-variant Pages page',
    delivered: 'Feed',
    other: 'feed',
    kind: 'pages',
    refused: true,
  },
  {
    name: 'Latin case-variant page',
    delivered: 'FÉED',
    other: 'féed',
    kind: 'page',
    refused: true,
  },
  {
    name: 'literal plus case-variant page',
    delivered: 'Feed+',
    other: 'feed+',
    kind: 'page',
    refused: true,
  },
  { name: 'same-spelling overlap', delivered: 'Feed', other: 'Feed', kind: 'page', refused: true },
  {
    name: 'different static segments',
    delivered: 'Feed',
    other: 'other',
    kind: 'page',
    refused: false,
  },
  {
    name: 'Kelvin sign is not native non-Unicode k',
    delivered: 'K',
    other: 'K',
    kind: 'page',
    refused: false,
  },
  {
    name: 'literal plus is not a regex quantifier',
    delivered: 'Feed+',
    other: 'feedd',
    kind: 'page',
    refused: false,
  },
  {
    name: 'a filesystem page precedes dynamic rewrites',
    delivered: 'Feed',
    other: 'feed',
    kind: 'static',
    refused: false,
  },
] as const;

type FreeKind = (typeof CASES)[number]['kind'];

/** An isolated valid route tree, without unrelated dynamic pages from the shared fixture. */
async function routeApplication(files: Readonly<Record<string, string>>): Promise<Application> {
  const app = await application();
  await rm(app.appDir, { recursive: true });
  const all = {
    'app/layout.tsx':
      "import type { ReactNode } from 'react'; export default function Layout({children}: {children: ReactNode}) { return <html><body>{children}</body></html>; }",
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    const destination = path.join(app.src, file);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, text);
  }
  return app;
}

/** The free route's actual file, preserving the shared first dynamic parameter name. */
function freeFile(kind: FreeKind, segment: string): string {
  const prefix = kind === 'static' ? 'x' : '[tenant]';
  if (kind === 'pages') return `pages/${prefix}/${segment}/static.tsx`;
  const member = kind === 'handler' ? 'route.ts' : 'page.tsx';
  return `app/${prefix}/${segment}/static/${member}`;
}

/** The actual adapter's generated source for a compiled route, without rebuilding or mocking it. */
async function rewriteSource(app: Application, route: string): Promise<string> {
  type BuildConfig = Parameters<NonNullable<NextAdapter['modifyConfig']>>[0];
  const configured = await createReactiveAdapter().modifyConfig?.(
    {
      cacheComponents: true,
      experimental: {},
      pageExtensions: ['tsx', 'ts', 'jsx', 'js'],
    } as BuildConfig,
    {
      nextVersion: '16.4.2',
      phase: 'phase-production-server',
      projectDir: app.root,
    },
  );
  const rewrites = await configured?.rewrites();
  const delivered = Array.isArray(rewrites) ? rewrites : (rewrites?.afterFiles ?? []);
  const source = delivered.find((each) => each.destination.includes(routeKeyOf(route)))?.source;
  if (source === undefined) throw new Error('the adapter produced no delivery rewrite');
  return source;
}

/** Delivery rewrites must not take a free dynamic route through case-variant static names. */
describe('free dynamic route shadows follow native rewrite case matching', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('classifies $name', async (item) => {
    const app = await routeApplication({
      [`app/(delivered)/[tenant]/${item.delivered}/[slug]/page.tsx`]: PAGE,
      'app/(delivered)/middleware.ts': ENVELOPE,
      [freeFile(item.kind, item.other)]: item.kind === 'handler' ? HANDLER : PAGE,
    });
    apps.push(app);
    const compiled = compile(app);
    const collisions = compiled.refusals.filter((entry) =>
      entry.reason.includes('which would take the requests of'),
    );

    expect(collisions).toHaveLength(item.refused ? 1 : 0);
    expect(compiled.refusals).toHaveLength(item.refused ? 1 : 0);
  });

  it.each([
    { segment: 'Feed', pathname: '/x/feed/static', matches: true },
    { segment: 'FÉED', pathname: '/x/féed/static', matches: true },
    { segment: 'K', pathname: '/x/K/static', matches: false },
    { segment: 'Feed+', pathname: '/x/feed+/static', matches: true },
    { segment: 'Feed+', pathname: '/x/feedd/static', matches: false },
  ])('uses the actual $segment rewrite for $pathname', async ({ segment, pathname, matches }) => {
    const app = await routeApplication({
      [`app/(delivered)/[tenant]/${segment}/[slug]/page.tsx`]: PAGE,
      'app/(delivered)/middleware.ts': ENVELOPE,
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    writeOutputs(compiled.outputs, app.out);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RegisteredRoute[];
    };
    const route = `/[tenant]/${segment}/[slug]`;

    expect(manifest.routes.some((each) => each.route === route && each.middleware.length > 0)).toBe(
      true,
    );

    const source = await rewriteSource(app, route);
    const fromProject = createRequire(path.join(app.root, 'package.json'));
    const { getPathMatch } = fromProject('next/dist/shared/lib/router/utils/path-match.js') as {
      readonly getPathMatch: (
        source: string,
        options: { readonly strict: boolean },
      ) => (pathname: string) => unknown;
    };

    expect(getPathMatch(source, { strict: true })(pathname) !== false).toBe(matches);
  });
});
