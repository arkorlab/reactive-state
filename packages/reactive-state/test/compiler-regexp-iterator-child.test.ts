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
    name: 'iterator-own-values-conservative',
    body: 'const input=[/x/.constructor];input.values=()=>({next:()=>({value:{$1:"fixed"}})});return input.values().next().value.$1;',
    changed: false,
    private: true,
  },
  {
    name: 'iterator-own-next-conservative',
    body: 'const it=[/x/.constructor].values();it.next=()=>({value:{$1:"fixed"}});return it.next().value.$1;',
    changed: false,
    private: true,
  },
  {
    name: 'iterator-array-values',
    body: 'return [/x/.constructor].values().next().value.$1;',
    changed: true,
  },
  {
    name: 'iterator-array-instance',
    body: 'return [/x/].values().next().value.constructor.$1;',
    changed: true,
  },
  {
    name: 'iterator-array-entries',
    body: 'return [/x/.constructor].entries().next().value[1].$1;',
    changed: true,
  },
  {
    name: 'iterator-array-default',
    body: 'return [/x/.constructor][Symbol.iterator]().next().value.$1;',
    changed: true,
  },
  {
    name: 'iterator-set-values',
    body: 'return new Set([/x/.constructor]).values().next().value.$1;',
    changed: true,
  },
  {
    name: 'iterator-set-keys',
    body: 'return new Set([/x/.constructor]).keys().next().value.$1;',
    changed: true,
  },
  {
    name: 'iterator-set-entries',
    body: 'return new Set([/x/.constructor]).entries().next().value[1].$1;',
    changed: true,
  },
  {
    name: 'iterator-map-values',
    body: 'return new Map([[0,/x/.constructor]]).values().next().value.$1;',
    changed: true,
  },
  {
    name: 'iterator-map-keys',
    body: 'return new Map([[/x/.constructor,0]]).keys().next().value.$1;',
    changed: true,
  },
  {
    name: 'iterator-map-entries',
    body: 'return new Map([[0,/x/.constructor]]).entries().next().value[1].$1;',
    changed: true,
  },
  {
    name: 'iterator-map-default',
    body: 'return new Map([[0,/x/.constructor]])[Symbol.iterator]().next().value[1].$1;',
    changed: true,
  },
  {
    name: 'iterator-whole-alias',
    body: 'const it=[/x/.constructor].values();return it.next().value.$1;',
    changed: true,
  },
  {
    name: 'iterator-result-alias',
    body: 'const result=[/x/.constructor].values().next();return result.value.$1;',
    changed: true,
  },
  {
    name: 'iterator-awaited-payload',
    body: 'const C=await [Promise.resolve(/x/.constructor)].values().next().value;return C.$1;',
    changed: true,
  },
  {
    name: 'iterator-advanced-cursor',
    body: 'const it=[{$1:"fixed"},/x/.constructor].values();it.next();return it.next().value.$1;',
    changed: true,
  },
  {
    name: 'iterator-unused-quiet',
    body: 'const it=[/x/.constructor].values();void it;return "fixed";',
    changed: false,
  },
];

describe('regexp capture owners selected through native iterators', () => {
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
