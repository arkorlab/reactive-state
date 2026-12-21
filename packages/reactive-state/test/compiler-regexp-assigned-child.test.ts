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
    name: 'assigned-growing-selection-cycle-conservative',
    body: 'function flag(){return false}let C={a:{},ctor:{$1:"fixed"}};if(flag())({a:C}=C);return C.ctor.$1;',
    changed: false,
    private: true,
  },
  {
    name: 'assigned-fixed-selection-cycle-conservative',
    body: 'let C={a:{$1:"fixed"}};({a:C}=C);return C.$1;',
    changed: false,
    private: true,
  },
  {
    name: 'assigned-referenced-closure-conservative',
    body: 'let C;function set(){C=/x/.constructor}void set;return C?.$1;',
    changed: false,
    private: true,
  },
  {
    name: 'assigned-awaited-object-member',
    body: 'let p=Promise.resolve({ctor:{$1:"fixed"}});p=Promise.resolve({ctor:/x/.constructor});const value=await p;return value.ctor.$1;',
    changed: true,
  },
  {
    name: 'assigned-awaited-object-instance',
    body: 'let p;p=Promise.resolve({rx:/x/});const value=await p;return value.rx.constructor.$1;',
    changed: true,
  },
  {
    name: 'assigned-awaited-direct-member',
    body: 'let p;p=Promise.resolve({ctor:/x/.constructor});return (await p).ctor.$1;',
    changed: true,
  },
  {
    name: 'assigned-constructor',
    body: 'let C;C=/x/.constructor;return C.$1;',
    changed: true,
  },
  {
    name: 'assigned-instance',
    body: 'let pattern;pattern=/x/;return pattern.constructor.$1;',
    changed: true,
  },
  {
    name: 'assigned-constructor-chain',
    body: 'let C;C=/x/.constructor;let D;D=C;return D.$1;',
    changed: true,
  },
  {
    name: 'assigned-holder-member',
    body: 'let owner;owner={ctor:/x/.constructor};return owner.ctor.$1;',
    changed: true,
  },
  {
    name: 'assigned-destructured-constructor',
    body: 'let C;({ctor:C}={ctor:/x/.constructor});return C.$1;',
    changed: true,
  },
  {
    name: 'assigned-logical-constructor',
    body: 'let C;C??=/x/.constructor;return C.$1;',
    changed: true,
  },
  {
    name: 'assigned-awaited-promise',
    body: 'let C;C=Promise.resolve(/x/.constructor);return (await C).$1;',
    changed: true,
  },
  {
    name: 'assigned-awaited-helper',
    body: 'async function ctor(){return /x/.constructor}let C;C=ctor();return (await C).$1;',
    changed: true,
  },
  {
    name: 'assigned-captured-closure',
    body: 'let C;function set(){C=/x/.constructor}set();return C.$1;',
    changed: true,
  },
  {
    name: 'assigned-unused-quiet',
    body: 'let C;C=/x/.constructor;void C;return "fixed";',
    changed: false,
  },
];

describe('assigned RegExp capture owners', () => {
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
