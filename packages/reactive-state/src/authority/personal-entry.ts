import type { Json, View as PageView, Rendered } from '../program.ts';
import { digest } from './canonical.ts';
import { Dependencies, type KeptDependencies } from './dependencies.ts';
import { fitsJson } from './json-size.ts';
import { integer, type Row, text } from './rows.ts';
import type { Root, View } from './views.ts';

/**
 * What a personal view is: a user's view of a root, of the application's own sessions, which the
 * authority keeps — for its build, its user, the component and its props — until a commit changes
 * what it read: what of a session's render may be kept, the row the authority's SQLite keeps it as
 * (`personal-store.ts`), and the view it answers at a revision.
 *
 * What it keeps of a render is the view's alone, and the same for every session of the user: the
 * root's status, the tree, the view it shows, what a subscription names of it, its digest and what
 * it read. A tree binds a field only where it shows one (`Assembly.fields`), and holds a binding
 * signed for a session only of a field's state (`assemble.ts`), so a view of no field is the user's
 * whole. Its frame is made for each session it answers (`frameOf`).
 *
 * What a view holds in memory is counted in bytes (`heldOf`, `bodyBytes`): what it read and its
 * props, which a commit is held to and the key is made of, as long as it is kept; its body while
 * memory holds it, which its row keeps besides. Each count is above what Node 26 was measured to
 * take: what a view read and its props, 3 to 4.8 bytes for each character of their JSON, counted
 * 8, so that text of two bytes a character is covered too; a body's JSON, a string, at most 2
 * bytes a character; an entry's own object, its key and digest, and its places in the registry's
 * map and its user's set, about 1 KiB, counted 2.
 */

/**
 * How many views the authority keeps, how much memory holds of them, and for how long
 * (`personal-views.ts`).
 */
export const PERSONAL = {
  /** Of one user. */
  perUser: 64,
  /** In all. */
  all: 10_000,
  /**
   * What memory holds of them, in bytes as counted (`personal-entry.ts`): 32 MiB, a quarter of a
   * Durable Object's isolate, which the rest of the authority shares.
   */
  heldBytes: 33_554_432,
  /** How long a view no render used is kept: seven days. */
  unusedMs: 604_800_000,
  /** How often the views used last before that are let go of, at most: an hour. */
  sweepMs: 3_600_000,
  /** How many views of the last build a new one takes as it starts, the ones used last. */
  warm: 500,
} as const;

/**
 * How recently a user was seen for the pump to evaluate the user's views behind a commit: a day. A user is seen as a session of the user's is resolved, in
 * this life of the authority, or as the newest use of a view of the user's (`Entry.observed`),
 * which the rows keep across a start. Outside it a view a commit made dirty stays dirty, and the
 * render that next asks for it evaluates it, as before any pump; the views are kept seven days all
 * the same (`PERSONAL.unusedMs`). It is also how long after the oldest of what it shows a ready view
 * is answered of what is kept, at most (`personal-answer.ts`).
 */
export const RECENT_MS = 86_400_000;

/** The most a view's body takes, as JSON: a view of more is not kept. */
const MAX_BODY_BYTES = 262_144;

/**
 * The most one view may hold in memory, counted (`heldOf` and `bodyBytes`): a view of more is not
 * kept. 1 MiB: a body of `MAX_BODY_BYTES`, which holds at most 512 KiB as a string, and as much
 * again of what it read and its props — some 65,000 characters of their JSON, the conditions of
 * some 3,000 reads of a row by a short key — and the registry's budget
 * (`PERSONAL.heldBytes`) holds 32 such views.
 */
const MAX_ENTRY_BYTES = 1_048_576;

/** How the bytes a view holds are counted, above what was measured (the module's comment). */
const HELD = { entry: 2048, perCharacter: 8, perUnit: 2 } as const;

/** What a view holds in memory beside its body, of the characters of its reads' and props' JSON. */
export function heldOf(characters: number): number {
  return HELD.entry + HELD.perCharacter * characters;
}

/**
 * What a view's body holds in memory while memory holds it: of its JSON's length in UTF-16 units,
 * as JavaScript measures it, and never of a length SQLite measures in code points, which a
 * character beyond the first plane counts as one.
 */
export function bodyBytes(body: string): number {
  return HELD.perUnit * body.length;
}

/** Whether a commit changed what a view read since it was evaluated (`dirty`), or none did. */
type PersonalStatus = 'dirty' | 'ready';

