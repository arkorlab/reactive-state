import { expect } from 'vitest';

import type { RouteRegistration } from '../../src/routing.ts';
import { type Application, application, output, source, variant } from '../fixtures/application.ts';
import { compilerApplications } from './compiler-applications.ts';

// The files and the lines the cases change are the D1 fixture's (`application()`, of `reactiveDb`
// of a Drizzle schema of SQLite's tables): the team hub's root, its contents and the board's
// operations, each as `source` reads it.

const TEAM_HUB = 'components/team-hub.reactive.tsx';

const HUB_CONTENTS = 'components/hub-contents.reactive.tsx';

/** The operations that publish a board and withdraw it, which write through `orm`. */
export const PUBLICATION = 'actions/publication.ts';

/** How a module imports the application's Drizzle, as the operations' modules do. */
export const ORM = "import { orm } from '@/db';";

/**
 * The end of `publishBoard`'s write in `PUBLICATION`, its one statement and the check of what it
 * wrote: the place an action's case adds its own calls after the operation has written.
 */
export const PUBLISHED = [
  '    .set({ published: true })',
  '    .where(and(eq(projects.id, projectId), eq(projects.ownerId, user.id)))',
  '    .returning({ id: projects.id });',
  '  if (written.length === 0) forbidden();',
].join('\n');

const TEAM_ROUTE = '/teams/[projectId]/hub';

export const SHELL = { child: 'components/hub-contents', props: { projectId: 'projectId' } };

const STORE = "export function viewer(): string {\n  return 'viewer';\n}\n";

/** The team hub's guard, which a case's root calls its helper after. */
const GUARD = '  await requireProjectAccess(user, projectId);';

/** The team hub's import of its contents, which a case's root imports its modules after. */
const IMPORTED = "import HubContents from '@/components/hub-contents.reactive';";

export const TARGET = '{ last?: string }';

/**
 * The compile's refusal of a root that writes what a shared module holds, which the base reads of
 * what a call or an assignment hands on: the component is refused, where it was no shell before.
 */
export const WRITTEN_HERE = {
  refusals: expect.arrayContaining([
    expect.stringContaining('a write here stays for the next render'),
  ]) as unknown,
};

/** A helper module of nothing the root calls. */
export const NOTHING = 'export function put(): void {}\n';

interface Manifested {
  readonly routes: readonly RouteRegistration[];
}

/** Each case compiles the whole application: past the default, as the machine is loaded. */
export const COMPILE_MS = 60_000;

/** `text` with the first of each of `swaps` made its second (`variant`), in turn. */
export function edited(text: string, swaps: readonly (readonly [string, string])[]): string {
  let result = text;
  for (const [from, to] of swaps) {
    result = variant(result, from, to);
  }
  return result;
}

/** The lines of a module, one text. */
export function lines(...each: readonly string[]): string {
  return [...each, ''].join('\n');
}

interface Helped {
  readonly called: string;
  readonly imports?: string;
  readonly more?: Readonly<Record<string, string>>;
  readonly put: string;
  readonly store?: string;
}

/** Compiles each shell helper case against the D1 fixture's application. */
export function shellHelperFixture(): {
  readonly helpedBy: (
    called: string,
    put: string,
    store?: string,
    more?: Readonly<Record<string, string>>,
  ) => Promise<unknown>;
  readonly helpedWith: (options: Helped) => Promise<unknown>;
  readonly teamHubOf: (files: Readonly<Record<string, string>>) => Promise<unknown>;
} {
  const { apps, compile } = compilerApplications();

  /** The team hub's registration, of `app` compiled. */
  function registrationOf(app: Application): unknown {
    apps.push(app);
    const compiled = compile(app);
    if (compiled.refusals.length > 0) {
      return { refusals: compiled.refusals.map((refusal) => refusal.message) };
    }
    const manifest = JSON.parse(output(compiled, app, 'manifest.json')) as Manifested;
    const route = manifest.routes.find((each) => each.route === TEAM_ROUTE);
    return { shell: route?.shell, unshelled: route?.unshelled };
  }

  /** The team hub's registration, of the application with `files` over its own. */
  async function teamHubOf(files: Readonly<Record<string, string>>): Promise<unknown> {
    return registrationOf(await application(files));
  }

  /**
   * The team hub's registration, its root calling `called` after its guard — of what the helper
   * module `put` exports and of the store's `viewer`, and of what `imports` imports besides — and
   * its contents reading `viewer.last`.
   */
  async function helpedWith({
    called,
    imports = '',
    more = {},
    put,
    store = STORE,
  }: Helped): Promise<unknown> {
    const root = edited(await source(TEAM_HUB), [
      [GUARD, `${GUARD}\n  ${called}`],
      [
        IMPORTED,
        `${IMPORTED}\nimport { viewer } from '@/viewer-store';\nimport * as store from '@/viewer-store';\nimport * as helpers from '@/viewer-put';${imports}`,
      ],
    ]);
    const contents = edited(await source(HUB_CONTENTS), [
      [
        '<BoardContents projectId={projectId} />',
        '<BoardContents projectId={projectId} />\n      <p>{viewer.last}</p>',
      ],
      [
        "import { Suspense } from 'react';",
        "import { Suspense } from 'react';\nimport { viewer } from '@/viewer-store';",
      ],
    ]);
    return teamHubOf({
      [HUB_CONTENTS]: contents,
      [TEAM_HUB]: root,
      'viewer-put.ts': put,
      'viewer-store.ts': store,
      ...more,
    });
  }

  /** The team hub's registration, its root calling `called` (`helpedWith`). */
  async function helpedBy(
    called: string,
    put: string,
    store = STORE,
    more: Readonly<Record<string, string>> = {},
  ): Promise<unknown> {
    return helpedWith({ called, more, put, store });
  }

  return { helpedBy, helpedWith, teamHubOf };
}
