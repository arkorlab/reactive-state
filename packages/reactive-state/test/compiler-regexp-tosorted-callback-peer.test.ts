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
    name: 'reported',
    body: "let result='';[/x/.constructor,/x/.constructor].toSorted(ctor=>{result=ctor.$1;return 0});return result;",
    changed: true,
  },
  {
    name: 'second-argument',
    body: "let result='';[/x/.constructor,/x/.constructor].toSorted((first,second)=>{result=second.$1;return 0});return result;",
    changed: true,
  },
  {
    name: 'borrowed',
    body: "let result='';Array.prototype.toSorted.call([/x/.constructor,/x/.constructor],ctor=>{result=ctor.$1;return 0});return result;",
    changed: true,
  },
  {
    name: 'named-callback',
    body: "let result='';const compare=ctor=>{result=ctor.$1;return 0};[/x/.constructor,/x/.constructor].toSorted(compare);return result;",
    changed: true,
  },
  {
    name: 'singleton',
    body: "let result='fixed';[/x/.constructor].toSorted(ctor=>{result=ctor.$1;return 0});return result;",
    changed: false,
    private: true,
  },
  {
    name: 'hole',
    body: "let result='fixed';[/x/.constructor,,].toSorted(ctor=>{result=ctor.$1;return 0});return result;",
    changed: false,
    private: true,
  },
  {
    name: 'own-toSorted',
    body: "let result='fixed';const xs=[/x/.constructor,/x/.constructor];xs.toSorted=()=>xs;xs.toSorted(ctor=>{result=ctor.$1;return 0});return result;",
    changed: false,
    private: true,
  },
] as const;

describe('native callback binding paths and Promise boundaries', () => {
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
