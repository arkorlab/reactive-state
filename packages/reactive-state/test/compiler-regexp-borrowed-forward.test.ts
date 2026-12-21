import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

interface Case {
  readonly name: string;
  readonly body: string;
  readonly changed: boolean;
  readonly private?: boolean;
}

const CASES: readonly Case[] = [
  {
    name: 'borrowed-then-omitted',
    body: 'const C=await Promise.prototype.then.call(Promise.resolve(/x/.constructor));return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-then-null',
    body: 'const C=await Promise.prototype.then.call(Promise.resolve(/x/.constructor),null);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-catch-omitted',
    body: 'const C=await Promise.prototype.catch.call(Promise.resolve(/x/.constructor));return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-catch-null',
    body: 'const C=await Promise.prototype.catch.call(Promise.resolve(/x/.constructor),null);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-finally',
    body: 'const C=await Promise.prototype.finally.call(Promise.resolve(/x/.constructor),()=>0);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-then-skipped',
    private: true,
    body: 'const C=await Promise.prototype.then.call(Promise.resolve({$1:"fixed"}),undefined,()=>/x/.constructor);return C.$1;',
    changed: false,
  },
  {
    name: 'borrowed-reject-forward',
    body: 'const C=await Promise.prototype.then.call(Promise.reject(/x/.constructor),undefined,x=>x);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-catch-handler',
    body: 'const C=await Promise.prototype.catch.call(Promise.reject(/x/.constructor),x=>x);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-then-zero',
    body: 'const C=await Promise.prototype.then.call(Promise.resolve(/x/.constructor),0);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-finally-apply',
    body: 'const C=await Promise.prototype.finally.apply(Promise.resolve(/x/.constructor),[()=>0]);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-finally-reflect',
    body: 'const C=await Reflect.apply(Promise.prototype.finally,Promise.resolve(/x/.constructor),[()=>0]);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-finally-bound',
    body: 'const f=Promise.prototype.finally.bind(Promise.resolve(/x/.constructor));const C=await f(()=>0);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-finally-double-bound',
    body: 'const f=Promise.prototype.finally.bind(Promise.resolve(/x/.constructor));const g=f.bind(Promise.resolve({$1:"fixed"}));const C=await g(()=>0);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-finally-unknown-bind',
    body: 'function args(){return [Promise.resolve(/x/.constructor)]}const f=Promise.prototype.finally.bind(...args());const C=await f(()=>0);return C.$1;',
    changed: true,
  },
];

describe('regexp capture owners returned by native continuations', () => {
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
    expect(child?.shareable).toBe(!(row.private ?? row.changed));
  });
});
