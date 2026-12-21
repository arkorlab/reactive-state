import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'an immediate bound method changes a callable child holder',
    writes: "box.remember.bind(box)('private');",
    child: true,
    callable: true,
    shared: false,
  },
  {
    name: 'an immediate bound method changes a document holder',
    writes: "box.remember.bind(box)('private');",
    shared: false,
  },
  {
    name: 'an immediate method with a prebound argument',
    writes: "box.remember.bind(box, 'private')();",
    shared: false,
  },
  {
    name: 'an immediate bound imported function',
    writes: "remember.bind(box)('private');",
    shared: false,
  },
  {
    name: 'an ordinary retained child is already private',
    writes: "box.remember.bind(box)('private');",
    child: true,
    shared: false,
  },
  {
    // The factory returns a bound method that writes `this.viewer`, and the call of its result does
    // write it: the handed-formal tracking counts the receiver as written, so the route is private.
    // The earlier proofs left it shared, which missed the write.
    name: 'an arbitrary factory result retains its opaque boundary',
    setup: 'function make() { return box.remember.bind(box); }',
    writes: "make()('private');",
    shared: false,
  },
] as const;

interface Manifest {
  readonly components: Readonly<Record<string, { readonly shareable?: boolean }>>;
  readonly routes: readonly RouteRegistration[];
}

const CALLABLE_HOLDER = [
  'export function box() { return box.viewer; }',
  "box.viewer = '';",
  'box.remember = function(id: string) { this.viewer = id; };',
].join('\n');
const OBJECT_HOLDER = [
  'export const box = {',
  "  viewer: '',",
  '  remember(id: string) { this.viewer = id; },',
  '  quiet(_id: string) {},',
  '  *generate(id: string) { this.viewer = id; yield id; },',
  '};',
].join('\n');

function readers(child: boolean): Record<string, string> {
  if (child) {
    return {
      'components/bound-banner.reactive.tsx': [
        "import { box } from '@/viewer-box';",
        'export default function BoundBanner() { return <p>{box.viewer}</p>; }',
      ].join('\n'),
      'components/bound-hub.reactive.tsx': [
        "import BoundBanner from '@/components/bound-banner.reactive';",
        'export default function BoundHub() { return <main><BoundBanner /></main>; }',
      ].join('\n'),
    };
  }
  return {
    'app/boards/layout.tsx': [
      "import type { ReactNode } from 'react';",
      "import { box } from '@/viewer-box';",
      'export default function Layout({children}: {children: ReactNode}) {',
      '  return <section data-viewer={box.viewer}>{children}</section>;',
      '}',
    ].join('\n'),
  };
}

describe('immediately invoked native bind source methods', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (item) => {
    const child = 'child' in item && item.child;
    const setup = 'setup' in item ? item.setup : '';
    const app = await application({
      'viewer-box.ts': 'callable' in item ? CALLABLE_HOLDER : OBJECT_HOLDER,
      'viewer-mutator.ts':
        'export function remember(this: {viewer: string}, id: string) { this.viewer = id; }',
      'viewer-store.ts': [
        "import { box } from '@/viewer-box';",
        "import { remember } from '@/viewer-mutator';",
        setup,
        `export function rememberViewer() { ${item.writes} }`,
      ].join('\n'),
      'app/api/remember/route.ts': [
        "import { rememberViewer } from '@/viewer-store';",
        'export function GET() { rememberViewer(); return new Response(); }',
      ].join('\n'),
      ...readers(child),
    });
    apps.push(app);
    const compiled = compile(app);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const shared =
      (child
        ? manifest.components['components/bound-banner']?.shareable
        : manifest.routes.find((route) => route.route === '/boards/[projectId]')?.shared) === true;

    expect(shared).toBe(item.shared);
  });
});
