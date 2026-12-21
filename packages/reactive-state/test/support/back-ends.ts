import { onTestFinished } from 'vitest';

import type { AuthorityEngine } from '../../src/authority/engine.ts';
import { Engine } from '../../src/authority/index.ts';
import type { EngineOptions } from '../../src/authority/model.ts';
import type { ComponentProgram } from '../../src/program.ts';
import type { BoardStore } from './shared-children.ts';
import type { ShellBackEnd } from './shell-fixture.ts';
import { fresh } from './todo-app/database.ts';
import { connected } from './todo-app/db.ts';
import { engineOf, reopened } from './todo-app/engine.ts';
import { application as followedApplication } from './todo-app/programs.ts';
import {
  followedBoard,
  followedNote,
  followedSetting,
  followedShells,
  followedViewerNotes,
  seedShells,
  seedViewerNotes,
} from './todo-app/twins.ts';

/**
 * The back ends the suites of the fifth version's run time, and of the sixth's shells, run their
 * cases over, on Node: the test application's tables in D1, which the authority follows (the test
 * application's `twins.ts`) — a note, a setting, a board of projects and their to-dos, the hubs'
 * tables — and, of a suite that reads no table, an application of no database beside them, which
 * runs of no tables. A suite runs each case over each back end of its list (`describe.each`).
 */

/** What a back end opens an engine of: all but the database, which is its own. */
type Registry = Omit<EngineOptions, 'database'>;

/** An engine of `registry` over the back end's database, closed as the test ends. */
type Open = (registry: Registry) => AuthorityEngine | Promise<AuthorityEngine>;

/** An engine of `registry` given no database, as an application of no `@/db` is. */
function engineOfNoDatabase(registry: Registry): Engine {
  const engine = new Engine(registry);
  onTestFinished(async () => {
    await engine.close();
  });
  return engine;
}

/** What the titles of a suite's cases name a back end of the test application's tables by. */
const FOLLOWED = 'tables in D1 the authority follows';

/** Each of `rows` over each of `backEnds`: one table of cases, run against every back end. */
export function over<B, R>(
  backEnds: readonly B[],
  rows: readonly R[],
): readonly { readonly backEnd: B; readonly row: R }[] {
  return backEnds.flatMap((backEnd) => rows.map((row) => ({ backEnd, row })));
}

/** A database a suite reads nothing of, which an engine is opened over all the same. */
export interface UnreadBackEnd {
  readonly name: string;
  readonly open: Open;
}

const NO_DATABASE: UnreadBackEnd = {
  name: 'an application of no database',
  open: (registry) => engineOfNoDatabase(registry),
};

const FOLLOWED_UNREAD: UnreadBackEnd = { name: FOLLOWED, open: engineOf };

export const UNREAD_BACK_ENDS: readonly UnreadBackEnd[] = [NO_DATABASE, FOLLOWED_UNREAD];

/** A note of one text, the seed's (`seeded`) until an operation changes it, wherever it is kept. */
export interface NoteBackEnd {
  readonly name: string;
  readonly seeded: string;
  readonly read: () => Promise<string | undefined>;
  readonly change: (text: string) => Promise<void>;
  readonly open: Open;
}

const FOLLOWED_NOTE: NoteBackEnd = { ...followedNote, name: FOLLOWED, open: engineOf };

export const NOTE_BACK_ENDS: readonly NoteBackEnd[] = [FOLLOWED_NOTE];

/** A setting of one flag, lowered until an operation raises it, wherever it is kept. */
interface Setting {
  readonly read: () => Promise<boolean | undefined>;
  readonly change: () => Promise<void>;
  readonly open: Open;
}

/** Where a test's setting is kept: one made anew for each test. */
interface SettingBackEnd {
  readonly name: string;
  readonly setting: () => Setting;
}

const FOLLOWED_SETTING: SettingBackEnd = {
  name: FOLLOWED,
  setting: () => ({ ...followedSetting, open: engineOf }),
};

export const SETTING_BACK_ENDS: readonly SettingBackEnd[] = [FOLLOWED_SETTING];

/** A board of projects and their to-dos (`BoardStore`), wherever they are kept. */
export interface BoardBackEnd {
  readonly name: string;
  readonly store: BoardStore;
  readonly open: Open;
}

/**
 * The board of the test application's tables in D1: one database a test, every engine of the test
 * over it, each of an authority's database of its own.
 */
export const FOLLOWED_BOARD: BoardBackEnd = {
  name: FOLLOWED,
  open: engineOf,
  store: followedBoard,
};

export const BOARD_BACK_ENDS: readonly BoardBackEnd[] = [FOLLOWED_BOARD];

/**
 * A hub's tables: the board of the project `p1`, and each viewer's own note of it, `<user>-p1`, of
 * which the seed holds Alice's and Bob's.
 */
export interface HubBackEnd {
  readonly name: string;
  readonly store: Pick<BoardStore, 'project' | 'rename' | 'todos'> & {
    /** The note `id`; none where there is none. */
    readonly note: (id: string) => Promise<string | undefined>;
    /** Writes the note `id`, as a server operation does. */
    readonly write: (id: string, text: string) => Promise<void>;
  };
  /** The title of the project `p1`, as the seed holds it. */
  readonly title: string;
  /**
   * When a read of the tables is answered: at once, as SQLite's own answers one, or a turn of the
   * event loop later, as each call of D1's is.
   */
  readonly reads: 'a turn later' | 'at once';
  readonly open: Open;
  /** An engine of the whole test application of Drizzle in D1, and of `programs` beside its own. */
  readonly application: (programs: readonly ComponentProgram[]) => ReturnType<Open>;
}

const FOLLOWED_HUB: HubBackEnd = {
  application: async (programs) =>
    engineOf({ programs: [...followedApplication.programs, ...programs] }),
  name: FOLLOWED,
  open: async (registry) => {
    if (connected() === undefined) {
      await fresh();
      await seedViewerNotes();
    }
    return reopened(registry);
  },
  reads: 'a turn later',
  store: {
    note: followedViewerNotes.read,
    project: followedBoard.project,
    rename: followedBoard.rename,
    todos: followedBoard.todos,
    write: followedViewerNotes.write,
  },
  title: '開発',
};

export const HUB_BACK_ENDS: readonly HubBackEnd[] = [FOLLOWED_HUB];

/**
 * The hubs' tables, as the sixth version's shells read them (`shell-fixture.ts`) — projects, each
 * published or not, with a note its board reads and shows not; their members, each user's note,
 * and the to-dos a board lists — of the test application's in D1 (`followedShells`): one database
 * a test, every engine of the test over it — a restarted authority's too, each of an authority's
 * database of its own — its rows beside the seed's written once the database is made, before an
 * authority reads its log.
 */
export const FOLLOWED_SHELLS: ShellBackEnd = {
  members: followedShells.members,
  name: FOLLOWED,
  open: async (registry) => {
    if (connected() === undefined) {
      await fresh();
      await seedShells();
    }
    return reopened(registry);
  },
  projects: followedShells.projects,
  store: followedShells.store,
};

export const SHELL_BACK_ENDS: readonly ShellBackEnd[] = [FOLLOWED_SHELLS];
