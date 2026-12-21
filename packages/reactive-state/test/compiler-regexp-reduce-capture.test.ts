import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * A row marked `private` is quiet natively and private here: the file reads a name that reaches a
 * prototype (`constructor`) or gives an array a method of its own, so the array method its source
 * names may be no native one, and the reader of its answer refuses.
 */
const CASES = [
  {
    name: 'reduce-original',
    body: 'return [/x/.constructor].reduce((_,ctor)=>ctor).$1;',
    changed: true,
  },
  {
    name: 'reduce-right-single',
    body: 'return [/x/.constructor].reduceRight((_,ctor)=>ctor).$1;',
    changed: true,
  },
  {
    name: 'reduce-borrowed',
    body: 'return Array.prototype.reduce.call([/x/.constructor],(_,ctor)=>ctor).$1;',
    changed: true,
  },
  {
    name: 'reduce-initial-empty',
    body: 'return [].reduce((_,v)=>v,/x/.constructor).$1;',
    changed: true,
  },
  {
    name: 'reduce-current',
    body: 'return [0,/x/.constructor].reduce((_,v)=>v).$1;',
    changed: true,
  },
  {
    name: 'reduce-accumulator',
    body: 'return [/x/.constructor,0].reduce((a,_v)=>a).$1;',
    changed: true,
  },
  {
    name: 'reduce-explicit',
    body: 'return [0].reduce((_,v)=>/x/.constructor,{$1:"fixed"}).$1;',
    changed: true,
  },
  {
    name: 'reduce-first-fixed',
    body: 'return [{$1:"fixed"},/x/.constructor].reduce((a,_v)=>a).$1;',
    changed: false,
    private: true,
  },
  {
    name: 'reduce-callback-fixed',
    body: 'return [0].reduce(()=>({$1:"fixed"}),/x/.constructor).$1;',
    changed: false,
    private: true,
  },
  {
    name: 'reduce-sibling-fixed',
    body: 'return [/x/.constructor,{$1:"fixed"}].reduce((_,v)=>v).$1;',
    changed: false,
    private: true,
  },
  {
    name: 'reduce-metadata',
    body: 'return [/x/.constructor].reduce((_,v)=>v).name;',
    changed: false,
  },
  {
    name: 'reduce-own-fixed',
    body: 'const a=[/x/.constructor];a.reduce=()=>({$1:"fixed"});return a.reduce((_,v)=>v).$1;',
    changed: false,
    private: true,
  },
] as const;

describe('regexp native array reduction', () => {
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
    expect(child?.shareable).toBe(!(row.changed || ('private' in row && row.private)));
  });
});
