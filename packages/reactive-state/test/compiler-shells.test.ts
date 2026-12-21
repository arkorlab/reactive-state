import type { API } from 'typescript/sync';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openTypeScript } from '../src/compiler/index.ts';
import type { RouteRegistration } from '../src/routing.ts';
// This suite compiles the fixture's application of D1 (`reactiveDb` of a Drizzle schema of
// SQLite's tables), its own sources.
import {
  type Application,
  compiledApp,
  application,
  source,
  output,
  removed,
} from './fixtures/application.ts';
import { contentsOf, file, HUB } from './fixtures/drizzle-hub.ts';

/**
 * What a compile judges a shell route (`ShellRegistration`), of the specification's hubs and of
 * what differs from them: a root that decides the visitor and answers one element of its props,
 * whose tree reads nothing a shared route may not but in the parts a `<Suspense>` holds, each
 * visitor's own. Anything else is the request's, with why — the fifth version's route, as before.
 */

const TEAM_HUB = 'components/team-hub.reactive.tsx';
const HUB_CONTENTS = 'components/hub-contents.reactive.tsx';
const BOARD = 'components/board-contents.reactive.tsx';
const WORKSPACE_ECHO = 'components/workspace-echo.reactive.tsx';
const ECHO = 'components/echo.reactive.tsx';
/** Why contents whose one part is rendered outside every `<Suspense>` too are no shell. */
const NO_PART =
  "`components/hub-contents` renders no part a `<Suspense>` holds that is each visitor's own";
const TEAM_ROUTE = '/teams/[projectId]/hub';
const SHELL = { child: 'components/hub-contents', props: { projectId: 'projectId' } };

interface Manifested {
  readonly routes: readonly RouteRegistration[];
}

/** `text` with its one `from` made `to`; a failure of the test where it holds none. */
function swapped(text: string, from: string, to: string): string {
  const at = text.indexOf(from);
  if (at === -1) {
    throw new Error(`The source holds no ${from}.`);
  }
  return `${text.slice(0, at)}${to}${text.slice(at + from.length)}`;
}

/** The team hub's root, its source with `from` made `to`. */
async function teamHubWith(from: string, to: string): Promise<Record<string, string>> {
  return { [TEAM_HUB]: swapped(await source(TEAM_HUB), from, to) };
}

/** Each case compiles the whole application: past the default, as the machine is loaded. */
const COMPILE_MS = 60_000;

const PUBLIC_BOARD = 'components/public-board.reactive.tsx';
const BOARD_ROUTE = '/boards/[projectId]';
const CONTENTS = 'components/board-contents';

/**
 * `'use server'` modules of the hub on Drizzle (`drizzle-hub.ts`), each of an operation that reads a
 * project through Drizzle: one that runs nothing as it loads, and one that prepares its statement as
 * it loads, which every request then shares.
 */
const FIND_LATER = file(
  "'use server';",
  '',
  "import { eq } from 'drizzle-orm';",
  '',
  "import { orm } from '@/db';",
  "import { projects } from '@/schema';",
  '',
  'export async function find(id: string) {',
  '  return orm.select().from(projects).where(eq(projects.id, id));',
  '}',
);
const FIND_PREPARED = file(
  "'use server';",
  '',
  "import { eq, sql } from 'drizzle-orm';",
  '',
  "import { orm } from '@/db';",
  "import { projects } from '@/schema';",
  '',
  "const byId = orm.select().from(projects).where(eq(projects.id, sql.placeholder('id'))).prepare();",
  '',
  'export async function find(id: string) {',
  '  return byId.all({ id });',
  '}',
);

/** A `'use server'` module whose operation reads a driver of Drizzle's, which is a library. */
const FIND_DRIVEN = file(
  "'use server';",
  '',
  "import { drizzle } from 'drizzle-orm/d1';",
  '',
  'export async function find(id: string) {',
  "  return typeof drizzle === 'function' ? id : '';",
  '}',
);

/** A helper of no directive that calls the operation `find`. */
const FIND_HELPER = file(
  "import { find } from '@/actions/find';",
  '',
  'export async function helped(id: string) {',
  '  return find(id);',
  '}',
);

/** A helper of no directive that calls whatever function it is handed. */
const INVOKE = file(
  'export async function invoke<R>(',
  '  run: (id: string) => Promise<R>,',
  '  id: string,',
  '): Promise<R> {',
  '  return run(id);',
  '}',
);

/** What a reason says `actions/find.ts` runs as it loads, and what to do of it. */
const PREPARES =
  '`actions/find.ts` runs `orm.select()` — which may make a query builder or read rows that every request would share: run it inside the function that reads, or make the value of literals alone';

