import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
import {
  application,
  type Application,
  compiledApp,
  output,
  removed,
  source,
} from './fixtures/application.ts';

/** Module import assignments have the same document effects as their reached modules. */
const PAGE = 'app/boards/[projectId]/page.tsx';
const ROUTE = '/boards/[projectId]';
const QUIET = "export const label = 'quiet';";
const REQUEST =
  "import { headers } from 'next/headers'; export async function label() { return headers(); }";

const CASES = [
  {
    what: 'an erased quiet module',
    imported: "import type helper = require('@/helper');",
    helper: QUIET,
    shared: true,
  },
  {
    what: 'a runtime quiet module',
    imported: "import helper = require('@/helper');",
    helper: QUIET,
    shared: true,
  },
  {
    what: 'an erased request module',
    imported: "import type helper = require('@/helper');",
    helper: REQUEST,
    shared: true,
  },
  {
    what: 'a runtime request module',
    imported: "import helper = require('@/helper');",
    helper: REQUEST,
    shared: false,
  },
  {
    what: 'an ordinary quiet import',
    imported: "import { label } from '@/helper';",
    helper: QUIET,
    shared: true,
  },
  {
    what: 'an ordinary request import',
    imported: "import { label } from '@/helper';",
    helper: REQUEST,
    shared: false,
  },
  {
    what: 'a computed value beside the root',
    imported: 'const computed = String(1);',
    helper: QUIET,
    shared: false,
  },
  {
    what: 'an internal runtime property alias',
    imported: 'const namespace = { value: 1 }; import helper = namespace.value;',
    helper: QUIET,
    shared: false,
  },
] as const;

describe('module import assignments beside an exact root page', () => {
  let api: API;
  let page: string;
  const apps: Application[] = [];

  beforeAll(async () => {
    api = openTypeScript();
    page = await source(PAGE);
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(apps.map((app) => removed(app)));
  });

  it.each(CASES)('classifies $what through its module', async ({ imported, helper, shared }) => {
    const app = await application({ [PAGE]: `${imported}\n${page}`, 'helper.ts': helper });
    apps.push(app);
    const compiled = compiledApp(app, api);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const route = manifest.routes.find((entry) => entry.route === ROUTE);

    expect(route).toBeDefined();
    expect(route?.shared).toBe(shared);
    expect(route?.private === undefined).toBe(shared);

    const requestReason = helper === REQUEST ? route?.private : undefined;

    expect(requestReason ?? '').not.toContain('the page runs');
  });
});
