import { isPlainRoute, type RouteRegistration } from '../../src/routing.ts';
import { application, source } from '../fixtures/application.ts';
import type { compilerApplications } from './compiler-applications.ts';
import { edited, lines, ORM, PUBLICATION, PUBLISHED } from './shell-helper-fixture.ts';

// What a suite of the application's Drizzle judges (`compiler-builder-chains.test.ts`), over the D1
// fixture (`application()`, of `reactiveDb` of a Drizzle schema of SQLite's tables): the operations'
// module, and what a case judges of the application.

/** The public board, which a shared view renders. */
const BOARD = '/boards/[projectId]';

/** The team hub, a shell's route. */
const HUB = '/teams/[projectId]/hub';

/** The board's contents, a shared child. */
const CONTENTS = 'components/board-contents';

/** What a case judges of the application: the board's view, the hub's shell and the board's contents. */
export interface Judged {
  readonly refusals?: readonly string[];
  readonly board?: { readonly shared: boolean; readonly private?: string | undefined };
  readonly hub?: { readonly shell: unknown; readonly unshelled?: string | undefined };
  readonly contents?: true | string | undefined;
}

/**
 * The operations' module, importing `imports` after its import of the application's Drizzle and
 * its own of `todos`, declaring `helper` after them, and making the action's call `called` after
 * its write.
 */
export async function actionsOf(
  helper: string,
  called: string,
  imports: readonly string[] = [],
): Promise<string> {
  return edited(await source(PUBLICATION), [
    [ORM, lines(ORM, "import { todos } from '@/schema';", ...imports, '', helper)],
    [PUBLISHED, `${PUBLISHED}\n  ${called}`],
  ]);
}

/**
 * What a suite's case judges of the application with its files over the fixture's own: the board's
 * view, the hub's shell and the board's contents — or what the compile refuses.
 */
export function judgedOf(
  suite: ReturnType<typeof compilerApplications>,
): (files: Readonly<Record<string, string>>) => Promise<Judged> {
  return async (files) => {
    const app = await application(files);
    suite.apps.push(app);
    const compiled = suite.compile(app);
    if (compiled.refusals.length > 0) {
      return { refusals: compiled.refusals.map((refusal) => refusal.message) };
    }
    const routes = (compiled.manifest?.routes ?? []).filter(
      (each): each is RouteRegistration => !isPlainRoute(each),
    );
    const board = routes.find((each) => each.route === BOARD);
    const hub = routes.find((each) => each.route === HUB);
    const contents = compiled.manifest?.components[CONTENTS];
    return {
      board: { private: board?.private, shared: board?.shared === true },
      contents: contents?.shareable === true ? true : contents?.unshared,
      hub: { shell: hub?.shell, unshelled: hub?.unshelled },
    };
  };
}
