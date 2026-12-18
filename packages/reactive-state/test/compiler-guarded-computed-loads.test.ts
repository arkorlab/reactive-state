import { rm } from 'node:fs/promises';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import {
  application,
  type Application,
  compiledApp,
  output,
  refusalOf,
  removed,
} from './fixtures/application.ts';

/** Unknown server module loads cannot hide an unregistered root from its route's guard. */

const PAGE = 'app/private/[projectId]/page.tsx';
const GUARD = `import { requireUser, type RouteMiddleware } from '@arkorlab/reactive-state/server';
export default (async (_context, next) => {
  await requireUser();
  return next();
}) satisfies RouteMiddleware;`;
const WRAPPER = `import PublicBoard from '@/components/public-board.reactive';
export default function RootWrapper() { return <PublicBoard projectId="p1" />; }`;
const CASES = [
  {
    what: 'computed import during server rendering',
    body: `const { default: RootWrapper } = await import('./root-wrapper' + ''); return <RootWrapper />;`,
    refused: true,
  },
  {
    what: 'computed native require during rendering',
    body: `const { default: RootWrapper } = require('./root-wrapper' + ''); return <RootWrapper />;`,
    refused: true,
  },
  {
    what: 'computed `module.require` during rendering',
    body: `const { default: RootWrapper } = module.require('./root-wrapper' + ''); return <RootWrapper />;`,
    refused: true,
  },
  {
    what: 'unknown import during server rendering',
    body: `const name = './root-wrapper'; const { default: RootWrapper } = await import(name); return <RootWrapper />;`,
    refused: true,
  },
  {
    what: 'computed import in a statically imported wrapper',
    imports: `import RootWrapper from './root-wrapper';`,
    body: `return <RootWrapper />;`,
    wrapper: true,
    refused: true,
  },
  {
    what: 'a root loaded by the `call` of require',
    body: `const { default: RootWrapper } = require.call(null, './root-wrapper'); return <RootWrapper />;`,
    refused: true,
  },
  {
    what: 'a root loaded by another name of require in a statically imported wrapper',
    imports: `import RootWrapper from './root-wrapper';`,
    body: `return <RootWrapper />;`,
    wrapper: true,
    inner: `const load = require; const { default: Inner } = load('./root-inner');`,
    refused: true,
  },
  {
    what: 'a path require.resolve answers',
    body: `return <p title={require.resolve('./root-wrapper')}>plain</p>;`,
    refused: false,
  },
  {
    what: 'a test of what require is, and its type',
    body: `const loads: typeof require | undefined = undefined; return <p>{typeof require === 'function' && loads === undefined ? 'loads' : 'plain'}</p>;`,
    refused: false,
  },
  {
    what: 'another name of require in a browser effect',
    imports: `'use client';\nimport { useEffect } from 'react';`,
    body: `useEffect(() => { const load = require; load('./root-wrapper'); }, []); return <p>plain</p>;`,
    refused: false,
  },
  {
    what: 'an unguarded call of require',
    guarded: false,
    body: `const { default: RootWrapper } = require.call(null, './root-wrapper'); return <RootWrapper />;`,
    refused: false,
  },
  {
    what: 'a literal call of require of an ordinary local module',
    quiet: true,
    body: `const { default: RootWrapper } = require('./root-wrapper'); return <RootWrapper />;`,
    refused: false,
  },
  {
    what: 'the modules a pattern matches, loaded together',
    body: `const RootWrapper = import.meta.glob<any>('./*.tsx', { eager: true })['./root-wrapper.tsx'].default; return <RootWrapper />;`,
    refused: true,
  },
  {
    what: 'the modules a pattern matches, loaded each as it is asked for',
    body: `const { default: RootWrapper } = await (import.meta as any)['glob']('./*.tsx')['./root-wrapper.tsx'](); return <RootWrapper />;`,
    refused: true,
  },
  {
    what: 'the modules a pattern matches, in a browser effect',
    imports: `'use client';\nimport { useEffect } from 'react';`,
    body: `useEffect(() => { void import.meta.glob('./*.tsx'); }, []); return <p>plain</p>;`,
    refused: false,
  },
  {
    what: 'another member of `import.meta`',
    body: 'const where = import.meta.url + import.meta.env.MODE; return <p>{where}</p>;',
    refused: false,
  },
  {
    what: 'computed import in a browser effect',
    imports: `'use client';\nimport { useEffect } from 'react';`,
    body: `useEffect(() => { void import('./root-wrapper' + ''); }, []); return <p>plain</p>;`,
    refused: false,
  },
  {
    what: 'computed import in a browser event',
    imports: `'use client';`,
    body: `return <button onClick={() => { void import('./root-wrapper' + ''); }}>load</button>;`,
    refused: false,
  },
  {
    what: 'a lexical require implementation',
    body: `const require = (_name: string) => ({ default: () => <p>plain</p> }); const RootWrapper = require('./root-wrapper' + '').default; return <RootWrapper />;`,
    refused: false,
  },
  {
    what: 'an unguarded computed import',
    guarded: false,
    body: `const { default: RootWrapper } = await import('./root-wrapper' + ''); return <RootWrapper />;`,
    refused: false,
  },
  {
    what: 'a literal ordinary local module',
    quiet: true,
    body: `const { default: RootWrapper } = await import('./root-wrapper'); return <RootWrapper />;`,
    refused: false,
  },
] as const;

/** The source behind the page's local import, with an independently hidden root for the wrapper row. */
function wrapperOf(each: (typeof CASES)[number]): string {
  if ('wrapper' in each) {
    const load =
      'inner' in each
        ? each.inner
        : `const { default: Inner } = await import('./root-inner' + '');`;
    return `export default async function Wrapper() { ${load} return <Inner />; }`;
  }
  return 'quiet' in each ? 'export default function Plain() { return <p>plain</p>; }' : WRAPPER;
}

describe('guard association for unresolved server module loads', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    for (const app of apps) await removed(app);
  });

  async function compile(each: (typeof CASES)[number]) {
    const imports = 'imports' in each ? each.imports : '';
    const guarded = !('guarded' in each) || each.guarded;
    const asynchronous = 'imports' in each ? '' : 'async ';
    const app = await application({
      [PAGE]: `${imports}\nexport default ${asynchronous}function Page() { ${each.body} }`,
      'app/private/[projectId]/root-wrapper.tsx': wrapperOf(each),
      'app/private/[projectId]/root-inner.tsx': WRAPPER,
      ...(guarded && { 'app/private/middleware.ts': GUARD }),
    });
    apps.push(app);
    await rm(path.join(app.src, 'app/boards'), { recursive: true });
    return { app, compiled: compiledApp(app, api) };
  }

  it.each(CASES.filter((each) => each.refused))('refuses $what', async (each) => {
    const { compiled } = await compile(each);
    const refusal = refusalOf(compiled);

    expect(refusal.fileName).toBe(
      'wrapper' in each ? 'app/private/[projectId]/root-wrapper.tsx' : PAGE,
    );
    expect(refusal.reason).toContain('cannot name a server module load');
    expect(refusal.reason).toContain('the guard would be left out');
  });

  it.each(CASES.filter((each) => !each.refused))('preserves $what', async (each) => {
    const { app, compiled } = await compile(each);

    expect(compiled.refusals).toStrictEqual([]);
    expect(output(compiled, app, 'components/public-board.root.tsx')).not.toContain('route:');
  });
});
