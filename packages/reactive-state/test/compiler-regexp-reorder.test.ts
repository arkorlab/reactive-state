import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * A row marked `conservative` is quiet natively and private here: the file reads a name that reaches a
 * prototype (`constructor`) or gives an object a `sort` of its own, so an array's `sort` may be no
 * native one, and the reader of its answer refuses.
 */
const CASES = [
  {
    name: 'sort-direct',
    body: 'return [/x/.constructor].sort()[0].$1;',
    changed: true,
  },
  {
    name: 'sort-call',
    body: 'return Array.prototype.sort.call([/x/.constructor])[0].$1;',
    changed: true,
  },
  {
    name: 'sort-apply',
    body: 'return Array.prototype.sort.apply([/x/.constructor],[])[0].$1;',
    changed: true,
  },
  {
    name: 'sort-reflect',
    body: 'return Reflect.apply(Array.prototype.sort,[/x/.constructor],[])[0].$1;',
    changed: true,
  },
  {
    name: 'sort-compare',
    body: 'const C=/x/.constructor;return [{$1:"fixed"},C].sort((a,b)=>a===C?-1:b===C?1:0)[0].$1;',
    changed: true,
  },
  {
    name: 'sort-nested',
    body: 'return [{box:/x/.constructor}].sort()[0].box.$1;',
    changed: true,
  },
  {
    name: 'sort-await',
    body: 'const C=await [Promise.resolve(/x/.constructor)].sort()[0];return C.$1;',
    changed: true,
  },
  {
    name: 'sort-at',
    body: 'return [/x/.constructor].sort().at(0).$1;',
    changed: true,
  },
  {
    name: 'reverse-direct',
    body: 'return [/x/.constructor].reverse()[0].$1;',
    changed: true,
  },
  {
    name: 'sort-own',
    body: 'const a=[/x/.constructor];a.sort=()=>[{$1:"fixed"}];return a.sort()[0].$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'sort-fake',
    body: 'const a={sort(){return [{$1:"fixed"}]}};return a.sort()[0].$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'sort-unawaited',
    body: 'return [Promise.resolve(/x/.constructor)].sort()[0].$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'sort-metadata',
    body: 'return [/x/.constructor].sort()[0].name;',
    changed: false,
  },
  {
    name: 'sort-slice',
    body: 'const C=/x/.constructor;return [C,{$1:"fixed"}].sort((a,b)=>a===C?1:b===C?-1:0).slice(1)[0].$1;',
    changed: true,
  },
  {
    name: 'sort-alias-later-write',
    body: 'const a=[{$1:"fixed"}];const s=a.sort();a[0]=/x/.constructor;return s[0].$1;',
    changed: true,
  },
] as const;

describe('regexp native array reorder selections', () => {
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
