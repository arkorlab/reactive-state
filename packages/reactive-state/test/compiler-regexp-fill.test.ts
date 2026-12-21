import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

/**
 * A row marked `conservative` is quiet natively and private here: the file reads a name that reaches a
 * prototype (`constructor`) or gives an object a `fill` of its own, so an array's `fill` may be no
 * native one, and the reader of its answer refuses.
 */
const CASES = [
  {
    name: 'fill-original',
    body: 'const C=/x/.constructor;return [C].fill(C)[0].$1;',
    changed: true,
  },
  {
    name: 'fill-introduced',
    body: 'return [{$1:"fixed"}].fill(/x/.constructor)[0].$1;',
    changed: true,
  },
  {
    name: 'fill-nested',
    body: 'return [{box:{$1:"fixed"}}].fill({box:/x/.constructor})[0].box.$1;',
    changed: true,
  },
  {
    name: 'fill-call',
    body: 'return Array.prototype.fill.call([{$1:"fixed"}],/x/.constructor)[0].$1;',
    changed: true,
  },
  {
    name: 'fill-apply',
    body: 'return Array.prototype.fill.apply([{$1:"fixed"}],[/x/.constructor])[0].$1;',
    changed: true,
  },
  {
    name: 'fill-reflect',
    body: 'return Reflect.apply(Array.prototype.fill,[{$1:"fixed"}],[/x/.constructor])[0].$1;',
    changed: true,
  },
  {
    name: 'fill-at',
    body: 'return [{$1:"fixed"}].fill(/x/.constructor).at(0).$1;',
    changed: true,
  },
  {
    name: 'fill-await',
    body: 'return (await [Promise.resolve({$1:"fixed"})].fill(Promise.resolve(/x/.constructor))[0]).$1;',
    changed: true,
  },
  {
    name: 'fill-copy',
    body: 'return [...[{$1:"fixed"}].fill(/x/.constructor)][0].$1;',
    changed: true,
  },
  {
    name: 'fill-inplace',
    body: 'const a=[{$1:"fixed"}];a.fill(/x/.constructor);return a[0].$1;',
    changed: true,
  },
  {
    name: 'fill-unawaited',
    body: 'return [Promise.resolve({$1:"fixed"})].fill(Promise.resolve(/x/.constructor))[0].$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'fill-noop',
    body: 'return [{$1:"fixed"}].fill(/x/.constructor,0,0)[0].$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'fill-disjoint',
    body: 'return [/x/.constructor,{$1:"fixed"}].fill(/x/.constructor,0,1)[1].$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'fill-own',
    body: 'const a=[/x/.constructor];a.fill=()=>[{$1:"fixed"}];return a.fill(/x/.constructor)[0].$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'fill-fake',
    body: 'const a={fill(){return [{$1:"fixed"}]}};return a.fill()[0].$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'fill-empty',
    body: 'return ([]).fill(/x/.constructor)[0]?.$1;',
    changed: false,
    conservative: true,
  },
  {
    name: 'fill-negative-at',
    body: 'return [{$1:"fixed"}].fill(/x/.constructor).at(-1).$1;',
    changed: true,
  },
  {
    name: 'fill-later-assignment',
    body: 'const a=[{$1:"fixed"}];const b=a.fill({$1:"fixed"});a[0]=/x/.constructor;return b[0].$1;',
    changed: true,
  },
  {
    name: 'fill-copy-before-assignment',
    body: 'const a=[{$1:"fixed"}];const b=[...a.fill({$1:"fixed"})];a[0]=/x/.constructor;return b[0].$1;',
    changed: false,
    conservative: true,
  },
] as const;

describe('regexp native array fill capture sources', () => {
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
