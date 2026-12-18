import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * A row marked `conservative` is quiet natively and private here: the file reads a name that reaches a prototype (`constructor`) or gives an object a method of the name, so an array's method may be no
 * native one, and the reader of its answer refuses.
 */
const CASES = [
  {
    name: 'at-conditional-own-positive',
    body: 'function flag(){return true};const left=[{$1:"fixed"}];left.at=()=>/x/.constructor;const a=flag()?left:left;return a.at(0).$1;',
    changed: true,
  },
  {
    name: 'at-conditional-own',
    body: 'function flag(){return true};const left=[/x/.constructor];left.at=()=>({$1:"fixed"});const a=flag()?left:left;return a.at(0).$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'at-conditional-missing',
    body: 'function flag(){return true};const a=flag()?[/x/.constructor]:[/y/.constructor];return a.at(5)?.$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'at-conditional-promise',
    body: 'function flag(){return true};const a=flag()?[Promise.resolve(/x/.constructor)]:[Promise.resolve(/y/.constructor)];return a.at(0).$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'at-conditional-second',
    body: 'function flag(){return false};const C=/x/.constructor;const a=flag()?[C,{$1:"fixed"}]:[{$1:"fixed"},C];return a.at(1).$1;',
    changed: true,
  },
  {
    name: 'at-conditional-fixed-index',
    body: 'function flag(){return true};const C=/x/.constructor;const a=flag()?[{$1:"fixed"},C]:[{$1:"other"},C];return a.at(0).$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'at-conditional-instance',
    body: 'function flag(){return true};const a=flag()?[/x/]:[/y/];return a.at(0).constructor.$1;',
    changed: true,
  },
  {
    name: 'at-one-conditional',
    body: 'function flag(){return true};const a0=[/x/.constructor];const a1=flag()?a0:a0;return a1.at(0).$1;',
    changed: true,
  },
  {
    name: 'at-shared-conditional-dag',
    body: 'function flag(){return true};const a0=[/x/.constructor];const a1=flag()?a0:a0;const a2=flag()?a1:a1;const a3=flag()?a2:a2;const a4=flag()?a3:a3;const a5=flag()?a4:a4;const a6=flag()?a5:a5;const a7=flag()?a6:a6;const a8=flag()?a7:a7;const a9=flag()?a8:a8;const a10=flag()?a9:a9;const a11=flag()?a10:a10;const a12=flag()?a11:a11;const a13=flag()?a12:a12;const a14=flag()?a13:a13;const a15=flag()?a14:a14;const a16=flag()?a15:a15;const a17=flag()?a16:a16;const a18=flag()?a17:a17;return a18.at(0).$1;',
    changed: true,
  },
  {
    name: 'at-borrowed',
    body: 'return Array.prototype.at.call([/x/.constructor],0).$1;',
    changed: true,
  },
  {
    name: 'at-borrowed-instance',
    body: 'return Array.prototype.at.call([/x/],0).constructor.$1;',
    changed: true,
  },
  {
    name: 'at-cycle',
    body: 'const a=[];a.push(a);return a.at(0).at(0).constructor.$1;',
    changed: false,
    conservative: true,
  },

  { name: 'at-direct', body: 'return [/x/.constructor].at(0).$1;', changed: true },
  { name: 'at-instance', body: 'return [/x/].at(0).constructor.$1;', changed: true },
  { name: 'at-index', body: 'return [{$1:"fixed"},/x/.constructor].at(1).$1;', changed: true },
  {
    name: 'at-fresh',
    body: 'return [{$1:"fixed"},/x/.constructor].at(0).$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'at-missing',
    body: 'return [/x/.constructor].at(9)?.$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'at-own',
    body: 'const a=[/x/.constructor];a.at=()=>({$1:"fixed"});return a.at(0).$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'at-promise',
    body: 'return [Promise.resolve(/x/.constructor)].at(0).$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'at-generator',
    body: 'function* source(){return /x/.constructor}return [source()].at(0).$1;',
    changed: false,
    conservative: true,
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
    expect(child?.shareable).toBe(!(row.changed || ('conservative' in row && row.conservative)));
  });
});
