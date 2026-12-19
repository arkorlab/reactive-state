import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'direct',
    write: "Reflect.set(process,'env',{...process.env,PEER_FIXTURE_VIEWER:viewer});",
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'shadow-process',
    write:
      "const process={env:{PEER_FIXTURE_VIEWER:''}};Reflect.set(process,'env',{PEER_FIXTURE_VIEWER:viewer});",
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'shadow-reflect',
    write: 'const Reflect={set(){return true}};Reflect.set();',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'other-field',
    write: "Reflect.set(process,'PEER_NOT_ENV',viewer);",
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'readonly',
    write: 'void process.env.PEER_FIXTURE_VIEWER;',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
] as const;

describe('shared child environmental mutation', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'components/capture.reactive.tsx': `export default function Capture(){return <span>{${row.read}}</span>}`,
      'app/boards/layout.tsx': [
        "import type {ReactNode} from 'react';import {cookies} from 'next/headers';import Capture from '@/components/capture.reactive';",
        "export default async function Layout({children}:{children:ReactNode}){const viewer=(await cookies()).get('viewer')?.value??'';",
        row.write,
        'return <section><Capture />{children}</section>}',
      ].join('\n'),
      'app/api/fixture/shared-child-counts/route.ts':
        'export function GET():Response{return new Response(null,{status:404})}',
    });
    apps.push(app);
    const native = node(
      [
        `function set(viewer){${row.write}}`,
        `function read(){return ${row.read}}`,
        "const env=process.env;const prior=env.PEER_FIXTURE_VIEWER;try{delete env.PEER_FIXTURE_VIEWER;set('viewer-a');const before=read();set('viewer-b');const after=read();console.log(JSON.stringify({before,after}));}finally{process.env=env;if(prior===undefined)delete env.PEER_FIXTURE_VIEWER;else env.PEER_FIXTURE_VIEWER=prior;delete process.PEER_NOT_ENV;}",
      ].join('\n'),
      app.root,
    );

    expect({ error: native.error, status: native.status }).toStrictEqual({
      error: undefined,
      status: 0,
    });

    const observed = JSON.parse(native.stdout.trim()) as { before?: string; after?: string };

    expect(observed.before !== observed.after).toBe(row.changed);

    const result = compile(app);

    expect(result.refusals).toStrictEqual([]);

    const board = result.manifest?.routes.find(
      (route): route is RouteRegistration =>
        route.route === '/boards/[projectId]' && 'root' in route,
    );
    const child = result.manifest?.components['components/capture'];

    expect(board?.shared).toBe(false);
    expect(child?.shareable).toBe(!row.changed);
  });
});
