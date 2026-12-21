import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'unknown-direct',
    body: 'const h={};h.C=/x/.constructor;const key=String.fromCharCode(67);return h[key].$1;',
    changed: true,
  },
  {
    name: 'unknown-initial',
    body: 'const h={C:/x/.constructor};const key=String.fromCharCode(67);return h[key].$1;',
    changed: true,
  },
  {
    name: 'unknown-nested',
    body: 'const h={};h.C={nested:/x/.constructor};const key=String.fromCharCode(67);return h[key].nested.$1;',
    changed: true,
  },
  {
    name: 'unknown-nested-prefix',
    body: 'const h={inner:{}};h.inner.C=/x/.constructor;const key=String.fromCharCode(67);return h.inner[key].$1;',
    changed: true,
  },
  {
    name: 'unknown-awaited',
    body: 'const h={};h.C=Promise.resolve(/x/.constructor);const key=String.fromCharCode(67);return (await h[key]).$1;',
    changed: true,
  },
  {
    name: 'unknown-metadata',
    body: 'const h={};h.C=/x/.constructor;const key=String.fromCharCode(67);return h[key].name;',
    changed: false,
  },
  {
    name: 'unknown-prefix-spread',
    body: 'const inner={C:/x/.constructor};const h={inner:{...inner}};const key=String.fromCharCode(67);return h.inner[key].$1;',
    changed: true,
  },
] as const;

describe('regexp unknown holder selections', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const helper = `export async function currentCapture(){${row.body}}`;
    const app = await application({
      'capture.ts': helper,
      'components/capture.reactive.tsx':
        "import { currentCapture } from '@/capture'; export default async function Capture(){const value=await currentCapture();return <span>{value}</span>;}",
      'app/boards/layout.tsx':
        "import type {ReactNode} from 'react';import {cookies} from 'next/headers';import Capture from '@/components/capture.reactive';export default async function Layout({children}:{children:ReactNode}){const viewer=(await cookies()).get('viewer')?.value??'';return <section data-viewer={viewer}><Capture />{children}</section>}",
      'app/api/fixture/shared-child-counts/route.ts':
        'export function GET():Response{return new Response(null,{status:404})}',
    });
    apps.push(app);
    const native = node(
      [
        `const source=${JSON.stringify(helper)};`,
        "const {currentCapture}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));",
        "/(secret-.)/.exec('secret-a'); const before=await currentCapture();",
        "/(secret-.)/.exec('secret-b'); const after=await currentCapture();",
        'console.log(JSON.stringify({before,after}));',
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const observed = JSON.parse(native.stdout.trim()) as { before: string; after: string };

    expect(observed.before !== observed.after).toBe(row.changed);

    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    const board = result.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = result.manifest?.components['components/capture'];

    expect(board?.shared).toBe(false);
    expect(child?.shareable).toBe(!row.changed);
  });
});
