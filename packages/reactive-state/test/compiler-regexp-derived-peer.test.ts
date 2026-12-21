import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'implicit',
    body: 'function Base(){return /x/};class Child extends Base{};return new Child().constructor.$1;',
    changed: true,
  },
  {
    name: 'class-alias',
    body: 'function Base(){return /x/};class Child extends Base{};const Alias=Child;return new Alias().constructor.$1;',
    changed: true,
  },
  {
    name: 'multilevel',
    body: 'function Base(){return /x/};class Mid extends Base{};class Child extends Mid{};return new Child().constructor.$1;',
    changed: true,
  },
  {
    name: 'formal',
    body: 'function Base(value){return value};class Child extends Base{};return new Child(/x/).constructor.$1;',
    changed: true,
  },
  {
    name: 'reflect',
    body: 'function Base(){return /x/};class Child extends Base{};return Reflect.construct(Child,[]).constructor.$1;',
    changed: true,
  },
  {
    name: 'awaited',
    body: 'function Base(){return /x/};class Child extends Base{};return (await Promise.resolve(new Child())).constructor.$1;',
    changed: true,
  },
  {
    name: 'metadata',
    body: 'function Base(){return /x/};class Child extends Base{};return new Child().constructor.name;',
    changed: false,
  },
  {
    name: 'class-expression',
    body: 'function Base(){return /x/};return new (class extends Base {})().constructor.$1;',
    changed: true,
  },
] as const;

describe('regexp constructor return origins', () => {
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