/** Why `party`, whose own reach — a helper it imports — reaches what `actions/find.ts` runs as it loads, is no one rendering. */
function loadedBy(party: string): string {
  return `\`${party}\` is evaluated after code that runs as its module loads, beside Drizzle's builders — ${PREPARES}`;
}

/** Why `party`, whose code calls `find`, is no one rendering where that module `holds` what one rendering cannot. */
function findHolding(party: string, holds: string): string {
  return `\`${party}\` may call the server operation \`find\` of \`actions/find.ts\` as it renders, which ${holds}: hand the operation to a form, and move what a render reads into a module of its own`;
}

/**
 * The hub on Drizzle whose contents, and the public board's root, call `find` of `operation`: of
 * their own code (`own`), which hands it to a helper that calls what it is handed — a render calls
 * no operation itself — or through a helper of no directive that they import, which calls it.
 */
async function callingFind(operation: string, own: boolean): Promise<Record<string, string>> {
  const imported = own
    ? "import { find } from '@/actions/find';\nimport { invoke } from '@/invoke';"
    : "import { helped } from '@/board-helper';";
  const called = own ? '  await invoke(find, projectId);' : '  await helped(projectId);';
  const authorized = '  const project = await requirePublishedProject(projectId);';
  const board = swapped(
    swapped(
      await source(PUBLIC_BOARD),
      "import { requirePublishedProject } from '@/publication';",
      `${imported}\nimport { requirePublishedProject } from '@/publication';`,
    ),
    authorized,
    `${authorized}\n${called}`,
  );
  return {
    ...HUB,
    ...(own ? { 'invoke.ts': INVOKE } : { 'board-helper.ts': FIND_HELPER }),
    'actions/find.ts': operation,
    [BOARD]: contentsOf({ imports: [imported], lines: [called] }),
    [PUBLIC_BOARD]: board,
  };
}

/** What a compile says of the team hub, of the public board, and of each component as a shared child. */
interface CalledJudged {
  readonly hub: { readonly shell: unknown; readonly unshelled: string | undefined };
  readonly board: { readonly private: string | undefined; readonly shared: boolean | undefined };
  readonly children: Readonly<
    Record<string, { readonly shareable?: boolean; readonly unshared?: string } | undefined>
  >;
}

