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
    name: 'selected-boundary-promise-direct',
    body: 'const C=await (await Promise.resolve(/x/.constructor).then(v=>({box:Promise.resolve(v)}))).box;return C.$1;',
    changed: true,
  },
  {
    name: 'selected-boundary-promise-alias',
    body: 'const outer=await Promise.resolve(/x/.constructor).then(v=>({box:Promise.resolve(v)}));const selected=outer.box;const C=await selected;return C.$1;',
    changed: true,
  },
  {
    name: 'selected-boundary-promise-adopt',
    body: 'const outer=await Promise.resolve(/x/.constructor).then(v=>({box:Promise.resolve(Promise.resolve(v))}));const C=await outer.box;return C.$1;',
    changed: true,
  },
  {
    name: 'then-wrapper-formal-field',
    body: 'const box=await Promise.resolve(/x/.constructor).then(value=>({ctor:value}));return box.ctor.$1;',
    changed: true,
  },
  {
    name: 'then-wrapper-nested-formal-field',
    body: 'const box=await Promise.resolve({ctor:/x/.constructor}).then(value=>({nested:{ctor:value.ctor}}));return box.nested.ctor.$1;',
    changed: true,
  },
  {
    name: 'then-wrapper-async-formal-field',
    body: 'const box=await Promise.resolve(/x/.constructor).then(async value=>({ctor:value}));return box.ctor.$1;',
    changed: true,
  },
  {
    name: 'then-wrapper-promise-formal-field',
    body: 'const box=await Promise.resolve(/x/.constructor).then(value=>Promise.resolve({ctor:value}));return box.ctor.$1;',
    changed: true,
  },
  {
    name: 'then-wrapper-alias-formal-field',
    body: 'const box=await Promise.resolve(/x/.constructor).then(value=>{const answer={ctor:value};return answer});return box.ctor.$1;',
    changed: true,
  },
  {
    name: 'catch-wrapper-formal-field',
    body: 'const box=await Promise.reject(/x/.constructor).catch(value=>({ctor:value}));return box.ctor.$1;',
    changed: true,
  },
  {
    name: 'borrowed-then-wrapper-formal-field',
    body: 'const box=await Promise.prototype.then.call(Promise.resolve(/x/.constructor),value=>({ctor:value}));return box.ctor.$1;',
    changed: true,
  },
  {
    name: 'then-wrapper-await-selected-promise',
    body: 'const box=await Promise.resolve(/x/.constructor).then(value=>({ctor:Promise.resolve(value)}));const C=await box.ctor;return C.$1;',
    changed: true,
  },
  {
    name: 'then-wrapper-metadata-quiet',
    body: 'const box=await Promise.resolve(/x/.constructor).then(value=>({ctor:value}));return box.ctor.name;',
    changed: false,
  },
];

describe('regexp capture owners in continuation callback wrappers', () => {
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