/** What a view shows: the root, or that the user may not see it. */
type Shows = 'forbidden' | 'rendered';

/**
 * An evaluation of a view as it began: the ticket of the logs' tail then (`ExternalTail.ticket`),
 * and the time by the authority's clock — what a view that read a table through a store is as
 * current as, where the evaluation took nothing kept from before it.
 */
export interface Begun {
  readonly ticket: number;
  readonly at: number;
}

/** What a view shows besides its status: its tree, the view of its sites, what a subscription names. */
export interface Body {
  readonly tree: Rendered;
  readonly shown: PageView;
  readonly named: PageView;
}

/** A view the authority keeps for a user. */
export interface Entry {
  readonly key: string;
  readonly user: string;
  readonly root: Root;
  status: PersonalStatus;
  readonly shows: Shows;
  readonly digest: string;
  readonly dependencies: Dependencies;
  /**
   * When the oldest of what it shows was evaluated, by the authority's clock: the render, or the
   * rendering the memo handed it, made before it: what bounds its answers, `RECENT_MS` after it,
   * and has an answer `CHECK.fromMs` after it check it (`personal-answer.ts`).
   */
  readonly rendered: number;
  /** When it was used last: evaluated for a request, or answered. */
  observed: number;
  /** When its row says it was used last: what was written of `observed`, at most hourly. */
  observedKept: number;
  /** Its body as JSON, while memory holds it: its row's otherwise (`persisted`). */
  text: string | undefined;
  /** What it holds in memory beside its body, in bytes as counted (`heldOf`). */
  readonly held: number;
  /** Whether its row was written: what was evaluated last is written after its answer. */
  persisted: boolean;
  /**
   * Whether it read a table through a store, whose changes its log tells of: answered only after
   * a read of the logs, or its own evaluation, that began after what holds its user and of late
   * (`personal-fresh.ts`).
   */
  readonly external: boolean;
  /**
   * Its evaluation as it began, where all it shows was evaluated then — nothing taken of the memo,
   * or of a shared child's kept rendering, from before — in this life of the authority: none of a
   * view read of its row as the authority started, whose tickets began anew.
   */
  readonly fresh: Begun | undefined;
  /**
   * Whether its key's row says it is dirty, of a write that landed: a commit's mark once the
   * commit's transaction did, an expiry's once its statement did. A dirty view of no such write —
   * of a commit let go of whole, of an expiry that failed — is marked again by the next commit
   * that changes what it read.
   */
  marked: boolean;
  /**
   * The fence the render it was kept of presented (`KeptFence`): a kept render is answered of it
   * only where it presents the same. `''` of a render that presented none.
   */
  readonly fence: string;
}

/** A view's row, but for its body (`personal_views`). */
export interface PersonalRow {
  readonly key: string;
  readonly build: string;
  readonly user: string;
  readonly component: string;
  readonly props: string;
  readonly status: PersonalStatus;
  readonly shows: Shows;
  readonly digest: string;
  readonly dependencies: string;
  readonly external: boolean;
  readonly rendered: number;
  readonly observed: number;
  readonly fence: string;
}

/** The key a user's view of `root` is kept by, of the build. */
export function personalKey(build: string, user: string, root: Root): string {
  return digest(['personal', build, user, root.component, root.props]);
}

/** What a view kept is written and held as: its body's JSON, its reads' JSON, what it holds. */
export interface Kept {
  readonly text: string;
  readonly dependencies: string;
  readonly held: number;
}

/**
 * What `view`, of `root`, is kept as, where it may be kept: it shows the root, or that the user may
 * not see it; what it read is known; it read nothing no commit announces the change of
 * (`View.untracked` of any read at all); it deferred nothing; it binds no field; its body takes
 * `MAX_BODY_BYTES` at most; and the whole of it holds `MAX_ENTRY_BYTES` in memory at most. None
 * otherwise. A table read through a store is no bar: what its log tells of is a commit as any, and
 * the view is answered after a read of the log (`Entry.external`).
 */
