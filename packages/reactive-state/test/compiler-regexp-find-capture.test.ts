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
    name: 'find-original',
    body: 'return [/x/.constructor].find(()=>true).$1;',
    changed: true,
  },
  {
    name: 'find-instance',
    body: 'return [/x/].find(()=>true).constructor.$1;',
    changed: true,
  },
  {
    name: 'find-last',
    body: 'return [/x/.constructor].findLast(()=>true).$1;',
    changed: true,
  },
  {
    name: 'find-alias',
    body: 'const a=[/x/.constructor];return a.find(()=>true).$1;',
    changed: true,
  },
  {
    name: 'find-borrowed',
    body: 'return Array.prototype.find.call([/x/.constructor],()=>true).$1;',
    changed: true,
  },
  {
    name: 'find-last-borrowed',
    body: 'return Array.prototype.findLast.call([/x/.constructor],()=>true).$1;',
    changed: true,
  },
  {
    name: 'find-false',
    body: 'return [/x/.constructor].find(()=>false)?.$1;',
    changed: false,
    private: true,
  },
  {
    name: 'find-async-false',
    body: 'return [/x/.constructor].find(async()=>false).$1;',
    changed: true,
  },
  {
    name: 'find-metadata',
    body: 'return [/x/.constructor].find(()=>true).name;',
    changed: false,
  },
  {
    name: 'find-own-fixed',
    body: 'const a=[/x/.constructor];a.find=()=>({$1:"fixed"});return a.find(()=>true).$1;',
    changed: false,
    private: true,
  },
  {
    name: 'find-conditional-own',
    body: 'function choose(){return true};const a=[{$1:"fixed"}];a.find=()=>/x/.constructor;const b=[{$1:"fixed"}];const xs=choose()?a:b;return xs.find(()=>false).$1;',
    changed: true,
  },
  {
    name: 'find-first-fixed-sibling',
    body: 'return [{$1:"fixed"},/x/.constructor].find(()=>true).$1;',
    changed: false,
    private: true,
  },
] as const;

describe('regexp native array find selection', () => {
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
