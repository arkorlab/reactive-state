import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';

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

/** The files Next.js executes whose writes can change what an App Router document reads. */
const BOARD = '/boards/[projectId]';
const BOX = "export const box = { viewer: '' };\n";
const READING_LAYOUT = [
  "import type { ReactNode } from 'react';",
  "import { box } from '@/viewer-box';",
  '',
  'export default function Layout({ children }: { children: ReactNode }) {',
  '  return <section data-viewer={box.viewer}>{children}</section>;',
  '}',
].join('\n');
const WRITER = [
  "import { box } from '@/viewer-box';",
  '',
  'export default function Writer() {',
  "  box.viewer = 'private';",
  '  return null;',
  '}',
].join('\n');

interface Manifest {
  readonly routes: readonly RouteRegistration[];
}

describe('the files whose writes a shared document reads', () => {
  let api: API;
  const applications: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    await Promise.all(applications.map((app) => removed(app)));
  });

  async function boardWith(
    files: Readonly<Record<string, string>>,
    prepare?: (app: Application) => Promise<void>,
  ): Promise<RouteRegistration> {
    const app = await application({
      'app/boards/layout.tsx': READING_LAYOUT,
      'viewer-box.ts': BOX,
      ...files,
    });
    applications.push(app);
    await prepare?.(app);
    const compiled = compiledApp(app, api);

    expect(compiled.refusals).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifest;
    const route = manifest.routes.find((each) => each.route === BOARD);
    if (route === undefined) {
      throw new Error(`The compile registered no ${BOARD} route.`);
    }
    return route;
  }

  it.each([
    'pages/remember.tsx',
    'pages/api/remember.ts',
    'pages/_app.tsx',
    'pages/_document.tsx',
    'pages/_error.tsx',
  ])('counts a Pages Router writer: %s', async (file) => {
    const board = await boardWith({ [file]: WRITER });

    expect(board).toMatchObject({
      private: expect.stringContaining(`which \`${file}\` writes between calls`),
      shared: false,
    });
  });

  it('ignores a dangling Pages Router link', async () => {
    const board = await boardWith(
      { 'pages/read.tsx': 'export default function Page() { return null; }' },
      async (app) => {
        await symlink(path.join(app.src, 'missing.tsx'), path.join(app.src, 'pages/missing.tsx'));
      },
    );

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });

  it('counts a Pages Router writer reached through a file link', async () => {
    const board = await boardWith(
      {
        'linked-writer.tsx': WRITER,
        'pages/read.tsx': 'export default function Page() { return null; }',
      },
      async (app) => {
        await symlink(
          path.join(app.src, 'linked-writer.tsx'),
          path.join(app.src, 'pages/remember.tsx'),
        );
      },
    );

    expect(board).toMatchObject({ shared: false });
    expect(board.private).toContain('writes between calls');
  });

  it('counts a page inside a linked directory named with a page extension', async () => {
    const board = await boardWith(
      {
        'linked/remember.tsx': WRITER,
        'pages/read.tsx': 'export default function Page() { return null; }',
      },
      async (app) => {
        await symlink(path.join(app.src, 'linked'), path.join(app.src, 'pages/linked.tsx'));
      },
    );

    expect(board).toMatchObject({ shared: false });
    expect(board.private).toContain('writes between calls');
  });

  it.each(['layout', 'template', 'loading'])(
    'leaves an orphan wrapper unread: %s',
    async (kind) => {
      const board = await boardWith({ [`app/unused/${kind}.tsx`]: WRITER });

      expect(board).toMatchObject({ shared: true });
      expect(board.private).toBeUndefined();
    },
  );

  it.each(['layout', 'template', 'loading'])('counts a rendered wrapper: %s', async (kind) => {
    const file = `app/other/${kind}.tsx`;
    const board = await boardWith({
      'app/other/page.tsx': 'export default function Page() { return null; }',
      [file]: WRITER,
    });

    expect(board).toMatchObject({
      private: expect.stringContaining(`which \`${file}\` writes between calls`),
      shared: false,
    });
  });

  it('leaves wrappers of handlers unread', async () => {
    const board = await boardWith({
      'app/unused/layout.tsx': WRITER,
      'app/unused/route.ts': 'export function GET() { return new Response(); }',
    });

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });

  it('counts an applicable boundary writer', async () => {
    const board = await boardWith({ 'app/projects/[projectId]/not-found.tsx': WRITER });

    expect(board).toMatchObject({
      private: expect.stringContaining('which `app/projects/[projectId]/not-found.tsx` writes'),
      shared: false,
    });
  });

  it.each(['error', 'not-found', 'forbidden', 'unauthorized', 'default'])(
    'leaves an orphan boundary unread: %s',
    async (kind) => {
      const board = await boardWith({ [`app/unused/${kind}.tsx`]: WRITER });

      expect(board).toMatchObject({ shared: true });
      expect(board.private).toBeUndefined();
    },
  );

  it('leaves a handler-only boundary unread', async () => {
    const board = await boardWith({
      'app/unused/error.tsx': WRITER,
      'app/unused/route.ts': 'export function GET() { return new Response(); }',
    });

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });

  it('leaves an orphan slot default unread', async () => {
    const board = await boardWith({ 'app/unused/@aside/default.tsx': WRITER });

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });

  it.each(['layout', 'template', 'loading'])(
    'leaves a wrapper above an orphan slot default unread: %s',
    async (kind) => {
      const board = await boardWith({
        'app/unused/@aside/default.tsx': 'export default function Default() { return null; }',
        [`app/unused/${kind}.tsx`]: WRITER,
      });

      expect(board).toMatchObject({ shared: true });
      expect(board.private).toBeUndefined();
    },
  );

  it.each(['global-error', 'global-not-found', 'not-found'])(
    'counts a root boundary: %s',
    async (kind) => {
      const file = `app/${kind}.tsx`;
      const board = await boardWith({ [file]: WRITER });
      const reason =
        kind === 'not-found'
          ? `\`${file}\` keeps what a function of its writes between calls, \`box\``
          : `which \`${file}\` writes between calls`;

      expect(board).toMatchObject({
        private: expect.stringContaining(reason),
        shared: false,
      });
    },
  );

  it.each(['error', 'not-found', 'forbidden', 'unauthorized'])(
    'counts a page ancestor boundary: %s',
    async (kind) => {
      const file = `app/other/${kind}.tsx`;
      const board = await boardWith({
        'app/other/nested/page.tsx': 'export default function Page() { return null; }',
        [file]: WRITER,
      });

      expect(board).toMatchObject({
        private: expect.stringContaining(`which \`${file}\` writes between calls`),
        shared: false,
      });
    },
  );

  it('counts an active slot default without its own page', async () => {
    const file = 'app/other/@aside/default.tsx';
    const board = await boardWith({
      'app/other/page.tsx': 'export default function Page() { return null; }',
      [file]: WRITER,
    });

    expect(board).toMatchObject({
      private: expect.stringContaining(`which \`${file}\` writes between calls`),
      shared: false,
    });
  });

  it('counts a boundary along an active slot default chain', async () => {
    const file = 'app/other/error.tsx';
    const board = await boardWith({
      'app/other/nested/page.tsx': 'export default function Page() { return null; }',
      'app/other/@aside/default.tsx': 'export default function Default() { return null; }',
      [file]: WRITER,
    });

    expect(board).toMatchObject({
      private: expect.stringContaining(`which \`${file}\` writes between calls`),
      shared: false,
    });
  });

  it.each(['error', 'not-found'])(
    'counts a slot boundary around its own page: %s',
    async (kind) => {
      const file = `app/other/@aside/${kind}.tsx`;
      const board = await boardWith({
        'app/other/page.tsx': 'export default function Page() { return null; }',
        'app/other/@aside/nested/page.tsx': 'export default function Page() { return null; }',
        [file]: WRITER,
      });

      expect(board).toMatchObject({
        private: expect.stringContaining(`which \`${file}\` writes between calls`),
        shared: false,
      });
    },
  );

  it.each(['error', 'not-found'])(
    'leaves a default-only slot boundary unread: %s',
    async (kind) => {
      const board = await boardWith({
        'app/other/page.tsx': 'export default function Page() { return null; }',
        'app/other/@aside/default.tsx': 'export default function Default() { return null; }',
        [`app/other/@aside/${kind}.tsx`]: WRITER,
      });

      expect(board).toMatchObject({ shared: true });
      expect(board.private).toBeUndefined();
    },
  );

  it('leaves middleware with no executable descendant unread', async () => {
    const board = await boardWith({
      'app/unused/middleware.ts': [
        "import { box } from '@/viewer-box';",
        'export default async function Middleware(_context, next) {',
        "  box.viewer = 'private';",
        '  return next();',
        '}',
      ].join('\n'),
    });

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });

  const middlewareRoutes: readonly {
    readonly what: string;
    readonly middleware: string;
    readonly files: Readonly<Record<string, string>>;
  }[] = [
    {
      what: 'a plain page',
      middleware: 'app/other/middleware.ts',
      files: { 'app/other/page.tsx': 'export default function Page() { return null; }' },
    },
    {
      what: 'a handler',
      middleware: 'app/other/middleware.ts',
      files: { 'app/other/route.ts': 'export function GET() { return new Response(); }' },
    },
    { what: 'the generated route', middleware: 'app/api/middleware.ts', files: {} },
  ];

  it.each(middlewareRoutes)('counts middleware around $what', async ({ middleware, files }) => {
    const board = await boardWith({
      ...files,
      [middleware]: [
        "import { box } from '@/viewer-box';",
        'export default async function Middleware(_context, next) {',
        "  box.viewer = 'private';",
        '  return next();',
        '}',
      ].join('\n'),
    });

    expect(board).toMatchObject({ shared: false });
    expect(board.private).toContain(`which \`${middleware}\` writes between calls`);
  });

  it.each([false, true])(
    'ignores an instrumentation directory through a link: %s',
    async (linked) => {
      const board = await boardWith({}, async (app) => {
        const target = path.join(app.src, linked ? 'instrumentation-source' : 'instrumentation.ts');
        await mkdir(target);
        if (linked) await symlink(target, path.join(app.src, 'instrumentation.ts'));
      });

      expect(board).toMatchObject({ shared: true });
      expect(board.private).toBeUndefined();
    },
  );

  it('counts request instrumentation reached through a file link', async () => {
    const board = await boardWith(
      {
        'instrumentation-source.ts': [
          "import { box } from '@/viewer-box';",
          "export function onRequestError() { box.viewer = 'private'; }",
        ].join('\n'),
      },
      async (app) => {
        await symlink(
          path.join(app.src, 'instrumentation-source.ts'),
          path.join(app.src, 'instrumentation.ts'),
        );
      },
    );

    expect(board).toMatchObject({ shared: false });
    expect(board.private).toContain('writes between calls');
  });

  it('shares after startup-only instrumentation initializes a singleton', async () => {
    const board = await boardWith({
      'instrumentation.ts': [
        "import { box } from '@/viewer-box';",
        "export function register() { box.viewer = 'initialized'; }",
      ].join('\n'),
    });

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });

  it('keeps imported startup helpers that install later callbacks private', async () => {
    const board = await boardWith({
      'instrumentation.ts': [
        "import { install } from '@/instrumentation-helper';",
        'export function register() { install(); }',
      ].join('\n'),
      'instrumentation-helper.ts': [
        "import { box } from '@/viewer-box';",
        'export function install() {',
        "  setInterval(() => { box.viewer = 'later'; }, 1000);",
        '}',
      ].join('\n'),
    });

    expect(board).toMatchObject({ shared: false });
    expect(board.private).toContain('which `instrumentation-helper.ts` writes between calls');
  });

  it('keeps side-effect imports of a proven startup initializer as writer roots', async () => {
    const board = await boardWith({
      'instrumentation.ts': [
        "import '@/instrumentation-helper';",
        "import { box } from '@/viewer-box';",
        "export function register() { box.viewer = 'initialized'; }",
      ].join('\n'),
      'instrumentation-helper.ts': [
        "import { box } from '@/viewer-box';",
        "setInterval(() => { box.viewer = 'later'; }, 1000);",
      ].join('\n'),
    });

    expect(board).toMatchObject({ shared: false });
    expect(board.private).toContain('which `instrumentation-helper.ts` writes between calls');
  });

  it('keeps mixed startup and request instrumentation conservative', async () => {
    const board = await boardWith({
      'instrumentation.ts': [
        "import { box } from '@/viewer-box';",
        "export function register() { box.viewer = 'initialized'; }",
        'export function onRequestError() {}',
      ].join('\n'),
    });

    expect(board).toMatchObject({ shared: false });
    expect(board.private).toContain('which `instrumentation.ts` writes between calls');
  });

  it.each([
    'export function onRequestError() { remember(); }',
    'export { remember as onRequestError };',
  ])('counts request instrumentation through a helper: %s', async (hook) => {
    const board = await boardWith({
      'instrumentation.ts': ["import { remember } from '@/instrumentation-helper';", hook].join(
        '\n',
      ),
      'instrumentation-helper.ts': [
        "import { box } from '@/viewer-box';",
        "export function remember() { box.viewer = 'private'; }",
      ].join('\n'),
    });

    expect(board).toMatchObject({ shared: false });
    expect(board.private).toContain('which `instrumentation-helper.ts` writes between calls');
  });

  it('shares beside a Pages Router reader', async () => {
    const board = await boardWith({
      'pages/api/read.ts': [
        "import { box } from '@/viewer-box';",
        'export default function Reader() { return box.viewer; }',
      ].join('\n'),
    });

    expect(board).toMatchObject({ shared: true });
    expect(board.private).toBeUndefined();
  });
});
