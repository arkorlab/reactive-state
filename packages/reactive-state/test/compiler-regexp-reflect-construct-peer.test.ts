import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'reflect-construct-direct',
    body: 'return Reflect.construct(/x/.constructor,[]).constructor.$1;',
    changed: true,
  },
  {
    name: 'reflect-construct-alias',
    body: 'const C=/x/.constructor;const build=Reflect.construct;return build(C,[]).constructor.$1;',
    changed: true,
  },
  {
    name: 'reflect-construct-call',
    body: 'return Reflect.construct.call(Reflect,/x/.constructor,[]).constructor.$1;',
    changed: true,
  },
  {
    name: 'reflect-construct-apply',
    body: 'return Reflect.apply(Reflect.construct,Reflect,[/x/.constructor,[]]).constructor.$1;',
    changed: true,
  },
  {
    name: 'reflect-construct-subclass',
    body: 'class Pattern extends /x/.constructor {};return Reflect.construct(Pattern,[]).constructor.$1;',
    changed: true,
  },
  {
    name: 'reflect-construct-newtarget',
    body: 'class Pattern extends /x/.constructor {};return Reflect.construct(/x/.constructor,[],Pattern).constructor.$1;',
    changed: true,
  },
  {
    name: 'reflect-construct-await',
    body: 'const v=await Promise.resolve(Reflect.construct(/x/.constructor,[]));return v.constructor.$1;',
    changed: true,
  },
  {
    name: 'reflect-construct-metadata',
    body: 'return Reflect.construct(/x/.constructor,[]).constructor.name;',
    changed: false,
  },
  {
    name: 'reflect-construct-replaced',
    body: 'Reflect.construct=()=>({constructor:{$1:"fixed"}});return Reflect.construct(/x/.constructor,[]).constructor.$1;',
    changed: false,
    private: true,
  },
  {
    name: 'reflect-construct-spread',
    body: 'const args=[/x/.constructor,[]];return Reflect.construct(...args).constructor.$1;',
    changed: true,
  },
  {
    name: 'reflect-construct-bound',
    body: 'const build=Reflect.construct.bind(Reflect,/x/.constructor,[]);return build().constructor.$1;',
    changed: true,
  },
] as const;

describe('regexp reflected construction', () => {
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
