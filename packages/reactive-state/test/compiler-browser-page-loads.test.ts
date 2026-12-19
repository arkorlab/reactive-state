import { rm } from 'node:fs/promises';
import path from 'node:path';

import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import {
  application,
  type Application,
  compiledApp,
  refusalOf,
  removed,
} from './fixtures/application.ts';

const PAGE = 'app/private/[projectId]/page.tsx';
const ROOT = '@/components/public-board.reactive';
const GUARD = `import { requireUser, type RouteMiddleware } from '@arkorlab/reactive-state/server';
export default (async (_context, next) => {
  await requireUser();
  return next();
}) satisfies RouteMiddleware;`;
const REACT = "import { useEffect, useMemo } from 'react';";

const CASES = [
  {
    what: 'a CommonJS load in an effect',
    imports: REACT,
    body: `useEffect(() => { require('${ROOT}'); }, []); return <p>plain</p>;`,
    refused: false,
  },
  {
    what: 'a CommonJS load in a native event',
    body: `return <button onClick={() => { require('${ROOT}'); }}>load</button>;`,
    refused: false,
  },
  {
    what: 'a helper reached only by an effect',
    imports: REACT,
    body: `const load = () => require('${ROOT}'); useEffect(() => { load(); }, []); return <p>plain</p>;`,
    refused: false,
  },
  {
    what: 'a literal import in an effect',
    imports: REACT,
    body: `useEffect(() => { void import('${ROOT}'); }, []); return <p>plain</p>;`,
    refused: false,
  },
  {
    what: 'an aliased React effect',
    imports: "import { useEffect as onMount } from 'react';",
    body: `onMount(() => { require('${ROOT}'); }, []); return <p>plain</p>;`,
    refused: false,
  },
  {
    what: 'a CommonJS load during render',
    body: `require('${ROOT}'); return <p>plain</p>;`,
    refused: true,
  },
  {
    what: 'a helper reached during render and an effect',
    imports: REACT,
    body: `const load = () => require('${ROOT}'); load(); useEffect(() => { load(); }, []); return <p>plain</p>;`,
    refused: true,
  },
  {
    what: 'a memo initializer during render',
    imports: REACT,
    body: `useMemo(() => require('${ROOT}'), []); return <p>plain</p>;`,
    refused: true,
  },
  {
    what: 'a local function with an effect name',
    body: `function useEffect(run: () => unknown) { run(); } useEffect(() => require('${ROOT}')); return <p>plain</p>;`,
    refused: true,
  },
  {
    what: 'a callback handed to an application component',
    body: `function Control({ onValue }: { onValue: () => unknown }) { onValue(); return <p>plain</p>; } return <Control onValue={() => require('${ROOT}')} />;`,
    refused: true,
  },
] as const;

describe('literal page loads confined to browser callbacks', () => {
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
    const text = `'use client';\n${imports}\nexport default function Page() { ${each.body} }`;
    const app = await application({ [PAGE]: text, 'app/private/middleware.ts': GUARD });
    apps.push(app);
    await rm(path.join(app.src, 'app/boards'), { recursive: true });
    return compiledApp(app, api);
  }

  it.each(CASES.filter((each) => !each.refused))('accepts $what', async (each) => {
    expect((await compile(each)).refusals).toStrictEqual([]);
  });

  it.each(CASES.filter((each) => each.refused))('still associates $what', async (each) => {
    expect(refusalOf(await compile(each)).reason).toContain(
      'the guard would be left out where the root renders',
    );
  });
});
