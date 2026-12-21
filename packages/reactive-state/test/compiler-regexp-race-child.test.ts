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
    name: 'race-set-constructor',
    body: 'const C=await Promise.race(new Set([/x/.constructor]));return C.$1;',
    changed: true,
  },
  {
    name: 'race-constructor',
    body: 'const C=await Promise.race([/x/.constructor]);return C.$1;',
    changed: true,
  },
  {
    name: 'any-instance',
    body: 'const pattern=await Promise.any([/x/]);return pattern.constructor.$1;',
    changed: true,
  },
  {
    name: 'race-resolved-constructor',
    body: 'const C=await Promise.race([Promise.resolve(/x/.constructor)]);return C.$1;',
    changed: true,
  },
  {
    name: 'race-native-constructor-alias',
    body: 'const P=Promise;const C=await P.race([/x/.constructor]);return C.$1;',
    changed: true,
  },
  {
    name: 'race-method-alias',
    body: 'const race=Promise.race;const C=await race.call(Promise,[/x/.constructor]);return C.$1;',
    changed: true,
  },
  {
    name: 'race-known-spread',
    body: 'const values=[/x/.constructor];const C=await Promise.race([...values]);return C.$1;',
    changed: true,
  },
  {
    name: 'race-thenable-input',
    body: 'const C=await Promise.race([{then(done){done(/x/.constructor)}}]);return C.$1;',
    changed: true,
  },
  {
    name: 'race-awaited-object-field',
    body: 'const value=await Promise.race([Promise.resolve({ctor:/x/.constructor})]);return value.ctor.$1;',
    changed: true,
  },
  {
    name: 'race-unused-quiet',
    body: 'await Promise.race([/x/.constructor]);return "fixed";',
    changed: false,
  },
  {
    name: 'race-uninvoked-body-conservative',
    body: 'async function current(){const C=await Promise.race([/x/.constructor]);return C.$1;}return "fixed";',
    changed: false,
    private: true,
  },
];

describe('regexp capture owners fulfilled by native races', () => {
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
