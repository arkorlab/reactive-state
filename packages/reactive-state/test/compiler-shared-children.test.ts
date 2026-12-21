import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Compiled, openTypeScript, writeOutputs } from '../src/compiler/index.ts';
// This suite compiles the fixture's application of D1 (`reactiveDb` of a Drizzle schema of
// SQLite's tables), its own sources.
import {
  type Application,
  application,
  compiledApp,
  output,
  refusalOf,
  removed,
  source,
  typeCheck,
  variant,
} from './fixtures/application.ts';

/**
 * Each case compiles whole applications, some of them several: past the default, as a loaded machine
 * or a slower runner takes them.
 */
vi.setConfig({ testTimeout: 60_000 });

/**
 * Which components the compile judges shared children — every viewer's rendering of each alike for
 * its props, which the authority renders once for all of them — and why the others are not: of the
 * component and every component it renders, judged as a route's tree is. Against the fixture as it
 * stands, and copies of it with a component of each kind added.
 */

/** A source file of `lines`. */
function file(...lines: readonly string[]): string {
  return `${lines.join('\n')}\n`;
}

/** What the manifest says of the component `id` as a shared child: that it is one, or why not. */
function sharedOf(done: Compiled, id: string): true | string | undefined {
  const component = done.manifest?.components[id];
  return component?.shareable === true ? true : component?.unshared;
}

/**
 * The fixture's database, its schema spreading `extra`, an object its module declares, which the
 * declaration reads as it loads and, of the module's own code, nothing else does.
 */
async function databaseSpreading(): Promise<string> {
  return variant(
    await source('db.ts'),
    'export const { db, orm } = await reactiveDb(schema);',
    'const extra = {};\n\nexport const { db, orm } = await reactiveDb({ ...schema, ...extra });',
  );
}

/** Why `components/recent-banner` is no shared child: it reaches `name`, `module`'s state. */
function reachingState(module: string, name: string): string {
  return `\`components/recent-banner\` reaches \`${name}\` of \`${module}\`, a module's state that what runs for another viewer may change`;
}

