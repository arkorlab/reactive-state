import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'borrow-reflect-helper-formal-target',
    body: 'function args(method){return [method,/x/,["y"]]};return Reflect.apply(...args(RegExp.prototype.compile)).constructor.$1;',
    changed: true,
  },
  {
    name: 'borrow-reflect-helper-saved',
    body: 'function args(){return [RegExp.prototype.compile,/x/,["y"]]};const xs=args();return Reflect.apply(...xs).constructor.$1;',
    changed: true,
  },
  {
    name: 'borrow-reflect-helper-saved-alias',
    body: 'function args(){return [RegExp.prototype.compile,/x/,["y"]]};const xs=args();const ys=xs;return Reflect.apply(...ys).constructor.$1;',
    changed: true,
  },
  {
    name: 'borrow-saved-overwrite-target',
    body: 'function args(){return [()=>0,/x/,["y"]]};const xs=args();xs[0]=RegExp.prototype.compile;return Reflect.apply(...xs).constructor.$1;',
    changed: true,
  },
  {
    name: 'borrow-saved-overwrite-receiver',
    body: 'function args(){return [RegExp.prototype.compile,{},["y"]]};const xs=args();xs[1]=/x/;return Reflect.apply(...xs).constructor.$1;',
    changed: true,
  },
  {
    name: 'borrow-saved-exposed-fake',
    body: 'function args(){return [()=>({constructor:{$1:"fixed"}}),null,[]]};const xs=args();xs[1]=null;return Reflect.apply(...xs).constructor.$1;',
    changed: false,
    private: true,
  },
] as const;

describe('regexp compile borrowed tuple aliases', () => {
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
