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
    name: 'then-formal',
    body: 'const C=await Promise.resolve(/x/.constructor).then(value=>value);return C.$1;',
    changed: true,
  },
  {
    name: 'then-formal-member',
    body: 'const C=await Promise.resolve({box:/x/.constructor}).then(value=>value.box);return C.$1;',
    changed: true,
  },
  {
    name: 'catch-formal',
    body: 'const C=await Promise.reject(/x/.constructor).catch(value=>value);return C.$1;',
    changed: true,
  },
  {
    name: 'catch-formal-member',
    body: 'const C=await Promise.reject({box:/x/.constructor}).catch(value=>value.box);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-then',
    body: 'const C=await Promise.prototype.then.call(Promise.resolve(0),()=>/x/.constructor);return C.$1;',
    changed: true,
  },
  {
    name: 'borrowed-catch',
    body: 'const C=await Promise.prototype.catch.call(Promise.reject(0),()=>/x/.constructor);return C.$1;',
    changed: true,
  },

  {
    name: 'then-constructor-return',
    body: 'const C=await Promise.resolve(0).then(()=>/x/.constructor);return C.$1;',
    changed: true,
  },
  {
    name: 'then-instance-return',
    body: 'const rx=await Promise.resolve(0).then(()=>/x/);return rx.constructor.$1;',
    changed: true,
  },
  {
    name: 'then-async-callback',
    body: 'const C=await Promise.resolve(0).then(async()=>/x/.constructor);return C.$1;',
    changed: true,
  },
  {
    name: 'then-promise-callback',
    body: 'const C=await Promise.resolve(0).then(()=>Promise.resolve(/x/.constructor));return C.$1;',
    changed: true,
  },
  {
    name: 'catch-rejected-return',
    body: 'const C=await Promise.reject(0).catch(()=>/x/.constructor);return C.$1;',
    changed: true,
  },
  {
    name: 'then-rejection-return',
    body: 'const C=await Promise.reject(0).then(undefined,()=>/x/.constructor);return C.$1;',
    changed: true,
  },
  {
    name: 'then-no-handler-forwarding',
    body: 'const C=await Promise.resolve(/x/.constructor).then();return C.$1;',
    changed: true,
  },
  {
    name: 'then-noncallable-forwarding',
    body: 'const C=await Promise.resolve(/x/.constructor).then(null);return C.$1;',
    changed: true,
  },
  {
    name: 'finally-keeps-receiver',
    body: 'const C=await Promise.resolve(/x/.constructor).finally(()=>0);return C.$1;',
    changed: true,
  },
  {
    name: 'then-receiver-alias',
    body: 'const promise=Promise.resolve(0);const C=await promise.then(()=>/x/.constructor);return C.$1;',
    changed: true,
  },
  {
    name: 'then-object-member',
    body: 'const value=await Promise.resolve(0).then(()=>({ctor:/x/.constructor}));return value.ctor.$1;',
    changed: true,
  },
  {
    name: 'then-metadata-quiet',
    body: 'const C=await Promise.resolve(0).then(()=>/x/.constructor);return C.name;',
    changed: false,
  },
  {
    name: 'then-replaced-native-method-conservative',
    body: 'const promise=Promise.resolve(0);promise.then=()=>({$1:"fixed"});const C=await promise.then(()=>/x/.constructor);return C.$1;',
    changed: false,
    private: true,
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
