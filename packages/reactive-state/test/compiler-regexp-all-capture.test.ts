import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'all-set-fixed-sibling-conservative',
    body: 'const values=await Promise.all(new Set([{$1:"fixed"},/x/.constructor]));return values[0].$1;',
    changed: false,
    private: true,
  },

  {
    name: 'all-set-duplicate',
    body: 'const values=await Promise.all(new Set([0,0,/x/.constructor]));return values[1].$1;',
    changed: true,
  },

  {
    name: 'all-index-one',
    body: 'const values=await Promise.all([{$1:"fixed"},/x/.constructor]);return values[1].$1;',
    changed: true,
  },
  {
    name: 'all-string-one',
    body: 'const values=await Promise.all([{$1:"fixed"},/x/.constructor]);return values["1"].$1;',
    changed: true,
  },
  {
    name: 'all-string-name-quiet',
    body: 'const values=await Promise.all([/x/.constructor]);return values.length.toString();',
    changed: false,
  },

  {
    name: 'all-original',
    body: 'const values=await Promise.all([/x/.constructor]);return values[0].$1;',
    changed: true,
  },
  {
    name: 'all-direct',
    body: 'return (await Promise.all([/x/.constructor]))[0].$1;',
    changed: true,
  },
  {
    name: 'all-promise',
    body: 'const values=await Promise.all([Promise.resolve(/x/.constructor)]);return values[0].$1;',
    changed: true,
  },
  {
    name: 'all-instance',
    body: 'const values=await Promise.all([/x/]);return values[0].constructor.$1;',
    changed: true,
  },
  {
    name: 'all-alias',
    body: 'const all=Promise.all;const values=await all.call(Promise,[/x/.constructor]);return values[0].$1;',
    changed: true,
  },
  {
    name: 'all-unknown-index',
    body: 'function index(){return 0};const values=await Promise.all([/x/.constructor]);return values[index()].$1;',
    changed: true,
  },
  {
    name: 'all-destructure',
    body: 'const [C]=await Promise.all([/x/.constructor]);return C.$1;',
    changed: true,
  },
  {
    name: 'all-set',
    body: 'const values=await Promise.all(new Set([/x/.constructor]));return values[0].$1;',
    changed: true,
  },
  {
    name: 'all-nested',
    body: 'const values=await Promise.all([{box:/x/.constructor}]);return values[0].box.$1;',
    changed: true,
  },
  {
    name: 'all-selected-await',
    body: 'const values=await Promise.all([{box:Promise.resolve(/x/.constructor)}]);const C=await values[0].box;return C.$1;',
    changed: true,
  },
  {
    name: 'all-metadata',
    body: 'const values=await Promise.all([/x/.constructor]);return values[0].name;',
    changed: false,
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
    expect(child?.shareable).toBe(!(row.changed || ('private' in row && row.private)));
  });
});