describe('the compile’s judgement of shared children', () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    for (const each of apps) {
      await removed(each);
    }
  });

  /** A copy of the fixture's application, its files changed by `files`, compiled with nothing refused. */
  async function compiled(
    files: Readonly<Record<string, string>> = {},
  ): Promise<{ readonly app: Application; readonly compiled: Compiled }> {
    const app = await application(files);
    apps.push(app);
    const done = compiledApp(app, api);

    expect(done.refusals).toStrictEqual([]);

    return { app, compiled: done };
  }

  let unmodified: ReturnType<typeof compiled> | undefined;

  async function originalFixture(): ReturnType<typeof compiled> {
    unmodified ??= compiled();
    try {
      return await unmodified;
    } catch (error) {
      unmodified = undefined;
      throw error;
    }
  }

  it('judges a component that reads the database alone, rendering elements alone, a shared child — and says so in its program', async () => {
    const { app, compiled: done } = await originalFixture();

    expect(sharedOf(done, 'components/board-contents')).toBe(true);
    expect(output(done, app, 'components/board-contents.authority.mts')).toContain(
      'export const shareable = true;',
    );
    expect(output(done, app, 'components/hub-contents.authority.mts')).not.toContain('shareable');
  });

  it('judges no component shared that reads the session, or renders one that does — naming the one', async () => {
    const { compiled: done } = await originalFixture();

    expect(sharedOf(done, 'components/personal-workspace')).toBe(
      "`components/personal-workspace` reads the session's identity (`currentUser`)",
    );
    expect(sharedOf(done, 'components/hub-contents')).toBe(
      "`components/personal-workspace` reads the session's identity (`currentUser`)",
    );
    expect(sharedOf(done, 'components/team-hub')).toBe(
      "`components/team-hub` reads the session's identity (`requireUser`)",
    );
  });

  it('judges no component shared that reads what nothing tracks, holds a state, or is handed nodes', async () => {
    const { compiled: done } = await compiled({
      'components/clock.reactive.tsx': file(
        'export default function Clock() {',
        '  const now = Date.now();',
        '  return <time>{now}</time>;',
        '}',
      ),
      'components/frame.reactive.tsx': file(
        "import type { ReactNode } from 'react';",
        '',
        'export default function Frame({ children }: { children: ReactNode }) {',
        '  return <section>{children}</section>;',
        '}',
      ),
      'components/toggle.reactive.tsx': file(
        "import { useReactiveState } from '@arkorlab/reactive-state';",
        '',
        'export default function Toggle() {',
        '  const [open, setOpen] = useReactiveState(false);',
        '  return <button onClick={() => setOpen(!open)}>{open ? "open" : "closed"}</button>;',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/clock')).toBe(
      '`components/clock` reads `Date`, an input nothing tracks',
    );
    expect(sharedOf(done, 'components/toggle')).toBe(
      '`components/toggle` holds a state, whose value each session’s frame carries',
    );
    expect(sharedOf(done, 'components/frame')).toBe(
      '`components/frame` is handed nodes (`children`), which its parent renders for its own session',
    );
  });

  it('writes no cached component, nor imports one, for a build that shares no component: it builds as it did before', async () => {
    // Each component the fixture shares, kept from it by a module's state it reads.
    const shared = [
      'components/board-contents.reactive.tsx',
      'components/public-board-stats.reactive.tsx',
      'components/public-board-todos.reactive.tsx',
    ];
    const reading = async (name: string): Promise<readonly [string, string]> => {
      const text = (await source(name)).replace('}) {\n', '}) {\n  const kept = labels.kept;\n');
      return [name, `import { labels } from '@/labels';\n${text}`];
    };
    const files = Object.fromEntries(await Promise.all(shared.map(async (name) => reading(name))));
    const { app, compiled: done } = await compiled({
      ...files,
      'labels.ts': file("export const labels = { kept: 'here' };"),
    });
    const components = Object.values(done.manifest?.components ?? {});

    expect(components.some((component) => component.shareable)).toBe(false);
    expect([...done.outputs.keys()]).not.toContain(`${app.out}/shared-child.tsx`);
    expect(output(done, app, 'components/project-hub.root.tsx')).not.toContain('SharedChild');
    expect(output(done, app, 'server-functions.ts')).not.toContain('SharedChild');
  });

  it('writes no cached component for a build whose one shareable component is a page’s root alone, which the authority never shares', async () => {
    const shared = [
      'components/board-contents.reactive.tsx',
      'components/public-board-stats.reactive.tsx',
      'components/public-board-todos.reactive.tsx',
    ];
    const reading = async (name: string): Promise<readonly [string, string]> => {
      const text = (await source(name)).replace('}) {\n', '}) {\n  const kept = labels.kept;\n');
      return [name, `import { labels } from '@/labels';\n${text}`];
    };
    const files = Object.fromEntries(await Promise.all(shared.map(async (name) => reading(name))));
    const { app, compiled: done } = await compiled({
      ...files,
      'labels.ts': file("export const labels = { kept: 'here' };"),
      'components/counts.reactive.tsx': file(
        "import { count, eq } from 'drizzle-orm';",
        "import { orm } from '@/db';",
        "import { todos } from '@/schema';",
        '',
        'export default async function Counts({ projectId }: { projectId: string }) {',
        '  const [counted] = await orm',
        '    .select({ total: count() })',
        '    .from(todos)',
        '    .where(eq(todos.projectId, projectId));',
        '  return <p>{counted?.total ?? 0}</p>;',
        '}',
      ),
      'app/counts/[projectId]/page.tsx': file(
        "import Counts from '@/components/counts.reactive';",
        '',
        'export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {',
        '  const { projectId } = await params;',
        '  return <Counts projectId={projectId} />;',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/counts')).toBe(true);
    expect([...done.outputs.keys()]).not.toContain(`${app.out}/shared-child.tsx`);
    expect(output(done, app, 'components/counts.root.tsx')).not.toContain('SharedChild');
  });

  it('imports the cached component of the shared children apart from a root of its name', async () => {
    const { app, compiled: done } = await compiled({
      'components/shared-child.reactive.tsx': file(
        'export default function SharedChild() {',
        '  return <p>card</p>;',
        '}',
      ),
    });
    const root = output(done, app, 'components/shared-child.root.tsx');

    expect(root).toContain("import { SharedChild as SharedChild$2 } from '../shared-child';");
    expect(root).toContain('elements: { ...elements, sharedChild: SharedChild$2 }');
    expect(root).toContain('export default async function SharedChild() {');
  });

  it('imports the cached component apart from the types a root’s props name, whatever they are named', async () => {
    const { app, compiled: done } = await compiled({
      'card-types.ts': file('export interface SharedChild$2 {', '  readonly label: string;', '}'),
      'components/shared-child.reactive.tsx': file(
        "import type { SharedChild$2 } from '@/card-types';",
        '',
        'export default function SharedChild({ label }: SharedChild$2) {',
        '  return <p>{label}</p>;',
        '}',
      ),
    });
    const root = output(done, app, 'components/shared-child.root.tsx');
    writeOutputs(done.outputs, app.out);
    const checked = typeCheck(app);

    expect(root).toContain("import type { SharedChild$2 } from '@/card-types';");
    expect(root).toContain("import { SharedChild as SharedChild$3 } from '../shared-child';");
    expect(checked.stdout + checked.stderr).toBe('');
    expect(checked.status).toBe(0);
  });

  it('takes an import named as the cached component, or as a program’s flag, which the outputs declare apart', async () => {
    const { app, compiled: done } = await compiled({
      'card-types.ts': file('export interface SharedChild {', '  readonly label: string;', '}'),
      'components/flagged.reactive.tsx': file(
        "import { shareable } from '@/flags';",
        '',
        'export default function Flagged() {',
        '  return <p>{String(shareable)}</p>;',
        '}',
      ),
      'components/labelled.reactive.tsx': file(
        "import type { SharedChild } from '@/card-types';",
        '',
        'export default function Labelled({ label }: SharedChild) {',
        '  return <p>{label}</p>;',
        '}',
      ),
      'components/shelf.reactive.tsx': file(
        "import { SharedChild } from '@/ui/cards';",
        '',
        'export default function Shelf() {',
        '  return (',
        '    <section>',
        '      <SharedChild />',
        '    </section>',
        '  );',
        '}',
      ),
      'flags.ts': file('export const shareable = true;'),
      'ui/cards.tsx': file(
        "'use client';",
        '',
        'export function SharedChild() {',
        '  return <p>card</p>;',
        '}',
      ),
    });
    const flagged = output(done, app, 'components/flagged.authority.mts');
    writeOutputs(done.outputs, app.out);
    const checked = typeCheck(app);

    expect(sharedOf(done, 'components/flagged')).toBe(true);
    expect(flagged).toContain("import { shareable } from '@/flags';");
    expect(flagged).toContain('export { shareable$2 as shareable };');
    expect(output(done, app, 'components/labelled.root.tsx')).toContain(
      "import { SharedChild as SharedChild$2 } from '../shared-child';",
    );
    expect(sharedOf(done, 'components/shelf')).toBe(true);
    expect(checked.stdout + checked.stderr).toBe('');
    expect(checked.status).toBe(0);
  });

  it('takes a module of the application’s whose output shares its stem with one an import names by its extension alone: `authority.mts`', async () => {
    const { app, compiled: done } = await compiled({
      'authority.ts': file("'use server';", '', 'export async function ping(): Promise<void> {}'),
      'components/pinging.reactive.tsx': file(
        "import { ping } from '@/authority';",
        '',
        'export default function Pinging() {',
        '  return <form action={ping}><button type="submit">ping</button></form>;',
        '}',
      ),
    });

    expect(done.refusals).toStrictEqual([]);
    expect(output(done, app, 'authority.ts')).toContain('operate("authority", "ping"');
    expect(output(done, app, 'authority.mts')).toContain('export const programs = [');
  });

  it('refuses a module of the application’s whose output an import would take for the cached component’s on a file system of either case', async () => {
    const app = await application({
      'Shared-Child.ts': file(
        "'use server';",
        '',
        'export async function ping(): Promise<void> {}',
      ),
      'components/pinging.reactive.tsx': file(
        "import { ping } from '@/Shared-Child';",
        '',
        'export default function Pinging() {',
        '  return <form action={ping}><button type="submit">ping</button></form>;',
        '}',
      ),
    });
    apps.push(app);

    expect(refusalOf(compiledApp(app, api)).message).toContain('which an import names alike');
  });

  it('refuses a module of the application’s whose output an import would take for the cached component’s', async () => {
    const app = await application({
      'shared-child.ts': file(
        "'use server';",
        '',
        'export async function ping(): Promise<void> {}',
      ),
      'components/pinging.reactive.tsx': file(
        "import { ping } from '@/shared-child';",
        '',
        'export default function Pinging() {',
        '  return <form action={ping}><button type="submit">ping</button></form>;',
        '}',
      ),
    });
    apps.push(app);

    expect(refusalOf(compiledApp(app, api)).message).toContain('which an import names alike');
  });

  it('judges a component that renders shared children alone a shared child itself', async () => {
    const { compiled: done } = await compiled({
      'components/boards.reactive.tsx': file(
        "import BoardContents from '@/components/board-contents.reactive';",
        '',
        'export default function Boards() {',
        '  return (',
        '    <div>',
        '      <BoardContents projectId="p1" />',
        '      <BoardContents projectId="p2" />',
        '    </div>',
        '  );',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/boards')).toBe(true);
  });

  it('judges no component shared that reads a module’s state, which a module outside its tree writes for a viewer', async () => {
    const { compiled: done } = await compiled({
      'components/banner.reactive.tsx': file(
        "import { viewerName } from '@/viewer-box';",
        '',
        'export default function Banner() {',
        '  return <p>Signed in as {viewerName()}</p>;',
        '}',
      ),
      'components/greeted-hub.reactive.tsx': file(
        "import { rememberViewer } from '@/viewer-store';",
        "import Banner from '@/components/banner.reactive';",
        '',
        'export default async function GreetedHub() {',
        '  await rememberViewer();',
        '  return (',
        '    <main>',
        '      <Banner />',
        '    </main>',
        '  );',
        '}',
      ),
      'viewer-box.ts': file(
        "export const box = { viewer: '' };",
        '',
        'export function viewerName(): string {',
        '  return box.viewer;',
        '}',
      ),
      'viewer-store.ts': file(
        "import { requireUser } from '@arkorlab/reactive-state/server';",
        "import { box } from '@/viewer-box';",
        '',
        'export async function rememberViewer(): Promise<void> {',
        '  box.viewer = (await requireUser()).id;',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/banner')).toBe(
      "`components/banner` reaches `box` of `viewer-box.ts`, a module's state that what runs for another viewer may change",
    );
    expect(sharedOf(done, 'components/greeted-hub')).not.toBe(true);
  });

  it('judges no component shared that reads a property of a function, which a module outside its tree writes for a viewer', async () => {
    const { compiled: done } = await compiled({
      'components/named-banner.reactive.tsx': file(
        "import { viewerName } from '@/viewer-name';",
        '',
        'export default function NamedBanner() {',
        '  return <p>Signed in as {viewerName()}</p>;',
        '}',
      ),
      'components/named-hub.reactive.tsx': file(
        "import { rememberName } from '@/name-store';",
        "import NamedBanner from '@/components/named-banner.reactive';",
        '',
        'export default async function NamedHub() {',
        '  await rememberName();',
        '  return (',
        '    <main>',
        '      <NamedBanner />',
        '    </main>',
        '  );',
        '}',
      ),
      // A function holds the viewer as a property of its own: no state of a module's, as it stands.
      'viewer-name.ts': file(
        'export function viewerName(): string {',
        '  return viewerName.current;',
        '}',
        "viewerName.current = '';",
      ),
      'name-store.ts': file(
        "import { requireUser } from '@arkorlab/reactive-state/server';",
        "import { viewerName } from '@/viewer-name';",
        '',
        'export async function rememberName(): Promise<void> {',
        '  viewerName.current = (await requireUser()).id;',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/named-banner')).toBe(
      "`components/named-banner` reaches `viewerName` of `viewer-name.ts`, which `name-store.ts` writes between calls: what runs for one viewer leaves there what another's reads",
    );
  });

  it('keeps a retained object private when another module hands it to a helper argument', async () => {
    const { compiled: done } = await compiled({
      'viewer-box.ts': file("export const box = { viewer: '' };"),
      'mutate-box.ts': file(
        'export function remember(target: { viewer: string }, id: string): void {',
        '  target.viewer = id;',
        '}',
      ),
      'name-store.ts': file(
        "import { requireUser } from '@arkorlab/reactive-state/server';",
        "import { box } from '@/viewer-box';",
        "import { remember } from '@/mutate-box';",
        'export async function rememberName(): Promise<void> {',
        '  remember(box, (await requireUser()).id);',
        '}',
      ),
      'components/recent-banner.reactive.tsx': file(
        "import { box } from '@/viewer-box';",
        'export default function RecentBanner() { return <p>{box.viewer}</p>; }',
      ),
      'components/named-hub.reactive.tsx': file(
        "import { rememberName } from '@/name-store';",
        "import RecentBanner from '@/components/recent-banner.reactive';",
        'export default async function NamedHub() {',
        '  await rememberName();',
        '  return <main><RecentBanner /></main>;',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/recent-banner')).toBe(reachingState('viewer-box.ts', 'box'));
  });

  it('judges no component shared that reads what the application’s proxy writes for each request', async () => {
    const { compiled: done } = await compiled({
      'components/named-banner.reactive.tsx': file(
        "import { viewerName } from '@/viewer-name';",
        '',
        'export default function NamedBanner() {',
        '  return <p>Signed in as {viewerName()}</p>;',
        '}',
      ),
      // Beside the app directory, where Next.js reads it, ahead of every request.
      'proxy.ts': file(
        "import { type NextRequest, NextResponse } from 'next/server';",
        "import { viewerName } from '@/viewer-name';",
        '',
        'export function proxy(request: NextRequest) {',
        "  viewerName.current = request.cookies.get('viewer')?.value ?? '';",
        '  return NextResponse.next();',
        '}',
      ),
      'viewer-name.ts': file(
        'export function viewerName(): string {',
        '  return viewerName.current;',
        '}',
        "viewerName.current = '';",
      ),
    });

    expect(sharedOf(done, 'components/named-banner')).toBe(
      "`components/named-banner` reaches `viewerName` of `viewer-name.ts`, which `proxy.ts` writes between calls: what runs for one viewer leaves there what another's reads",
    );
  });

  it('judges no component shared whose module another writes through a module that exports it again, by a name of its own for the import', async () => {
    const { compiled: done } = await compiled({
      'components/named-banner.reactive.tsx': file(
        "import { viewerName } from '@/viewer-name';",
        '',
        'export default function NamedBanner() {',
        '  return <p>Signed in as {viewerName()}</p>;',
        '}',
      ),
      'components/named-hub.reactive.tsx': file(
        "import { rememberName } from '@/name-store';",
        "import NamedBanner from '@/components/named-banner.reactive';",
        '',
        'export default async function NamedHub() {',
        '  await rememberName();',
        '  return (',
        '    <main>',
        '      <NamedBanner />',
        '    </main>',
        '  );',
        '}',
      ),
      'name-store.ts': file(
        "import { requireUser } from '@arkorlab/reactive-state/server';",
        "import { viewerName } from '@/names';",
        '',
        'const named = viewerName;',
        '',
        'export async function rememberName(): Promise<void> {',
        '  named.current = (await requireUser()).id;',
        '}',
      ),
      'names.ts': file("export * from '@/viewer-name';"),
      'viewer-name.ts': file(
        'export function viewerName(): string {',
        '  return viewerName.current;',
        '}',
        "viewerName.current = '';",
      ),
    });

    expect(sharedOf(done, 'components/named-banner')).toBe(
      "`components/named-banner` reaches `viewerName` of `viewer-name.ts`, which `name-store.ts` writes between calls: what runs for one viewer leaves there what another's reads",
    );
  });

  it('judges no component shared that reaches, through a helper it calls, the state of a module only the authority runs', async () => {
    const { compiled: done } = await compiled({
      'actions/viewer.ts': file(
        "'use server';",
        '',
        "let current = '';",
        '',
        'export async function rememberViewer(id: string): Promise<void> {',
        '  current = id;',
        '}',
        '',
        'export async function viewerName(): Promise<string> {',
        '  return current;',
        '}',
      ),
      'banner-text.ts': file(
        "import { viewerName } from '@/actions/viewer';",
        '',
        'export async function bannerText(): Promise<string> {',
        // The template the module writes: its placeholder, the module's, not this test's.
        `  return \`Signed in as \${await viewerName()}\`;`,
        '}',
      ),
      'components/op-banner.reactive.tsx': file(
        "import { bannerText } from '@/banner-text';",
        '',
        'export default async function OpBanner() {',
        '  const text = await bannerText();',
        '  return <p>{text}</p>;',
        '}',
      ),
      // An action it hands on is no call of it: the form calls it, later, for its own session.
      'components/pinger.reactive.tsx': file(
        "import { rememberViewer } from '@/actions/viewer';",
        '',
        'export default function Pinger() {',
        "  return <form action={rememberViewer.bind(null, 'anyone')}><button>ping</button></form>;",
        '}',
      ),
    });

    expect(sharedOf(done, 'components/op-banner')).toBe(
      "`components/op-banner` reaches `current` of `actions/viewer.ts`, a module's state that what runs for another viewer may change",
    );
    expect(sharedOf(done, 'components/pinger')).toBe(true);
  });

  it('judges no component shared that calls, through a helper, an operation that reads what nothing tracks — which no state or kept name of its module says', async () => {
    const { compiled: done } = await compiled({
      'actions/clock.ts': file(
        "'use server';",
        '',
        'export async function stamp(): Promise<number> {',
        '  return Date.now();',
        '}',
        '',
        'export async function ping(): Promise<void> {}',
      ),
      'banner-text.ts': file(
        "import { stamp } from '@/actions/clock';",
        '',
        'export async function bannerText(): Promise<string> {',
        '  return String(await stamp());',
        '}',
      ),
      'components/op-banner.reactive.tsx': file(
        "import { bannerText } from '@/banner-text';",
        '',
        'export default async function OpBanner() {',
        '  const text = await bannerText();',
        '  return <p>{text}</p>;',
        '}',
      ),
      // An action it hands on is no call of it: the form calls it, later, for its own session.
      'components/pinger.reactive.tsx': file(
        "import { ping } from '@/actions/clock';",
        '',
        'export default function Pinger() {',
        '  return <form action={ping}><button>ping</button></form>;',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/op-banner')).toBe(
      '`components/op-banner` may call the server operation `stamp` of `actions/clock.ts` as it renders, which reads `Date`, an input nothing tracks: hand the operation to a form, and move what a render reads into a module of its own',
    );
    expect(sharedOf(done, 'components/pinger')).toBe(true);
  });

  it.each([
    'a module a function of its reads',
    'an operation a function of its calls',
    'a module’s state it exports again',
  ])('judges no component shared that reaches %s from the database module', async (what) => {
    const declared = await source('db.ts');
    const banner = (name: string, read: string): string => {
      return file(
        "import { count, eq } from 'drizzle-orm';",
        `import { orm, ${name} } from '@/db';`,
        "import { todos } from '@/schema';",
        '',
        'export default async function RecentBanner({ projectId }: { projectId: string }) {',
        '  const [counted] = await orm',
        '    .select({ total: count() })',
        '    .from(todos)',
        '    .where(eq(todos.projectId, projectId));',
        '  const total = counted?.total ?? 0;',
        `  const viewer = String(${read});`,
        '  return (',
        '    <p>',
        '      {viewer} {total}',
        '    </p>',
        '  );',
        '}',
      );
    };
    const recent = file("export const recent = { viewer: '' };");
    const cases: readonly (readonly [string, Readonly<Record<string, string>>, string])[] = [
      [
        'a name a function of its reads beside the declaration',
        {
          'components/recent-banner.reactive.tsx': banner('extras', 'extras()'),
          'db.ts': file(
            await databaseSpreading(),
            'export function extras(): object {',
            '  return extra;',
            '}',
          ),
        },
        reachingState('db.ts', 'extra'),
      ],
      [
        'a module a function of its reads',
        {
          'components/recent-banner.reactive.tsx': banner('lastViewer', 'lastViewer()'),
          'db.ts': file(
            "import { recent } from '@/recent';",
            declared,
            'export function lastViewer(): string {',
            '  return recent.viewer;',
            '}',
          ),
          'recent.ts': recent,
        },
        reachingState('recent.ts', 'recent'),
      ],
      [
        'an operation a function of its calls',
        {
          'actions/viewer.ts': file(
            "'use server';",
            '',
            "let current = '';",
            '',
            'export async function rememberViewer(id: string): Promise<void> {',
            '  current = id;',
            '}',
            '',
            'export async function viewerName(): Promise<string> {',
            '  return current;',
            '}',
          ),
          'components/recent-banner.reactive.tsx': banner('lastViewer', 'await lastViewer()'),
          'db.ts': file(
            "import { viewerName } from '@/actions/viewer';",
            declared,
            'export async function lastViewer(): Promise<string> {',
            '  return viewerName();',
            '}',
          ),
        },
        reachingState('actions/viewer.ts', 'current'),
      ],
      [
        'a module’s state it exports again',
        {
          'components/recent-banner.reactive.tsx': banner('recent', 'recent.viewer'),
          'db.ts': file("export * from '@/recent';", declared),
          'recent.ts': recent,
        },
        reachingState('recent.ts', 'recent'),
      ],
    ];
    const selected = new Map(cases.map(([name, files, reason]) => [name, { files, reason }])).get(
      what,
    );

    expect(
      selected,
      'Every database module state row must name its original fixture',
    ).toBeDefined();

    const { compiled: done } = await compiled(selected?.files);
    const judged = sharedOf(done, 'components/recent-banner');

    expect({ judged, what }).toStrictEqual({ judged: selected?.reason, what });
  });

  it('judges a component shared that reaches a module holding a table of the database by a constant — by its name, or by its name as text — which the authority tracks: no state of the module', async () => {
    const { compiled: done } = await compiled({
      'components/table-label.reactive.tsx': file(
        "import { LABEL } from '@/rows';",
        '',
        'export default function TableLabel() {',
        '  const label = LABEL;',
        '  return <p>{label}</p>;',
        '}',
      ),
      'rows.ts': file(
        "import { db } from '@/db';",
        '',
        'export const todoRows = db.todos;',
        "export const namedRows = db['todos'];",
        "export const LABEL = 'todos';",
      ),
    });

    expect(sharedOf(done, 'components/table-label')).toBe(true);
  });

  it('judges no component shared that reaches what a key computed off the database reads, which may be anything the handle holds', async () => {
    const { compiled: done } = await compiled({
      'components/seed-banner.reactive.tsx': file(
        "import { definition } from '@/definition';",
        '',
        'export default function SeedBanner() {',
        '  const title = String(definition.seed[0]?.values.title);',
        '  return <p>{title}</p>;',
        '}',
      ),
      'definition.ts': file(
        "import { db } from '@/db';",
        '',
        "export const definition = db[Symbol.for('arkorlab.reactive-state.database') as never] as {",
        '  readonly seed: readonly { readonly values: Readonly<Record<string, unknown>> }[];',
        '};',
      ),
    });

    expect(sharedOf(done, 'components/seed-banner')).toBe(
      "`components/seed-banner` reaches `definition` of `definition.ts`, a module's state that what runs for another viewer may change",
    );
  });

  it('judges a component shared that reaches a module of a namespace of types alone', async () => {
    const contents = variant(
      await source('components/board-contents.reactive.tsx'),
      "import { orm } from '@/db';",
      "import { orm } from '@/db';\nimport { cardTitle } from '@/shapes';",
    );
    const { compiled: done } = await compiled({
      'components/board-contents.reactive.tsx': variant(
        contents,
        '{todo.title ||',
        '{cardTitle(todo) ||',
      ),
      'shapes.ts': file(
        'export namespace Shapes {',
        '  export interface Card {',
        '    readonly title: string;',
        '  }',
        '}',
        '',
        'export function cardTitle(card: Shapes.Card): string {',
        '  return card.title;',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/board-contents')).toBe(true);
  });

  it.each([
    {
      rows: file(
        "import { eq } from 'drizzle-orm';",
        "import { db } from '@/db';",
        "import { todos } from '@/schema';",
        '',
        'export const todoRows = db.todos;',
        '',
        'function rowOf(table: typeof db.todos, id: string) {',
        '  return table.where(eq(todos.id, id));',
        '}',
        '',
        'export function picked(id: string): string {',
        "  return rowOf(todoRows, id) === undefined ? id : 'picked';",
        '}',
      ),
      what: 'a table of its handle, `db.todos`',
    },
    {
      rows: file(
        "import { orm } from '@/db';",
        '',
        'const query = orm.query;',
        '',
        'function firstOf(source: typeof orm.query) {',
        '  return source.todos.findFirst();',
        '}',
        '',
        'export function picked(id: string): string {',
        "  return firstOf(query) === undefined ? id : 'picked';",
        '}',
      ),
      what: 'a member of its Drizzle, `orm.query`',
    },
  ])(
    'judges a component shared whose helper hands a function a constant of the database’s holds: $what',
    async ({ rows }) => {
      const { compiled: done } = await compiled({
        'components/table-label.reactive.tsx': file(
          "import { picked } from '@/rows';",
          '',
          'export default function TableLabel({ id }: { id: string }) {',
          '  const label = picked(id);',
          '  return <p>{label}</p>;',
          '}',
        ),
        'rows.ts': rows,
      });

      expect(sharedOf(done, 'components/table-label')).toBe(true);
    },
  );

  it('judges no component shared that reaches a JSON module — of its own import, through a helper its server part calls, or an element it renders — whose object any code may change in place', async () => {
    const { compiled: done } = await compiled({
      'components/json-badge.reactive.tsx': file(
        "import labels from '@/labels.json';",
        '',
        'export default function JsonBadge() {',
        '  const viewer = labels.viewer;',
        '  return <p>{viewer}</p>;',
        '}',
      ),
      'components/json-banner.reactive.tsx': file(
        "import { viewerLabel } from '@/label-text';",
        '',
        'export default function JsonBanner() {',
        '  const viewer = viewerLabel();',
        '  return <p>{viewer}</p>;',
        '}',
      ),
      'components/json-card.reactive.tsx': file(
        "import { Label } from '@/ui/label';",
        '',
        'export default function JsonCard() {',
        '  return (',
        '    <p>',
        '      <Label />',
        '    </p>',
        '  );',
        '}',
      ),
      'label-text.ts': file(
        "import labels from '@/labels.json';",
        '',
        'export function viewerLabel(): string {',
        '  return labels.viewer;',
        '}',
      ),
      'labels.json': '{ "viewer": "" }\n',
      'ui/label.tsx': file(
        "import labels from '@/labels.json';",
        '',
        'export function Label() {',
        '  return <span>{labels.viewer}</span>;',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/json-badge')).toBe(
      "`components/json-badge` reaches `default` of `labels.json`, a module's state that what runs for another viewer may change",
    );
    expect(sharedOf(done, 'components/json-banner')).toBe(
      "`components/json-banner` reaches `default` of `labels.json`, a module's state that what runs for another viewer may change",
    );
    expect(sharedOf(done, 'components/json-card')).toBe(
      "`components/json-card` reaches `default` of `labels.json`, a module's state that what runs for another viewer may change",
    );
  });

  it('judges no component shared that renders an element reading a module’s state, which a layout writes for a viewer', async () => {
    const { compiled: done } = await compiled({
      'app/viewers/layout.tsx': file(
        "import { cookies } from 'next/headers';",
        "import type { ReactNode } from 'react';",
        "import { box } from '@/viewer-box';",
        '',
        'export default async function ViewersLayout({ children }: { children: ReactNode }) {',
        "  box.viewer = (await cookies()).get('viewer')?.value ?? '';",
        '  return children;',
        '}',
      ),
      'components/viewer-card.reactive.tsx': file(
        "import { ViewerName } from '@/ui/viewer-name';",
        '',
        'export default function ViewerCard() {',
        '  return (',
        '    <p>',
        '      Signed in as <ViewerName />',
        '    </p>',
        '  );',
        '}',
      ),
      'ui/viewer-name.tsx': file(
        "import { viewerName } from '@/viewer-box';",
        '',
        'export function ViewerName() {',
        '  return <span>{viewerName()}</span>;',
        '}',
      ),
      'viewer-box.ts': file(
        "export const box = { viewer: '' };",
        '',
        'export function viewerName(): string {',
        '  return box.viewer;',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/viewer-card')).toBe(
      "`components/viewer-card` reaches `box` of `viewer-box.ts`, a module's state that what runs for another viewer may change",
    );
  });

  it('judges no component shared that renders an element reading the request, which the cached component may not', async () => {
    const { compiled: done } = await compiled({
      'components/greeting-card.reactive.tsx': file(
        "import { Greeting } from '@/ui/greeting';",
        '',
        'export default function GreetingCard() {',
        '  return (',
        '    <section>',
        '      <Greeting />',
        '    </section>',
        '  );',
        '}',
      ),
      'ui/greeting.tsx': file(
        "import { cookies } from 'next/headers';",
        '',
        'export async function Greeting() {',
        "  const name = (await cookies()).get('name')?.value ?? 'guest';",
        '  return <p>Hello {name}</p>;',
        '}',
      ),
    });

    expect(sharedOf(done, 'components/greeting-card')).toBe(
      '`components/greeting-card` renders what reads the request (`next/headers`)',
    );
  });

  it('judges no component shared that renders an element reading the request by the module’s file, or by the module of Next.js’s own that holds it — and one shared whose element imports a type of it alone', async () => {
    const cardOf = (name: string, ui: string): string => {
      return file(
        `import { Greeting } from '@/ui/${ui}';`,
        '',
        `export default function ${name}() {`,
        '  return (',
        '    <section>',
        '      <Greeting />',
        '    </section>',
        '  );',
        '}',
      );
    };
    const named = (imported: string): string => {
      return file(
        imported,
        '',
        'export async function Greeting() {',
        "  const name = (await cookies()).get('name')?.value ?? 'guest';",
        '  return <p>Hello {name}</p>;',
        '}',
      );
    };
    const { compiled: done } = await compiled({
      'components/by-file.reactive.tsx': cardOf('ByFile', 'by-file'),
      'components/by-own-module.reactive.tsx': cardOf('ByOwnModule', 'by-own-module'),
      'components/connected.reactive.tsx': cardOf('Connected', 'connected'),
      'components/typed.reactive.tsx': cardOf('Typed', 'typed'),
      'ui/by-file.tsx': named("import { cookies } from 'next/headers.js';"),
      'ui/by-own-module.tsx': named("import { cookies } from 'next/dist/server/request/cookies';"),
      'ui/connected.tsx': file(
        "import { connection } from 'next/server.js';",
        '',
        'export async function Greeting() {',
        '  await connection();',
        '  return <p>Hello</p>;',
        '}',
      ),
      'ui/typed.tsx': file(
        "import { type ReadonlyHeaders } from 'next/headers';",
        '',
        'export function Greeting({ seen }: { readonly seen?: ReadonlyHeaders }) {',
        "  return <p>Hello {seen === undefined ? 'guest' : 'again'}</p>;",
        '}',
      ),
    });

    expect(sharedOf(done, 'components/by-file')).toBe(
      '`components/by-file` renders what reads the request (`next/headers`)',
    );
    expect(sharedOf(done, 'components/by-own-module')).toBe(
      '`components/by-own-module` renders what reads the request (`next/headers`)',
    );
    expect(sharedOf(done, 'components/connected')).toBe(
      '`components/connected` renders what reads the request (`connection`)',
    );
    expect(sharedOf(done, 'components/typed')).toBe(true);
  });

  it('judges no component shared that renders a reactive component a module re-exports, whose root reads the request’s session', async () => {
    const { compiled: done } = await compiled({
      'components/board-shelf.reactive.tsx': file(
        "import { Workspace } from '@/ui/boards';",
        '',
        'export default function BoardShelf() {',
        '  return (',
        '    <section>',
        '      <Workspace projectId="p1" />',
        '    </section>',
        '  );',
        '}',
      ),
      'ui/boards.ts': file(
        "export { default as Workspace } from '@/components/personal-workspace.reactive';",
      ),
    });

    expect(sharedOf(done, 'components/board-shelf')).toBe(
      "`components/board-shelf` renders `components/personal-workspace` through a module, a root the host renders for the request's session",
    );
  });
});
