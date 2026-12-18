import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, output } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/** What reads the module a request loads by a computed name, and whether the request writes it. */
interface Case {
  readonly name: string;
  /** Whether the module's holder is a function. */
  readonly callable: boolean;
  /** Whether a shared child reads the holder, rather than the board's layout. */
  readonly child: boolean;
  /** Whether the request writes the holder, rather than only reading it. */
  readonly write: boolean;
}

const CASES: readonly Case[] = [
  { name: 'an ordinary retained child object', callable: false, child: true, write: true },
  { name: 'a callable child holder', callable: true, child: true, write: true },
  { name: 'an admitted document reader', callable: false, child: false, write: true },
];

function writerFiles({ callable, child, write }: (typeof CASES)[number]): Record<string, string> {
  const files: Record<string, string> = {
    'viewer-box.ts': callable
      ? "export function box() { return box.viewer; } box.viewer = '';"
      : "export const box = { viewer: '' };",
    'app/api/remember/route.ts': [
      'export async function GET(request: Request) {',
      "  const target = new URL(request.url).searchParams.get('module')!;",
      '  const { box } = await import(target);',
      write ? "  box.viewer = request.headers.get('viewer') ?? '';" : '  void box.viewer;',
      '  return new Response();',
      '}',
    ].join('\n'),
  };
  if (child) {
    files['components/computed-banner.reactive.tsx'] = [
      "import { box } from '@/viewer-box';",
      'export default function ComputedBanner() { return <p>{box.viewer}</p>; }',
    ].join('\n');
    files['components/computed-hub.reactive.tsx'] = [
      "import ComputedBanner from '@/components/computed-banner.reactive';",
      'export default function ComputedHub() { return <main><ComputedBanner /></main>; }',
    ].join('\n');
  } else {
    files['app/boards/layout.tsx'] = [
      "import type { ReactNode } from 'react';",
      "import { box } from '@/viewer-box';",
      'export default function Layout({ children }: { children: ReactNode }) {',
      '  return <section data-viewer={box.viewer}>{children}</section>;',
      '}',
    ].join('\n');
  }
  return files;
}

interface Manifest {
  readonly components: Readonly<Record<string, { readonly shareable?: boolean }>>;
  readonly routes: readonly RouteRegistration[];
}

function isPrivate(manifest: Manifest, child: boolean): boolean {
  return child
    ? manifest.components['components/computed-banner']?.shareable !== true
    : manifest.routes.find((route) => route.route === '/boards/[projectId]')?.shared === false;
}

describe('writes through computed module loads', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (test) => {
    const app = await application(writerFiles(test));
    apps.push(app);
    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as Manifest;

    expect(isPrivate(manifest, test.child)).toBe(true);
  });
});

const BOUNDARIES = [
  {
    name: 'a computed native CommonJS namespace',
    body: [
      'export function GET(request: Request) {',
      "  const target = new URL(request.url).searchParams.get('module')!;",
      '  const state = require(target);',
      "  state.box.viewer = 'private';",
      '  return new Response();',
      '}',
    ],
    shared: false,
  },
  {
    name: 'a computed load only in a browser effect',
    body: ['export function GET() { return new Response(); }'],
    browser: true,
    shared: true,
  },
  {
    name: 'a computed load during module startup',
    body: [
      "void import(process.env['WRITER_MODULE']!);",
      'export function GET() { return new Response(); }',
    ],
    shared: false,
  },
  {
    name: 'a literal dynamic import that only reads',
    body: [
      'export async function GET() {',
      "  const { box } = await import('@/viewer-box');",
      '  void box.viewer;',
      '  return new Response();',
      '}',
    ],
    shared: true,
  },
  {
    name: 'a literal CommonJS load that only reads',
    body: [
      'export function GET() {',
      "  const { box } = require('@/viewer-box');",
      '  void box.viewer;',
      '  return new Response();',
      '}',
    ],
    shared: true,
  },
  {
    name: 'a lexically shadowed computed require',
    body: [
      "function require(_target: string) { return { box: { viewer: '' } }; }",
      'export function GET(request: Request) {',
      "  const target = new URL(request.url).searchParams.get('module')!;",
      "  require(target).box.viewer = 'private';",
      '  return new Response();',
      '}',
    ],
    shared: true,
  },
  {
    name: 'request code without a module load',
    body: ['export function GET() { return new Response(); }'],
    shared: true,
  },
  {
    // What a helper answers is followed to what it returns: here, the module's value it reads.
    name: 'a helper result of a module value is followed to it',
    body: [
      "import { getBox } from '@/provider';",
      'export function GET() {',
      "  getBox().viewer = 'private';",
      '  return new Response();',
      '}',
    ],
    shared: false,
  },
] as const;

describe('computed module initialization boundaries', () => {
  const { apps, compile } = compilerApplications();

  it.each(BOUNDARIES)('$name', async (test) => {
    const app = await application({
      'viewer-box.ts': "export const box = { viewer: '' };",
      'provider.ts': [
        "import { box } from '@/viewer-box';",
        'export function getBox() { return box; }',
        "export function freshBox() { return { viewer: '' }; }",
      ].join('\n'),
      'writers/private.ts': "import { box } from '@/viewer-box'; box.viewer = 'private';",
      'app/api/remember/route.ts': test.body.join('\n'),
      'app/computed/page.tsx':
        'browser' in test
          ? [
              "'use client';",
              "import { useEffect } from 'react';",
              'export default function Page() {',
              '  useEffect(() => { void import(window.location.hash.slice(1)); }, []);',
              '  return <p>computed</p>;',
              '}',
            ].join('\n')
          : 'export default function Page() { return <p>quiet</p>; }',
      'app/boards/layout.tsx': [
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        'export default function Layout({ children }: { children: ReactNode }) {',
        '  return <section data-viewer={box.viewer}>{children}</section>;',
        '}',
      ].join('\n'),
    });
    apps.push(app);
    const done = compile(app);

    expect(done.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(done, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const board = manifest.routes.find((route) => route.route === '/boards/[projectId]');

    expect(board).toMatchObject({ shared: test.shared });
  });
});
