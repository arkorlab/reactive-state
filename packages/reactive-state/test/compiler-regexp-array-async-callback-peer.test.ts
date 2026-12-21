import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'reported',
    body: 'return (await Promise.all([/x/.constructor].map(async ctor=>ctor.$1)))[0];',
    changed: true,
  },
  {
    name: 'direct-await',
    body: 'return await [/x/.constructor].map(async ctor=>ctor.$1)[0];',
    changed: true,
  },
  {
    name: 'after-await',
    body: 'return (await Promise.all([/x/.constructor].map(async ctor=>{await Promise.resolve();return ctor.$1})))[0];',
    changed: true,
  },
  {
    name: 'instance',
    body: 'return (await Promise.all([/x/].map(async rx=>rx.constructor.$1)))[0];',
    changed: true,
  },
  {
    name: 'borrowed',
    body: 'return (await Promise.all(Array.prototype.map.call([/x/.constructor],async ctor=>ctor.$1)))[0];',
    changed: true,
  },
  {
    name: 'member',
    body: 'return (await Promise.all([{item:/x/.constructor}].map(async item=>item.item.$1)))[0];',
    changed: true,
  },
  {
    name: 'contained',
    body: 'return (await Promise.all([Promise.resolve(/x/.constructor)].map(async ctor=>ctor.$1)))[0];',
    changed: false,
    // Private all the same: the file reads `constructor`, so an array's `map` may be no native one.
    conservative: true,
  },
  {
    name: 'own-fake',
    body: 'const values={map(){return [Promise.resolve("fixed")]}};return (await Promise.all(values.map(async ctor=>ctor.$1)))[0];',
    changed: false,
    // Private all the same: a file that gives an object a `map` of its own may give an array one.
    conservative: true,
  },
  {
    name: 'metadata',
    body: 'return (await Promise.all([/x/.constructor].map(async ctor=>ctor.name)))[0];',
    changed: false,
  },
] as const;

describe('native async Array callback capture origins', () => {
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
    expect(child?.shareable).toBe(!(row.changed || ('conservative' in row && row.conservative)));
  });
});
