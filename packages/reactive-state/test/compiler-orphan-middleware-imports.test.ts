import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const BACKGROUND = [
  "import { box } from '@/viewer-box';",
  "export { requireUser as check } from '@arkorlab/reactive-state/server';",
  "setInterval(() => { box.viewer = 'background'; }, 10);",
  'export class Marker {}',
  'export class Context { declare params: Record<string, string>; declare request: Request; }',
].join('\n');
const VALUE_GUARD = [
  "import { check } from '@/guard-background';",
  'export default async function Middleware(_context: unknown, next: () => Promise<Response>) { await check(); return next(); }',
].join('\n');
const TYPED_GUARD = [
  "import { requireUser } from '@arkorlab/reactive-state/server';",
  "import { type Marker } from '@/guard-background';",
  'export default async function Middleware(_context: unknown, next: () => Promise<Response>) {',
  '  const marker: Marker | undefined = undefined;',
  '  await requireUser();',
  '  if (marker !== undefined) return new Response(null, { status: 403 });',
  '  return next();',
  '}',
].join('\n');

const CASES = [
  { name: 'orphan guard value dependency callback', middleware: VALUE_GUARD, shared: false },
  {
    name: 'orphan inline type import still initializes',
    middleware: TYPED_GUARD,
    shared: false,
  },
  {
    name: 'orphan context type import still initializes',
    middleware: [
      "import { requireUser } from '@arkorlab/reactive-state/server';",
      "import { Context } from '@/guard-background';",
      'export default async function Middleware(context: Context, next: () => Promise<Response>) {',
      '  await requireUser();',
      "  if (context.params['projectId'] === 'blocked') return new Response(null, { status: 403 });",
      '  return next();',
      '}',
    ].join('\n'),
    shared: false,
  },
  {
    name: 'orphan envelope dependency callback',
    middleware: [
      "import { token } from '@/guard-background';",
      'export default async function Middleware(_context: unknown, next: () => Promise<Response>) {',
      '  const response = await next();',
      "  response.headers.set('X-Token', token);",
      '  return response;',
      '}',
    ].join('\n'),
    dependency: [
      "import { box } from '@/viewer-box';",
      "setInterval(() => { box.viewer = 'background'; }, 10);",
      "export const token = 'fixed';",
    ].join('\n'),
    part: 'envelope',
    shared: false,
  },
  {
    name: 'erased whole type import does not initialize',
    middleware: TYPED_GUARD.replace('import { type Marker }', 'import type { Marker }'),
    shared: true,
  },
  {
    name: 'orphan middleware body remains uncalled',
    middleware: [
      "import { requireUser } from '@arkorlab/reactive-state/server';",
      "import { box } from '@/viewer-box';",
      'export default async function Middleware(_context: unknown, next: () => Promise<Response>) {',
      '  await requireUser();',
      "  box.viewer = 'uncalled';",
      '  return next();',
      '}',
    ].join('\n'),
    shared: true,
  },
  {
    name: 'dependency callback only reads the singleton',
    middleware: VALUE_GUARD,
    dependency: BACKGROUND.replace("box.viewer = 'background'", 'void box.viewer'),
    shared: true,
  },
  {
    name: 'quiet emitted dependency keeps sharing',
    middleware: VALUE_GUARD,
    dependency: BACKGROUND.replace("setInterval(() => { box.viewer = 'background'; }, 10);", ''),
    shared: true,
  },
  {
    name: 'active middleware dependency already contributes',
    middleware: VALUE_GUARD,
    active: true,
    shared: false,
  },
] as const;

describe('initialization dependencies of emitted orphan middleware', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const app = await application({
      'viewer-box.ts': "export function box() {} box.viewer = '';",
      'guard-background.ts': 'dependency' in item ? item.dependency : BACKGROUND,
      'app/unused/middleware.ts': item.middleware,
      ...('active' in item && {
        'app/unused/page.tsx': 'export default function Page() { return <p>ordinary</p>; }',
      }),
      'app/boards/layout.tsx':
        "import type { ReactNode } from 'react'; import { box } from '@/viewer-box'; export default function Layout({children}: {children: ReactNode}) { return <section data-viewer={box.viewer}>{children}</section>; }",
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const part = 'part' in item ? item.part : 'guard';
    const registry = part === 'guard' ? 'authority.mts' : 'routes.ts';

    expect(output(compiled, app, registry)).toContain(`./middleware/app/unused.${part}`);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: item.shared });
    expect(board?.private !== undefined).toBe(!item.shared);
  });

  it('already refuses a runtime import no emitted part retains', async () => {
    const app = await application({
      'viewer-box.ts': "export function box() {} box.viewer = '';",
      'guard-background.ts': BACKGROUND,
      'app/unused/middleware.ts': [
        "import { requireUser } from '@arkorlab/reactive-state/server';",
        "import { check } from '@/guard-background';",
        'export default async function Middleware(_context: unknown, next: () => Promise<Response>) { await requireUser(); return next(); }',
      ].join('\n'),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toHaveLength(1);
    expect(compiled.refusals[0]?.reason).toContain('no extracted part retains its evaluation');
  });
});
