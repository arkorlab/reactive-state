import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'helper-formal-member',
    body: 'function identity(value){return value.ctor}return identity({ctor:/x/.constructor}).$1;',
    changed: true,
  },
  {
    name: 'helper-formal-member-instance',
    body: 'function identity(value){return value.pattern}return identity({pattern:/x/}).constructor.$1;',
    changed: true,
  },
  {
    name: 'helper-formal',
    body: 'function identity(value){return value}return identity(/x/.constructor).$1;',
    changed: true,
  },
  {
    name: 'helper-formal-instance',
    body: 'function identity(value){return value}return identity(/x/).constructor.$1;',
    changed: true,
  },
  {
    name: 'helper-instance',
    body: 'function pattern(){return /x/}return pattern().constructor.$1;',
    changed: true,
  },
  {
    name: 'helper-instance-async',
    body: 'async function pattern(){return /x/}return pattern().constructor.name;',
    changed: false,
  },
  {
    name: 'helper-instance-generator',
    body: 'function* pattern(){return /x/}return pattern().constructor.name;',
    changed: false,
  },

  {
    name: 'helper-original',
    body: 'function ctor(){return /x/.constructor}return ctor().$1;',
    changed: true,
  },
  {
    name: 'helper-unused',
    body: 'function ctor(){return /x/.constructor}void ctor;return "fixed";',
    changed: false,
  },
] as const;

describe('imported RegExp constructor bindings', () => {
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
