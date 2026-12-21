import { describe, expect, it } from 'vitest';

import type { RouteRegistration } from '../src/routing.ts';
import { application, node } from './fixtures/application.ts';
import { compilerApplications } from './support/compiler-applications.ts';

const CASES = [
  {
    name: 'named-read',
    writerImport: '',
    write: 'process.env.PEER_FIXTURE_VIEWER=viewer;',
    childImport: "import {env} from 'node:process';",
    read: 'env.PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'default-read',
    writerImport: '',
    write: 'process.env.PEER_FIXTURE_VIEWER=viewer;',
    childImport: "import runtime from 'node:process';",
    read: 'runtime.env.PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'namespace-read',
    writerImport: '',
    write: 'process.env.PEER_FIXTURE_VIEWER=viewer;',
    childImport: "import * as space from 'node:process';",
    read: 'space.env.PEER_FIXTURE_VIEWER',
    changed: true,
  },
  {
    name: 'readonly',
    writerImport: "import {env} from 'node:process';",
    write: 'void env.PEER_FIXTURE_VIEWER;',
    childImport: '',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'local-shadow',
    writerImport: "import {env} from 'node:process';",
    write: 'const env={PEER_FIXTURE_VIEWER:"fixed"};env.PEER_FIXTURE_VIEWER=viewer;',
    childImport: '',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'ordinary-module',
    writerImport: "import {env as fake} from '@/fake-env';",
    write: 'fake.PEER_FIXTURE_VIEWER=viewer;',
    childImport: '',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'type-only',
    writerImport: "import type {env as Env} from 'node:process';",
    write: 'void viewer;',
    childImport: '',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'namespace-replace',
    writerImport: "import * as space from 'node:process';",
    write: "Reflect.set(space,'env',{PEER_FIXTURE_VIEWER:viewer});",
    childImport: '',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
  {
    name: 'function-self-shadow',
    writerImport: "import {env} from 'node:process';",
    write: 'const call=function env(){env.PEER_FIXTURE_VIEWER=viewer};call();',
    childImport: '',
    read: 'process.env.PEER_FIXTURE_VIEWER',
    changed: false,
  },
] as const;

describe('shared child environmental mutation', () => {
  const { apps, compile } = compilerApplications();

  it.each(CASES)('$name', async (row) => {
    const app = await application({
      'components/capture.reactive.tsx': [
        row.childImport,
        'export default function Capture(){const current=',
        row.read,
        ';return <span>{current}</span>}',
      ].join('\n'),
      'fake-env.ts':
        "export const env: {PEER_FIXTURE_VIEWER:string}={PEER_FIXTURE_VIEWER:'fixed'};",
      'app/boards/layout.tsx': [
        row.writerImport,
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
        "const source=await import('node:process');const env=source.env;const renamed=source.env;const runtime=source.default;const space=source;const fake={PEER_FIXTURE_VIEWER:'fixed'};",
        `function set(viewer){${row.write}}`,
        `function read(){return ${row.read}}`,
        "const savedEnv=process.env;const prior=savedEnv.PEER_FIXTURE_VIEWER;try{delete savedEnv.PEER_FIXTURE_VIEWER;set('viewer-a');const before=read();set('viewer-b');const after=read();console.log(JSON.stringify({before,after}));}finally{process.env=savedEnv;if(prior===undefined)delete savedEnv.PEER_FIXTURE_VIEWER;else savedEnv.PEER_FIXTURE_VIEWER=prior;delete process.PEER_NOT_ENV;}",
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
