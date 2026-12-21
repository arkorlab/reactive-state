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
} from './fixtures/application.ts';

/** Cross-module readers follow document execution and judge each reached module whole. */
const BOARD = '/boards/[projectId]';
const BOX = "export const box = { viewer: '' };";
const ACTION = [
  "'use server';",
  "import { box } from '@/viewer-box';",
  "export async function remember(): Promise<void> { box.viewer = 'private'; }",
].join('\n');

function layout(imported: string, expression: string): string {
  return [
    "import type { ReactNode } from 'react';",
    imported,
    'export default function Layout({ children }: { children: ReactNode }) {',
    '  return <section>',
    expression,
    '    {children}</section>;',
    '}',
  ].join('\n');
}

describe('the module state read by a document', () => {
  let api: API;
  const applications: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(applications.map((app) => removed(app)));
  });

  async function boardWith(files: Readonly<Record<string, string>>): Promise<RouteRegistration> {
    const app = await application({ 'viewer-box.ts': BOX, ...files });
    applications.push(app);
    const compiled = compiledApp(app, api);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as {
      readonly routes: readonly RouteRegistration[];
    };
    const route = manifest.routes.find((each) => each.route === BOARD);
    if (route === undefined) throw new Error('The compiler registered no board route.');
    return route;
  }

  it.each(['actions/remember', 'action-reference'])(
    'does not read the state behind a Server Action reference from %s',
    async (from) => {
      const route = await boardWith({
        'app/boards/layout.tsx': layout(
          `import { remember } from '@/${from}';`,
          '<form action={remember}><button>Remember</button></form>',
        ),
        'actions/remember.ts': ACTION,
        'action-reference.ts': "export { remember } from '@/actions/remember';",
      });

      expect(route).toMatchObject({ shared: true });
    },
  );

  it('keeps a Server Action among writers when the document reads its imported state', async () => {
    const route = await boardWith({
      'app/boards/layout.tsx': layout(
        "import { box } from '@/viewer-box'; import { remember } from '@/actions/remember';",
        '<form action={remember}>{box.viewer}</form>',
      ),
      'actions/remember.ts': ACTION,
    });

    expect(route).toMatchObject({
      shared: false,
      private: expect.stringContaining('writes between calls'),
    });
  });

  it.each([
    {
      what: 'another export of the same module',
      read: "import { quietBox } from '@/viewer-box';",
      extra: 'export const quietBox = { viewer: "quiet" };',
      separate: '',
      shared: false,
      reason: expect.stringContaining('reads `box` of `viewer-box.ts`'),
    },
    {
      what: 'an independent untouched module',
      read: "import { quietBox } from '@/quiet-box';",
      extra: '',
      separate: 'export const quietBox = { viewer: "quiet" };',
      shared: true,
      reason: undefined,
    },
  ])(
    'judges a reader of $what by its module',
    async ({ read, extra, separate, shared, reason }) => {
      const route = await boardWith({
        'app/boards/layout.tsx': layout(read, '{quietBox.viewer}'),
        'viewer-box.ts': `${BOX}\n${extra}`,
        'quiet-box.ts': separate,
        'app/remember/route.ts': [
          "import { box } from '@/viewer-box';",
          "export async function GET() { box.viewer = 'private'; return new Response('ok'); }",
        ].join('\n'),
      });

      expect({ shared: route.shared, private: route.private }).toStrictEqual({
        shared,
        private: reason,
      });
    },
  );
});
