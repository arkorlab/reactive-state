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
  { name: 'pop-original', body: 'return [/x/.constructor].pop().$1;', changed: true },
  { name: 'shift-original', body: 'return [/x/.constructor].shift().$1;', changed: true },
  { name: 'pop-instance', body: 'return [/x/].pop().constructor.$1;', changed: true },
  {
    name: 'pop-borrowed',
    body: 'return Array.prototype.pop.call([/x/.constructor]).$1;',
    changed: true,
  },
  {
    name: 'shift-borrowed',
    body: 'return Array.prototype.shift.call([/x/.constructor]).$1;',
    changed: true,
  },
  {
    name: 'pop-alias',
    body: 'const values=[/x/.constructor];return values.pop().$1;',
    changed: true,
  },
  { name: 'pop-member', body: 'return [{box:/x/.constructor}].pop().box.$1;', changed: true },
  {
    name: 'pop-await',
    body: 'const C=await [Promise.resolve(/x/.constructor)].pop();return C.$1;',
    changed: true,
  },
  {
    name: 'pop-contained',
    body: 'return [Promise.resolve(/x/.constructor)].pop().$1;',
    changed: false,
    private: true,
  },
  {
    name: 'pop-fixed-slot',
    body: 'return [/x/.constructor,{$1:"fixed"}].pop().$1;',
    changed: false,
    private: true,
  },
  {
    name: 'shift-fixed-slot',
    body: 'return [{$1:"fixed"},/x/.constructor].shift().$1;',
    changed: false,
    private: true,
  },
  { name: 'pop-metadata', body: 'return [/x/.constructor].pop().name;', changed: false },
  {
    name: 'pop-own-fixed',
    body: 'const values=[/x/.constructor];values.pop=()=>({$1:"fixed"});return values.pop().$1;',
    changed: false,
    private: true,
  },
  {
    name: 'pop-conditional-own',
    body: 'function flag(){return true};const values=[{$1:"fixed"}];values.pop=()=>/x/.constructor;const xs=flag()?values:values;return xs.pop().$1;',
    changed: true,
  },
  {
    name: 'pop-conditional-fixed',
    body: 'function flag(){return true};const values=[/x/.constructor];values.pop=()=>({$1:"fixed"});const xs=flag()?values:values;return xs.pop().$1;',
    changed: false,
    private: true,
  },
] as const;

describe('regexp native array removal', () => {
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