export function keptOf(view: View, root: Root): Kept | undefined {
  const { assembly, dependencies, status } = view;
  if (
    dependencies === undefined ||
    view.untracked !== undefined ||
    view.deferred !== undefined ||
    (status !== 'rendered' && status !== 'forbidden') ||
    Object.keys(assembly.fields).length > 0
  ) {
    return undefined;
  }
  const body: Body = { named: view.named, shown: view.shown, tree: assembly.tree };
  if (!fitsJson(body as unknown as Json, MAX_BODY_BYTES)) {
    return undefined;
  }
  const written = JSON.stringify(body);
  const read = JSON.stringify(dependencies.toJSON());
  const held = heldOf(read.length + JSON.stringify(root.props).length);
  return held + bodyBytes(written) <= MAX_ENTRY_BYTES
    ? { dependencies: read, held, text: written }
    : undefined;
}

/**
 * What `entry` answers at `revision`, the database's now: what nothing it read changed of since it
 * was evaluated shows as it did then.
 */
export function answeredView(entry: Entry, body: Body, revision: number): View {
  return {
    assembly: { deferred: [], fields: {}, parts: {}, tree: body.tree },
    dependencies: entry.dependencies,
    digest: entry.digest,
    named: body.named,
    revision,
    shown: body.shown,
    status: entry.shows,
  };
}

/** The row `entry` is kept as, of `build`, but for its body: what it read as `dependencies`. */
export function rowOf(entry: Entry, build: string, dependencies: string): PersonalRow {
  return {
    build,
    component: entry.root.component,
    dependencies,
    digest: entry.digest,
    external: entry.external,
    fence: entry.fence,
    key: entry.key,
    observed: entry.observed,
    props: JSON.stringify(entry.root.props),
    rendered: entry.rendered,
    shows: entry.shows,
    status: entry.status,
    user: entry.user,
  };
}

const STATUSES: ReadonlySet<unknown> = new Set<PersonalStatus>(['dirty', 'ready']);
const SHOWN: ReadonlySet<unknown> = new Set<Shows>(['forbidden', 'rendered']);

/**
 * The view a row keeps, its body left in the row — of a table of `external`, of what it read —
 * and of no evaluation in this life of the authority; none of a row this authority cannot read,
 * nor of one whose key is not the key of its own build, user, component and props — which is let
 * go of.
 */
export function entryOf(row: Row, external: ReadonlySet<string>): Entry | undefined {
  try {
    const status = text(row, 'status');
    const shows = text(row, 'shows');
    if (!STATUSES.has(status) || !SHOWN.has(shows)) {
      return undefined;
    }
    const read = text(row, 'dependencies');
    const props = text(row, 'props');
    const user = text(row, 'user');
    const root: Root = {
      component: text(row, 'component'),
      props: JSON.parse(props) as Root['props'],
    };
    const key = text(row, 'key');
    if (key !== personalKey(text(row, 'build'), user, root)) {
      return undefined;
    }
    const dependencies = Dependencies.of(JSON.parse(read) as KeptDependencies);
    return {
      dependencies,
      digest: text(row, 'digest'),
      external: dependencies.reads(external),
      fence: text(row, 'fence'),
      fresh: undefined,
      held: heldOf(read.length + props.length),
      key,
      marked: status === 'dirty',
      observed: integer(row, 'observed'),
      observedKept: integer(row, 'observed'),
      persisted: true,
      rendered: integer(row, 'rendered'),
      root,
      shows: shows as Shows,
      status: status as PersonalStatus,
      text: undefined,
      user,
    };
  } catch {
    return undefined;
  }
}

/**
 * The row of a view of another build, `row`, that the build `build` takes as it starts: of the
 * same user, component and props, under the key of its own build, dirty, of no evaluation of its
 * own (`rendered` 0), its use and its fence kept — none of a row whose key is not its own, nor of
 * a component the build does not run (`components`).
 */
export function warmedOf(
  row: Row,
  build: string,
  components: ReadonlySet<string>,
): PersonalRow | undefined {
  try {
    const component = text(row, 'component');
    const shows = text(row, 'shows');
    if (!components.has(component) || !SHOWN.has(shows)) return undefined;
    const props = text(row, 'props');
    const user = text(row, 'user');
    const root: Root = { component, props: JSON.parse(props) as Root['props'] };
    if (text(row, 'key') !== personalKey(text(row, 'build'), user, root)) return undefined;
    return {
      build,
      component,
      dependencies: text(row, 'dependencies'),
      digest: text(row, 'digest'),
      external: integer(row, 'external') !== 0,
      fence: text(row, 'fence'),
      key: personalKey(build, user, root),
      observed: integer(row, 'observed'),
      props,
      rendered: 0,
      shows: shows as Shows,
      status: 'dirty',
      user,
    };
  } catch {
    return undefined;
  }
}
