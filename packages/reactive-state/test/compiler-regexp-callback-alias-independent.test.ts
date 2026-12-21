import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'reported',
    body: 'const read=ctor=>ctor.$1;return [/x/.constructor].map(read)[0];',
    changed: true,
  },
  {
    name: 'alias',
    body: 'const read=ctor=>ctor.$1;const alias=read;return [/x/.constructor].map(alias)[0];',
    changed: true,
  },
  {
    name: 'declaration',
    body: 'function read(ctor){return ctor.$1};return [/x/.constructor].map(read)[0];',
    changed: true,
  },
  {
    name: 'borrowed',
    body: 'const read=ctor=>ctor.$1;return Array.prototype.map.call([/x/.constructor],read)[0];',
    changed: true,
  },
  {
    name: 'instance',
    body: 'const read=rx=>rx.constructor.$1;return [/x/].map(read)[0];',
    changed: true,
  },
  {
    name: 'formal-member',
    body: 'const read=obj=>obj.box.$1;return [{box:/x/.constructor}].map(read)[0];',
    changed: true,
  },
  {
    name: 'async',
    body: 'const read=async ctor=>ctor.$1;return (await Promise.all([/x/.constructor].map(read)))[0];',
    changed: true,
  },
  {
    name: 'own-map',
    body: 'const read=ctor=>ctor.$1;const values=[/x/.constructor];values.map=()=>["fixed"];return values.map(read)[0];',
    changed: false,
    // Quiet natively; private here, where the file gives an array a `map` of its own and the reader refuses.
    shareable: false,
  },
  {
    name: 'async-contained',
    body: 'const read=async ctor=>ctor.$1;return [/x/.constructor].map(read)[0].constructor.name;',
    changed: false,
    // The executed callback reads a capture even when only fixed Promise metadata is returned.
    shareable: false,
  },
] as const;

describe('native callback aliases retain capture inputs', () => {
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
    expect(child?.shareable).toBe('shareable' in row ? row.shareable : !row.changed);
  });
});