describe('the compile of a shell route', { timeout: COMPILE_MS }, () => {
  let api: API;
  const apps: Application[] = [];

  beforeAll(() => {
    api = openTypeScript();
  });

  afterAll(async () => {
    api[Symbol.dispose]();
    await Promise.all(apps.map(async (app) => removed(app)));
  });

  /** The registration of the team hub, of the application with `files` over its own. */
  async function teamHubOf(files: Readonly<Record<string, string>>): Promise<unknown> {
    const app = await application(files);
    apps.push(app);
    const compiled = compiledApp(app, api);
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifested;
    const route = manifest.routes.find((each) => each.route === TEAM_ROUTE);
    return { refusals: compiled.refusals, shell: route?.shell, unshelled: route?.unshelled };
  }

  /** What the compile says of the hub, of the public board, and of each component as a shared child, of `files`. */
  async function judgedOf(files: Readonly<Record<string, string>>): Promise<CalledJudged> {
    const app = await application(files);
    apps.push(app);
    const compiled = compiledApp(app, api);

    expect(compiled.refusals.map((refusal) => refusal.message)).toStrictEqual([]);

    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifested & {
      readonly components: CalledJudged['children'];
    };
    const hub = manifest.routes.find((each) => each.route === TEAM_ROUTE);
    const board = manifest.routes.find((each) => each.route === BOARD_ROUTE);
    return {
      board: { private: board?.private, shared: board?.shared },
      children: manifest.components,
      hub: { shell: hub?.shell, unshelled: hub?.unshelled },
    };
  }

  it('registers the team hub a shell of its contents, of its param', async () => {
    await expect(teamHubOf({})).resolves.toStrictEqual({
      refusals: [],
      shell: SHELL,
      unshelled: undefined,
    });
  });

  it('registers none of a root that answers otherwise than with one element, last', async () => {
    const files = await teamHubWith(
      '  await requireProjectAccess(user, projectId);',
      "  await requireProjectAccess(user, projectId);\n  if (projectId === 'p9') return null;",
    );

    await expect(teamHubOf(files)).resolves.toMatchObject({
      shell: undefined,
      unshelled: '`components/team-hub` answers otherwise than with one element, last',
    });
  });

  it('registers none of a root that hands its child what is no prop of its own as it is', async () => {
    const local = await teamHubWith(
      '  return <HubContents projectId={projectId} />;',
      '  const shown = projectId;\n  return <HubContents projectId={shown} />;',
    );
    const computed = await teamHubWith(
      '<HubContents projectId={projectId} />',
      '<HubContents projectId={user.id} />',
    );
    const keyed = await teamHubWith(
      '<HubContents projectId={projectId} />',
      '<HubContents key={projectId} projectId={projectId} />',
    );
    const whole =
      '`components/team-hub` hands `components/hub-contents` what is no prop of its own as it is';

    await expect(teamHubOf(local)).resolves.toMatchObject({
      unshelled:
        '`components/team-hub` hands `components/hub-contents` `shown`, which is no prop of its own as it is',
    });
    await expect(teamHubOf(computed)).resolves.toMatchObject({ unshelled: whole });
    await expect(teamHubOf(keyed)).resolves.toMatchObject({ unshelled: whole });
  });

  it('registers the team hub a shell where its guards only read its param', async () => {
    const files = await teamHubWith(
      '  await requireProjectAccess(user, projectId);',
      "  await requireProjectAccess(user, projectId);\n  if (!projectId || -projectId.length > 0) throw new Error('No project.');",
    );

    await expect(teamHubOf(files)).resolves.toMatchObject({ shell: SHELL, unshelled: undefined });
  });

  it.each([
    ['destructured into', "  ({ projectId } = { projectId: 'p9' });"],
    [
      'written in a function it calls',
      "  const reset = () => {\n    projectId = 'p9';\n  };\n  reset();",
    ],
    ['set by a loop', "  for (projectId of ['p9']) {\n    break;\n  }"],
    ['taken from', "  projectId %= 'p9';"],
    ['destructured as an array', "  [projectId] = ['p9'];"],
    [
      'written in a computed key of a pattern',
      "  let ignored: number;\n  ({ [projectId = 'p9']: ignored } = { p9: 0 });\n  void ignored;",
    ],
    ['written by code of text', '  eval("projectId = \'p9\'");'],
    ['written by code of text in parentheses', "  (eval)('projectId = `p9`');"],
  ])('registers none of a root whose param is %s before it answers', async (_how, written) => {
    const files = await teamHubWith(
      '  await requireProjectAccess(user, projectId);',
      `  await requireProjectAccess(user, projectId);\n${written}`,
    );

    await expect(teamHubOf(files)).resolves.toMatchObject({
      shell: undefined,
      unshelled:
        '`components/team-hub` hands `components/hub-contents` `projectId`, which is no prop of its own as it is',
    });
  });

  // A `var` of the param's name is the root's own binding, hoisted, which it sets: the compile
  // refuses the root before any shell is judged of it (`analyze.ts`), a name declared twice.
  it.each([
    ['by a loop', "  for (var projectId of ['p9']) {\n    break;\n  }"],
    ['by a loop over keys', '  for (var projectId in { p9: 0 }) {\n    break;\n  }'],
    ['with a value', "  var projectId = 'p9';"],
    ['in a block', "  if (user) {\n    var projectId = 'p9';\n  }"],
    ['by a pattern', "  var { projectId } = { projectId: 'p9' };"],
  ])('refuses a root whose param is declared again %s', async (_how, written) => {
    const files = await teamHubWith(
      '  await requireProjectAccess(user, projectId);',
      `  await requireProjectAccess(user, projectId);\n${written}`,
    );
    const app = await application(files);
    apps.push(app);

    expect(compiledApp(app, api).refusals).toMatchObject([
      {
        fileName: TEAM_HUB,
        reason: expect.stringContaining(
          "`projectId` is declared twice among the component's top-level names",
        ) as unknown,
      },
    ]);
  });

  it('registers the team hub a shell where its `<Suspense>` holds its part in a list', async () => {
    const written = await source(HUB_CONTENTS);
    const listed = swapped(
      written,
      '        <PersonalWorkspace projectId={projectId} />\n      </Suspense>',
      '        {[<PersonalWorkspace key="workspace" projectId={projectId} />]}\n      </Suspense>',
    );

    // An array's elements are children as they stand: the part is the hole it was.
    await expect(teamHubOf({ [HUB_CONTENTS]: listed })).resolves.toMatchObject({
      shell: SHELL,
      unshelled: undefined,
    });
  });

  it('registers none of contents that render a part outside every `<Suspense>` too, in a fragment', async () => {
    const written = await source(HUB_CONTENTS);
    const doubled = swapped(
      written,
      '<BoardContents projectId={projectId} />',
      '<BoardContents projectId={projectId} />\n      <>\n        <PersonalWorkspace projectId={projectId} />\n      </>',
    );

    // The part outside every `<Suspense>` is no hole, nor is it inside one: the contents leave none.
    await expect(teamHubOf({ [HUB_CONTENTS]: doubled })).resolves.toMatchObject({
      shell: undefined,
      unshelled:
        "`components/hub-contents` renders no part a `<Suspense>` holds that is each visitor's own",
    });
  });

  it('registers none of contents that render a part outside every `<Suspense>` through another component', async () => {
    const written = await source(HUB_CONTENTS);
    const echoed = swapped(
      swapped(
        written,
        '<BoardContents projectId={projectId} />',
        '<BoardContents projectId={projectId} />\n      <WorkspaceEcho projectId={projectId} />',
      ),
      "import PersonalWorkspace from '@/components/personal-workspace.reactive';",
      "import PersonalWorkspace from '@/components/personal-workspace.reactive';\nimport WorkspaceEcho from '@/components/workspace-echo.reactive';",
    );
    const echo = [
      "import PersonalWorkspace from '@/components/personal-workspace.reactive';",
      '',
      'export default function WorkspaceEcho({ projectId }: { projectId: string }) {',
      '  return <PersonalWorkspace projectId={projectId} />;',
      '}',
      '',
    ].join('\n');

    await expect(
      teamHubOf({ [HUB_CONTENTS]: echoed, [WORKSPACE_ECHO]: echo }),
    ).resolves.toMatchObject({
      shell: undefined,
      // Rendered outside every hole by the echo, the part is the tree's, and no hole is left.
      unshelled:
        "`components/hub-contents` renders no part a `<Suspense>` holds that is each visitor's own",
    });
  });

  it('registers none of contents that render a part outside every `<Suspense>` in a list’s callback', async () => {
    const listed = swapped(
      await source(HUB_CONTENTS),
      '<BoardContents projectId={projectId} />',
      '<BoardContents projectId={projectId} />\n      {[projectId].map((id) => <PersonalWorkspace key={id} projectId={id} />)}',
    );

    // The part a `<Suspense>` holds is rendered where it stands too: the tree's, and no hole.
    await expect(teamHubOf({ [HUB_CONTENTS]: listed })).resolves.toMatchObject({
      shell: undefined,
      unshelled: NO_PART,
    });
  });

  it('registers none of a tree whose browser part renders a part outside every `<Suspense>`', async () => {
    const contents = swapped(
      swapped(
        await source(HUB_CONTENTS),
        '<BoardContents projectId={projectId} />',
        '<BoardContents projectId={projectId} />\n      <Echo projectId={projectId} />',
      ),
      "import PersonalWorkspace from '@/components/personal-workspace.reactive';",
      "import PersonalWorkspace from '@/components/personal-workspace.reactive';\nimport Echo from '@/components/echo.reactive';",
    );
    const echo = [
      "import { Suspense } from 'react';",
      "import { useReactiveState } from '@arkorlab/reactive-state';",
      "import PersonalWorkspace from '@/components/personal-workspace.reactive';",
      '',
      'export default function Echo({ projectId }: { projectId: string }) {',
      "  if (projectId === '') {",
      '    return (',
      '      <Suspense fallback={<p>pending</p>}>',
      '        <PersonalWorkspace projectId={projectId} />',
      '      </Suspense>',
      '    );',
      '  }',
      '  const [open, setOpen] = useReactiveState(false);',
      '  return (',
      '    <div>',
      '      <button type="button" onClick={() => setOpen(!open)}>toggle</button>',
      '      <PersonalWorkspace projectId={projectId} />',
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n');

    await expect(teamHubOf({ [HUB_CONTENTS]: contents, [ECHO]: echo })).resolves.toMatchObject({
      shell: undefined,
      unshelled: NO_PART,
    });
  });

  it('registers none of a tree that reads a module’s state, which a root may write through a helper', async () => {
    const root = swapped(
      swapped(
        await source(TEAM_HUB),
        '  await requireProjectAccess(user, projectId);',
        '  await requireProjectAccess(user, projectId);\n  put(box, user.id);',
      ),
      "import HubContents from '@/components/hub-contents.reactive';",
      "import HubContents from '@/components/hub-contents.reactive';\nimport { box } from '@/viewer-store';\nimport { put } from '@/viewer-put';",
    );
    const reading = swapped(
      await source(HUB_CONTENTS),
      '  return (\n    <main',
      '  const viewer = box.viewer;\n  return (\n    <main',
    );
    const contents = swapped(
      swapped(
        reading,
        '<BoardContents projectId={projectId} />',
        '<BoardContents projectId={projectId} />\n      <p>{viewer}</p>',
      ),
      "import { Suspense } from 'react';",
      "import { Suspense } from 'react';\nimport { box } from '@/viewer-store';",
    );

    await expect(
      teamHubOf({
        [HUB_CONTENTS]: contents,
        [TEAM_HUB]: root,
        'viewer-put.ts':
          'export function put(target: { viewer: string }, value: string): void {\n  target.viewer = value;\n}\n',
        'viewer-store.ts': "export const box = { viewer: '' };\n",
      }),
    ).resolves.toMatchObject({
      shell: undefined,
      unshelled: expect.stringContaining('`box`') as unknown,
    });
  });

  it.each([
    {
      store: "export function viewer(): string {\n  return viewer.last;\n}\nviewer.last = '';\n",
      where: 'at its top level',
    },
    {
      store:
        "export function viewer(): string {\n  return viewer.last;\n}\n{\n  viewer.last = '';\n}\n",
      where: 'in a block',
    },
    {
      store:
        "export function viewer(): string {\n  return viewer.last;\n}\nObject.assign(viewer, { last: '' });\n",
      where: 'through `Object.assign`',
    },
    {
      store:
        "export function viewer(): string {\n  return viewer.last;\n}\n(() => {\n  viewer.last = '';\n})();\n",
      where: 'in a function it calls',
    },
    {
      store:
        "export function viewer(): string {\n  return viewer.last;\n}\nif (typeof viewer === 'function') {\n  viewer.last = '';\n}\n",
      where: 'in a branch',
    },
    {
      store:
        "export function viewer(): string {\n  return viewer.last;\n}\ntry {\n  viewer.last = '';\n} catch {}\n",
      where: 'in a `try`',
    },
    {
      store:
        "export function viewer(): string {\n  return viewer.last;\n}\nvoid ((viewer.first = ''), (viewer.last = ''));\n",
      where: 'in an expression',
    },
    {
      store: "export const viewer: { (): string; last?: string } = () => viewer.last ?? '';\n",
      where: 'by its annotation',
    },
    {
      store: "export function viewer(): string {\n  return 'viewer';\n}\n[viewer.last] = [''];\n",
      where: 'through an array pattern',
    },
    {
      store:
        "export function viewer(): string {\n  return 'viewer';\n}\n({ last: viewer.last } = { last: '' });\n",
      where: 'through an object pattern',
    },
    {
      store: "export const viewer = (() => 'viewer') as { (): string; last?: string };\n",
      where: 'by an assertion',
    },
    {
      store:
        "interface Meta {\n  last?: string;\n}\ninterface Viewer extends Meta {\n  (): string;\n}\nexport const viewer: Viewer = () => 'viewer';\n",
      where: 'by a member it inherits',
    },
  ])(
    'registers none of a tree that reads a member a module gives a function $where',
    async ({ store }) => {
      const root = swapped(
        swapped(
          await source(TEAM_HUB),
          '  await requireProjectAccess(user, projectId);',
          '  await requireProjectAccess(user, projectId);\n  put(viewer, user.id);',
        ),
        "import HubContents from '@/components/hub-contents.reactive';",
        "import HubContents from '@/components/hub-contents.reactive';\nimport { viewer } from '@/viewer-store';\nimport { put } from '@/viewer-put';",
      );
      const reading = swapped(
        await source(HUB_CONTENTS),
        '  return (\n    <main',
        '  const last = viewer.last;\n  return (\n    <main',
      );
      const contents = swapped(
        swapped(
          reading,
          '<BoardContents projectId={projectId} />',
          '<BoardContents projectId={projectId} />\n      <p>{last}</p>',
        ),
        "import { Suspense } from 'react';",
        "import { Suspense } from 'react';\nimport { viewer } from '@/viewer-store';",
      );

      await expect(
        teamHubOf({
          [HUB_CONTENTS]: contents,
          [TEAM_HUB]: root,
          'viewer-put.ts':
            'export function put(target: { last: string }, value: string): void {\n  target.last = value;\n}\n',
          'viewer-store.ts': store,
        }),
      ).resolves.toMatchObject({
        shell: undefined,
        unshelled: expect.stringContaining('`viewer`') as unknown,
      });
    },
  );

  it.each([
    {
      how: 'a member',
      store: "export const viewer: { (): string; last?: string } = () => 'viewer';\n",
    },
    {
      how: 'an index signature',
      store: "export const viewer: { (): string; [key: string]: unknown } = () => 'viewer';\n",
    },
    {
      how: 'a mapped type',
      store: "export const viewer: (() => string) & { [K in 'last']?: string } = () => 'viewer';\n",
    },
  ])('registers none of a tree that reads a function its type gives $how', async ({ store }) => {
    const contents = swapped(
      swapped(
        await source(HUB_CONTENTS),
        '<BoardContents projectId={projectId} />',
        '<BoardContents projectId={projectId} />\n      <p>{viewer()}</p>',
      ),
      "import { Suspense } from 'react';",
      "import { Suspense } from 'react';\nimport { viewer } from '@/viewer-store';",
    );

    await expect(
      teamHubOf({ [HUB_CONTENTS]: contents, 'viewer-store.ts': store }),
    ).resolves.toMatchObject({
      shell: undefined,
      unshelled: expect.stringContaining('`viewer`') as unknown,
    });
  });

  it('registers a tree whose module merges a namespace of types alone with a function', async () => {
    const contents = swapped(
      swapped(
        await source(HUB_CONTENTS),
        '<BoardContents projectId={projectId} />',
        '<BoardContents projectId={projectId} />\n      <p>{viewer()}</p>',
      ),
      "import { Suspense } from 'react';",
      "import { Suspense } from 'react';\nimport { viewer } from '@/viewer-store';",
    );

    await expect(
      teamHubOf({
        [HUB_CONTENTS]: contents,
        'viewer-store.ts': [
          'export function viewer(options?: viewer.Options): string {',
          "  return options?.label ?? 'viewer';",
          '}',
          'export namespace viewer {',
          '  export type Options = { label?: string };',
          '}',
          '',
        ].join('\n'),
      }),
    ).resolves.toMatchObject({ shell: SHELL });
  });

  it.each([
    {
      held: "{projectId !== '' && <PersonalWorkspace projectId={projectId} />}",
      how: 'a condition',
    },
    {
      held: "{projectId === '' ? null : <PersonalWorkspace projectId={projectId} />}",
      how: 'a branch',
    },
    {
      held: '{(<PersonalWorkspace projectId={projectId} /> as ReactNode)}',
      how: 'a cast',
    },
    {
      held: '{(<PersonalWorkspace projectId={projectId} /> satisfies ReactNode)}',
      how: 'a `satisfies`',
    },
    {
      held: '{(<PersonalWorkspace projectId={projectId} />)!}',
      how: 'a non-null assertion',
    },
    {
      held: "{projectId === '' ? null : (<PersonalWorkspace projectId={projectId} /> as ReactNode)}",
      how: 'a cast in a branch',
    },
  ])('registers a shell of a part a `<Suspense>` holds through $how', async ({ held }) => {
    const contents = swapped(
      await source(HUB_CONTENTS),
      '        <PersonalWorkspace projectId={projectId} />',
      `        ${held}`,
    );

    await expect(teamHubOf({ [HUB_CONTENTS]: contents })).resolves.toMatchObject({
      shell: SHELL,
    });
  });

  it('registers none of a tree that reads a member another module gives a function it imports', async () => {
    const root = swapped(
      swapped(
        await source(TEAM_HUB),
        '  await requireProjectAccess(user, projectId);',
        '  await requireProjectAccess(user, projectId);\n  put(viewer, user.id);',
      ),
      "import HubContents from '@/components/hub-contents.reactive';",
      "import HubContents from '@/components/hub-contents.reactive';\nimport { viewer } from '@/viewer-held';\nimport { put } from '@/viewer-put';",
    );
    const contents = swapped(
      swapped(
        await source(HUB_CONTENTS),
        '<BoardContents projectId={projectId} />',
        '<BoardContents projectId={projectId} />\n      <p>{viewer.last}</p>',
      ),
      "import { Suspense } from 'react';",
      "import { Suspense } from 'react';\nimport { viewer } from '@/viewer-held';",
    );

    await expect(
      teamHubOf({
        [HUB_CONTENTS]: contents,
        [TEAM_HUB]: root,
        'viewer-held.ts':
          "import { viewer } from '@/viewer-store';\n\nviewer.last = '';\n\nexport { viewer };\n",
        'viewer-put.ts':
          'export function put(target: { last: string }, value: string): void {\n  target.last = value;\n}\n',
        'viewer-store.ts': "export function viewer(): string {\n  return 'viewer';\n}\n",
      }),
    ).resolves.toMatchObject({
      shell: undefined,
      unshelled: expect.stringContaining('`viewer`') as unknown,
    });
  });

  it('registers a tree whose module writes a member of a name a function of its declares again', async () => {
    const contents = swapped(
      swapped(
        await source(HUB_CONTENTS),
        '<BoardContents projectId={projectId} />',
        '<BoardContents projectId={projectId} />\n      <p>{viewer()}</p>',
      ),
      "import { Suspense } from 'react';",
      "import { Suspense } from 'react';\nimport { viewer } from '@/viewer-store';",
    );

    await expect(
      teamHubOf({
        [HUB_CONTENTS]: contents,
        'viewer-store.ts': [
          'export function viewer(): string {',
          "  return 'viewer';",
          '}',
          'export function scratch(): string {',
          "  const viewer = { last: '' };",
          "  viewer.last = 'scratch';",
          '  return viewer.last;',
          '}',
          '',
        ].join('\n'),
      }),
    ).resolves.toMatchObject({ shell: SHELL });
  });

  /**
   * A module of server operations the authority registers by its file's name runs for one visitor
   * though nothing imports it (`filesRun`): what an operation of it writes of what the tree reads,
   * or of what renders around the page, the next visitor's shell would hold.
   */
  it('registers none of a tree that reads what an operation of a module nothing imports writes', async () => {
    const contents = swapped(
      swapped(
        await source(HUB_CONTENTS),
        '<BoardContents projectId={projectId} />',
        '<BoardContents projectId={projectId} />\n      <p>{viewer.last}</p>',
      ),
      "import { Suspense } from 'react';",
      "import { Suspense } from 'react';\nimport { viewer } from '@/viewer-store';",
    );

    await expect(
      teamHubOf({
        [HUB_CONTENTS]: contents,
        'actions/remember.operations.ts': [
          "'use server';",
          '',
          "import { viewer } from '@/viewer-store';",
          '',
          'export async function remember(id: string): Promise<void> {',
          '  viewer.last = id;',
          '}',
          '',
        ].join('\n'),
        'viewer-store.ts': "export function viewer(): string {\n  return 'viewer';\n}\n",
      }),
    ).resolves.toStrictEqual({
      refusals: [],
      shell: undefined,
      unshelled:
        "`components/hub-contents` reaches `viewer` of `viewer-store.ts`, which `actions/remember.operations.ts` writes between calls: what runs for one viewer leaves there what another's reads",
    });
  });

  it('registers none of a route whose layout reads what an operation of a module nothing imports writes', async () => {
    await expect(
      teamHubOf({
        'actions/remember.operations.ts': [
          "'use server';",
          '',
          "import { box } from '@/viewer-box';",
          '',
          'export async function remember(id: string): Promise<void> {',
          '  box.viewer = id;',
          '}',
          '',
        ].join('\n'),
        'app/teams/layout.tsx': [
          "import type { ReactNode } from 'react';",
          "import { box } from '@/viewer-box';",
          '',
          'export default function Layout({ children }: { children: ReactNode }) {',
          '  return <section data-viewer={box.viewer}>{children}</section>;',
          '}',
          '',
        ].join('\n'),
        'viewer-box.ts': "export const box = { viewer: '' };\n",
      }),
    ).resolves.toStrictEqual({
      refusals: [],
      shell: undefined,
      unshelled:
        "reads `box` of `viewer-box.ts`, which `actions/remember.operations.ts` writes between calls: what one request leaves there, another's reads",
    });
  });

  it('registers none of a route under route middleware, whose delivery route answers it', async () => {
    const middleware = [
      "import type { RouteMiddleware } from '@arkorlab/reactive-state/server';",
      '',
      'export default (async (_context, next) => {',
      '  const response = await next();',
      '  return response;',
      '}) satisfies RouteMiddleware;',
      '',
    ].join('\n');

    await expect(teamHubOf({ 'app/teams/middleware.ts': middleware })).resolves.toMatchObject({
      shell: undefined,
      unshelled:
        'route middleware is around its page, and its delivery route answers each request of it',
    });
  });

  it('registers none of contents that leave no part to each visitor', async () => {
    const written = await source(HUB_CONTENTS);
    const opened = written.indexOf('<Suspense fallback={');
    const closed = written.indexOf('}>', opened) + '}>'.length;
    const unsuspended = swapped(
      `${written.slice(0, opened)}<>${written.slice(closed)}`,
      '</Suspense>',
      '</>',
    );

    await expect(teamHubOf({ [HUB_CONTENTS]: unsuspended })).resolves.toMatchObject({
      unshelled:
        "`components/hub-contents` renders no part a `<Suspense>` holds that is each visitor's own",
    });
  });

  it('registers none of a board that reads the viewer outside every part of a visitor’s own', async () => {
    const written = await source(BOARD);
    const imported = swapped(
      written,
      "import { forbidden } from '@arkorlab/reactive-state/server';",
      "import { currentUser, forbidden } from '@arkorlab/reactive-state/server';",
    );
    const identified = swapped(
      swapped(
        imported,
        '  const [project] = await orm',
        '  const viewer = await currentUser();\n  const [project] = await orm',
      ),
      '    .where(eq(projects.id, projectId));',
      '    .where(eq(projects.id, viewer === null ? projectId : projectId));',
    );

    await expect(teamHubOf({ [BOARD]: identified })).resolves.toMatchObject({
      unshelled: "`components/board-contents` reads the session's identity (`currentUser`)",
    });
  });

  it.each([
    {
      holds: 'reads `Date`, an input nothing tracks',
      operation: [
        "'use server';",
        '',
        'export async function counted(id: string): Promise<number> {',
        '  return Date.now() + id.length;',
        '}',
      ],
      what: 'reads the clock',
    },
  ])(
    'registers none of a tree whose helper calls a server operation that $what, by the call’s reason',
    async ({ holds, operation }) => {
      const written = await source(BOARD);
      const imported = swapped(
        written,
        "import { orm } from '@/db';",
        "import { orm } from '@/db';\nimport { helped } from '@/board-helper';",
      );
      const calling = swapped(
        imported,
        '  const total = counts?.total ?? 0;',
        '  const total = (counts?.total ?? 0) + (await helped(projectId)) * 0;',
      );
      const helper = [
        "import { counted } from '@/actions/counted';",
        '',
        'export async function helped(id: string): Promise<number> {',
        '  return counted(id);',
        '}',
        '',
      ].join('\n');

      await expect(
        teamHubOf({
          [BOARD]: calling,
          'actions/counted.ts': `${operation.join('\n')}\n`,
          'board-helper.ts': helper,
        }),
      ).resolves.toStrictEqual({
        refusals: [],
        shell: undefined,
        unshelled: `\`components/board-contents\` may call the server operation \`counted\` of \`actions/counted.ts\` as it renders, which ${holds}: hand the operation to a form, and move what a render reads into a module of its own`,
      });
    },
  );

  /**
   * Past a call of a `'use server'` module, a shell's judgement reads Drizzle's builders as it reads
   * its own reach: no library, and beside one, what the modules there run as they load. The public
   * board, a shared view, and the hub's contents, a shared child, are judged of the same calls by
   * judgements of their own, which read it so already.
   */
  describe('of a hub on Drizzle whose contents call an operation', () => {
    it.each([
      { own: false, what: 'a helper of the contents calls' },
      { own: true, what: 'the contents hand to a helper' },
    ])(
      'registers the shell where $what an operation whose module reaches a builder and runs nothing as it loads',
      async ({ own }) => {
        const judged = await judgedOf(await callingFind(FIND_LATER, own));

        expect(judged.board).toStrictEqual({ private: undefined, shared: true });
        expect(judged.children[CONTENTS]).toMatchObject({ shareable: true });
        expect(judged.hub).toStrictEqual({ shell: SHELL, unshelled: undefined });
      },
    );

    it('registers none where a helper of the contents calls one whose module prepares a statement as it loads, said of the contents’ own reach', async () => {
      const judged = await judgedOf(await callingFind(FIND_PREPARED, false));

      expect(judged.board).toStrictEqual({
        private: loadedBy('components/public-board'),
        shared: false,
      });
      expect(judged.children[CONTENTS]).toMatchObject({
        shareable: false,
        unshared: loadedBy(CONTENTS),
      });
      expect(judged.hub).toStrictEqual({ shell: undefined, unshelled: loadedBy(CONTENTS) });
    });

    it.each([
      {
        holds:
          'reads `drizzle` of `drizzle-orm/d1`, a library whose code the compile does not read',
        operation: FIND_DRIVEN,
        what: 'reads a driver of Drizzle’s, a library past the call too',
      },
    ])('registers none where the operation’s module $what', async ({ holds, operation }) => {
      const judged = await judgedOf(await callingFind(operation, true));

      expect(judged.board).toStrictEqual({
        private: findHolding('components/public-board', holds),
        shared: false,
      });
      expect(judged.children[CONTENTS]).toMatchObject({
        shareable: false,
        unshared: findHolding(CONTENTS, holds),
      });
      expect(judged.hub).toStrictEqual({
        shell: undefined,
        unshelled: findHolding(CONTENTS, holds),
      });
    });
  });
});
