import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { onTestFinished } from 'vitest';

import type { Engine, EngineOptions } from '../../src/authority/index.ts';
import type { SiteFetch } from '../../src/authority/shared-generate.ts';
import {
  type ComponentProgram,
  componentRef,
  moduleRef,
  PROTOCOL_VERSION,
  type RenderScope,
} from '../../src/program.ts';
import {
  CAPTURE_TYPE,
  GATE_ACCEPT_HEADER,
  GATE_SHELL,
  type GateAnswer,
  GENERATION_HEADER,
  type MiddlewareProgram,
  type RouteRegistration,
  type SharedView,
  type ShellAnswer,
  type ShellResumeAnswer,
} from '../../src/routing.ts';
import { currentUser, forbidden, requireUser } from '../../src/server/index.ts';
import { nextPageParam } from './next-page.ts';

/**
 * Shells of an application of its own, after the specification's hubs: a public hub of a published
 * project and a team hub of its members — and a guests' hub, of any signed-in visitor and of one of
 * no session while the project takes guests — each a guard and then one element, the hub's contents —
 * a board every visitor sees, and a workspace of each visitor's own inside a `<Suspense>`. Rendered
 * through the engine's own gate, with a site that captures a generation as the page's root entry
 * does: by asking the engine for the route's root with the generation's token, and answering a
 * capture of what it rendered. No Next.js, no edge: what the authority decides, and what it counts.
 * Its tables are a back end's (`ShellBackEnd`): tables the authority keeps, or the test
 * application's in D1, which the authority follows — the same hubs and operations over either.
 */

/** The application's build, which its pages render for. */
export const BUILD = 'b_shells';
const DEPLOYMENT = 'dpl_shells';
const HUB = '/hubs/[projectId]';
const TEAM_HUB = '/teams/[projectId]/hub';
const GUEST_HUB = '/guests/[projectId]/hub';
const LAUNCH_HUB = '/launches/[projectId]/hub';
/** The member a project that takes guests has: a user no session is of. */
const GUEST = 'guest';
const LOBBY = '/lobbies/[name]';
/** How long `quiet` lets the engine's timers run: past a view's settling, and what follows it. */
const QUIET_MS = 60;

/**
 * Published projects whose hubs leave other than one part to each visitor: one while its note says
 * its workspace is open (`OPEN_NOTE`), which it does not at first (`bare`); more than a shell leaves
 * (`crowded`); and one of a signed-in visitor's alone, which refuses one of no session (`signed`) —
 * one whose part is a signed-in visitor's alone while it has members (`gated`), and a project that
 * is not published (`unpublished`): each by the id a back end's seed holds it under.
 */
interface ShellProjects {
  readonly bare: string;
  readonly crowded: string;
  readonly gated: string;
  readonly signed: string;
  readonly unpublished: string;
}
/** The note that opens the bare hub's workspace: a part to each visitor while its note says so. */
export const OPEN_NOTE = 'workspace';
/** How many parts of each visitor's own the crowded hub leaves to come. */
const CROWDED_PARTS = 100;
/**
 * A lobby's name: of no record, which no guard looks up, and long enough that the token a visitor's
 * resume carries, which names it beside each part, is longer than the authority reads back.
 */
export const LOBBY_NAME = 'l'.repeat(1000);
/** How many parts of each visitor's own a lobby leaves to come: as many as a shell may. */
const LOBBY_PARTS = 64;

/** A project, as the hubs read one: what its board shows, who may see it, and a note it shows not. */
interface ShellProject {
  readonly title: string;
  readonly published: boolean;
  readonly internalNote: string;
}

/**
 * What the hubs read of their tables, and what the operations of `actions/admin` write of them,
 * whichever back end holds them: of a seed of the project `p1`, published, of the members Alice and
 * Bob and of one to-do at least; of the projects of `ShellProjects`, the gated one of the one member
 * Alice; of another project, `p2`; and of a note of Alice's and of Bob's, `ALICE_NOTE` and
 * `BOB_NOTE`.
 */
interface ShellStore {
  /** The project `id`; none where there is none. */
  readonly project: (id: string) => Promise<ShellProject | null>;
  /** The members of the project `projectId`: the user `userId` alone among them, where one is said. */
  readonly members: (projectId: string, userId?: string) => Promise<readonly unknown[]>;
  /** The note of the user `userId`; none where the user has none. */
  readonly note: (userId: string) => Promise<string | undefined>;
  /** The to-dos of the project `projectId`. */
  readonly todos: (
    projectId: string,
  ) => Promise<readonly { readonly id: string; readonly title: string }[]>;
  /** Publishes the project `id`, or takes it back. */
  readonly publish: (id: string, published: boolean) => Promise<void>;
  /** Writes the internal note of the project `id`. */
  readonly annotate: (id: string, internalNote: string) => Promise<void>;
  /** Titles the project `id`. */
  readonly entitle: (id: string, title: string) => Promise<void>;
  /** Adds a to-do of `title` to the project `projectId`. */
  readonly add: (projectId: string, title: string) => Promise<void>;
  /** Ends the membership `memberId`. */
  readonly leave: (memberId: string) => Promise<void>;
  /** Makes the user `userId` a member of the project `projectId`. */
  readonly join: (projectId: string, userId: string) => Promise<void>;
}

/** What a back end opens an engine of: all but the database, which is its own. */
type Registry = Omit<EngineOptions, 'database'>;

/** Where the hubs' tables are kept, and how an engine of the application is opened over them. */
export interface ShellBackEnd {
  /** What the titles of a suite's cases name the back end by. */
  readonly name: string;
  readonly store: ShellStore;
  readonly projects: ShellProjects;
  /** The memberships an operation ends: Bob's of `p1`, and Alice's of the gated project, its last. */
  readonly members: { readonly bob: string; readonly last: string };
  /** An engine of `registry` over the back end's database, closed as the test ends. */
  readonly open: (registry: Registry) => Engine | Promise<Engine>;
}

type Props = Readonly<Record<string, unknown>>;

const SUSPENSE = moduleRef('react', 'Suspense');
const CONTENTS = componentRef('components/hub-contents');

/**
 * How many of the hubs' contents', each visitor's workspace's and the public hub's guard's next runs
 * fault: the application's.
 */
export const FAULTS = { contents: 0, gate: 0, part: 0 };

/** What the hubs' contents show besides, where anything: what a module keeps, no commit announces. */
export const ASIDES = { text: '' };

/**
 * The style of a rule the hubs' contents show besides, where any: what a module keeps, as `ASIDES`;
 * the order of its members is the order the browser applies them in.
 */
export const STYLED: { style: Readonly<Record<string, number>> | undefined } = { style: undefined };

/**
 * How long the public hub's guard, the hubs' contents and each visitor's workspace take, in
 * milliseconds.
 */
export const DELAYS = { contents: 0, gate: 0, part: 0 };

/** How many tests the fixture's engines ended with: what tells a run of an ended test's apart. */
const ENDED = { tests: 0 };

/**
 * Waits `ms`, where it is more than none: code of the application's that takes its time. A run an
 * allowance cut short goes on, as code does: one that wakes past its test's end stops there, before
 * it reads what the next test sets (`FAULTS`, `DELAYS`).
 */
async function delayed(ms: number): Promise<void> {
  if (ms > 0) {
    const started = ENDED.tests;
    await new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
    if (ENDED.tests !== started) {
      throw new Error('A run of a test that ended.');
    }
  }
}

/**
 * Whether the launch hubs let a visitor of no session in: what the clock, or a flag a module keeps,
 * would say — which no commit announces.
 */
export const LAUNCH = { open: false };

const SHAREABLE: ReadonlySet<string> = new Set(['components/board']);

function shellRoute(name: string, root: string): RouteRegistration {
  return {
    blocking: true,
    middleware: [],
    page: `${name.slice(1)}/page.tsx`,
    params: ['projectId'],
    props: { projectId: 'projectId' },
    root,
    route: name,
    shared: false,
    shell: { child: 'components/hub-contents', props: { projectId: 'projectId' } },
  };
}

const HUB_ROUTE = shellRoute(HUB, 'components/hub');
const TEAM_ROUTE = shellRoute(TEAM_HUB, 'components/team-hub');
const GUEST_ROUTE = shellRoute(GUEST_HUB, 'components/guest-hub');
const LAUNCH_ROUTE = shellRoute(LAUNCH_HUB, 'components/launch-hub');
const LOBBY_ROUTE: RouteRegistration = {
  blocking: true,
  middleware: [],
  page: 'lobbies/[name]/page.tsx',
  params: ['name'],
  props: { name: 'name' },
  root: 'components/lobby',
  route: LOBBY,
  shared: false,
  shell: { child: 'components/lobby-contents', props: { name: 'name' } },
};
const ROUTES: readonly RouteRegistration[] = [
  HUB_ROUTE,
  TEAM_ROUTE,
  GUEST_ROUTE,
  LAUNCH_ROUTE,
  LOBBY_ROUTE,
];

/** The id of the route middleware whose guard reads the project its route is of. */
const READING_GUARD = 'reads-project';

/** The routes, the public hub under the middleware of `READING_GUARD`. */
const GUARDED_ROUTES: readonly RouteRegistration[] = ROUTES.map((route) =>
  route === HUB_ROUTE ? { ...route, guarded: true, middleware: [READING_GUARD] } : route,
);

/** `count` parts of each visitor's own, each the component `part` in a `<Suspense>` of its own. */
function partsOf($: RenderScope, part: string, props: Props, count: number): unknown[] {
  return Array.from({ length: count }, () => {
    const own = $.h(componentRef(part), props);
    const pending = $.h('p', null, 'pending');
    return $.h(SUSPENSE, { fallback: pending }, own);
  });
}

/** A lobby: every visitor's, its name of no record. */
function lobby(props: Props, $: RenderScope): unknown {
  return $.h(componentRef('components/lobby-contents'), { name: String(props['name']) });
}

/** A lobby's contents: its name, and a part of each visitor's own in each of its places. */
function lobbyContents(props: Props, $: RenderScope): unknown {
  const name = String(props['name']);
  const places = partsOf($, 'components/workspace', { projectId: name }, LOBBY_PARTS);
  return $.h('main', null, $.h('h1', null, name), ...places);
}

/** A launch hub: a signed-in visitor's, and one of no session's once the launch is open. */
async function launchHub(props: Props, $: RenderScope): Promise<unknown> {
  const projectId = String(props['projectId']);
  if ((await currentUser()) === null && !LAUNCH.open) {
    forbidden();
  }
  return $.h(CONTENTS, { projectId });
}

/**
 * The application over the tables of `backEnd`: its components, the operations of `actions/admin`,
 * and the route middleware whose guard reads the project its route is of, and lets every visitor on.
 */
function applicationOf({ projects, store }: Pick<ShellBackEnd, 'projects' | 'store'>) {
  /** The public hub: a published project's alone. */
  async function hub(props: Props, $: RenderScope): Promise<unknown> {
    await delayed(DELAYS.gate);
    if (FAULTS.gate > 0) {
      FAULTS.gate -= 1;
      throw new Error('The hub’s guard faulted.');
    }
    const projectId = String(props['projectId']);
    const project = await store.project(projectId);
    if (project?.published !== true) {
      forbidden();
    }
    return $.h(CONTENTS, { projectId });
  }

  /** The team hub: a member's of the project alone. */
  async function teamHub(props: Props, $: RenderScope): Promise<unknown> {
    const projectId = String(props['projectId']);
    const user = await requireUser();
    const members = await store.members(projectId, user.id);
    if (members.length === 0) {
      forbidden();
    }
    return $.h(CONTENTS, { projectId });
  }

  /** The guests' hub: a signed-in visitor's, and one of no session's while the project takes guests. */
  async function guestHub(props: Props, $: RenderScope): Promise<unknown> {
    const projectId = String(props['projectId']);
    if ((await currentUser()) === null) {
      const guests = await store.members(projectId, GUEST);
      if (guests.length === 0) {
        forbidden();
      }
    }
    return $.h(CONTENTS, { projectId });
  }

  /** What a hub's part is of the projects whose part is no `components/workspace`. */
  const holes: Readonly<Record<string, string>> = {
    [projects.gated]: 'components/gated-workspace',
    [projects.signed]: 'components/signed-workspace',
  };

  /** How many parts of each visitor's own a project's hub leaves to come: one, but where it says. */
  async function placesOf(projectId: string): Promise<number> {
    if (projectId === projects.bare) {
      return (await store.project(projectId))?.internalNote === OPEN_NOTE ? 1 : 0;
    }
    return projectId === projects.crowded ? CROWDED_PARTS : 1;
  }

  async function contents(props: Props, $: RenderScope): Promise<unknown> {
    await delayed(DELAYS.contents);
    if (FAULTS.contents > 0) {
      FAULTS.contents -= 1;
      throw new Error('The contents faulted.');
    }
    const projectId = String(props['projectId']);
    const shared = $.h(componentRef('components/board'), { projectId });
    const aside = ASIDES.text === '' ? [] : [$.h('aside', null, ASIDES.text)];
    const rule = STYLED.style === undefined ? [] : [$.h('hr', { style: STYLED.style })];
    const part = holes[projectId] ?? 'components/workspace';
    const places = partsOf($, part, { projectId }, await placesOf(projectId));
    return $.h('main', null, shared, ...aside, ...rule, ...places);
  }

  /** Every visitor's: the project's title and its to-dos. */
  async function board(props: Props, $: RenderScope): Promise<unknown> {
    const projectId = String(props['projectId']);
    const project = await store.project(projectId);
    if (project === null) {
      forbidden();
    }
    const todos = await store.todos(projectId);
    return $.h(
      'section',
      null,
      $.h('h1', null, project.title),
      $.h('ul', null, ...todos.map((todo) => $.h('li', { key: todo.id }, todo.title))),
    );
  }

  /** Each visitor's own: who reads it, and their note. */
  async function workspace(_props: Props, $: RenderScope): Promise<unknown> {
    await delayed(DELAYS.part);
    if (FAULTS.part > 0) {
      FAULTS.part -= 1;
      throw new Error('The workspace faulted.');
    }
    const user = await currentUser();
    if (user === null) {
      return $.h('p', null, 'signed out');
    }
    const note = await store.note(user.id);
    return $.h('p', null, `${user.id}: ${note ?? ''}`);
  }

  /** A visitor's own while the project has members, of a signed-in visitor's alone: the rest's, any. */
  async function gatedWorkspace(props: Props, $: RenderScope): Promise<unknown> {
    const projectId = String(props['projectId']);
    const members = await store.members(projectId);
    if (members.length === 0) {
      return $.h('p', null, 'open');
    }
    const user = await requireUser();
    return $.h('p', null, user.id);
  }

  /** Each signed-in visitor's own: who reads it, and their note; one of no session is refused. */
  async function signedWorkspace(_props: Props, $: RenderScope): Promise<unknown> {
    const user = await requireUser();
    const note = await store.note(user.id);
    return $.h('p', null, `${user.id}: ${note ?? ''}`);
  }

  const evaluates: Readonly<Record<string, ComponentProgram['evaluate']>> = {
    'components/board': board,
    'components/hub': hub,
    'components/hub-contents': contents,
    'components/lobby': lobby,
    'components/lobby-contents': lobbyContents,
    'components/gated-workspace': gatedWorkspace,
    'components/guest-hub': guestHub,
    'components/launch-hub': launchHub,
    'components/signed-workspace': signedWorkspace,
    'components/team-hub': teamHub,
    'components/workspace': workspace,
  };

  const programs: readonly ComponentProgram[] = Object.entries(evaluates).map(
    ([component, evaluate]) => {
      return {
        buildId: BUILD,
        component,
        evaluate,
        protocolVersion: PROTOCOL_VERSION,
        updaters: {},
        writable: [],
        ...(SHAREABLE.has(component) && { shareable: true }),
      };
    },
  );

  const guard: MiddlewareProgram = {
    buildId: BUILD,
    guard: async ({ params }) => {
      await store.project(String(params['projectId']));
    },
    id: READING_GUARD,
    protocolVersion: PROTOCOL_VERSION,
  };

  const admin = {
    setPublished: async (id: unknown, published: unknown) =>
      store.publish(String(id), published === true),
    setNote: async (id: unknown, internalNote: unknown) =>
      store.annotate(String(id), String(internalNote)),
    setTitle: async (id: unknown, title: unknown) => store.entitle(String(id), String(title)),
    addTodo: async (projectId: unknown, title: unknown) =>
      store.add(String(projectId), String(title)),
    leave: async (memberId: unknown) => store.leave(String(memberId)),
    takeGuests: async (projectId: unknown) => store.join(String(projectId), GUEST),
  };

  return { admin, guard, programs };
}

/** The route a path is of: a lobby's, a team hub's, a guests' or a launch hub's, the public hub's. */
function routeOf(path: string): RouteRegistration {
  if (path.startsWith('/lobbies/')) {
    return LOBBY_ROUTE;
  }
  if (path.startsWith('/guests/')) {
    return GUEST_ROUTE;
  }
  if (path.startsWith('/launches/')) {
    return LAUNCH_ROUTE;
  }
  return path.startsWith('/teams/') ? TEAM_ROUTE : HUB_ROUTE;
}

/** The props of the root of the route a path is of: its one param, as the root names it. */
function propsOf(path: string): Readonly<Record<string, string>> {
  const param = nextPageParam(path.split('/', 3)[2] ?? '');
  return path.startsWith('/lobbies/') ? { name: param } : { projectId: param };
}

/**
 * The page's capture, as the Function answers one (`CAPTURE_TYPE`): the root's render of the
 * generation the token names, its document the tree as text and its state the generation's — the
 * view it renders told to `rendered`, where given, as a page of it holds its token.
 */
export function captureOf(engine: Engine, rendered?: (view: SharedView) => void): SiteFetch {
  return async (path, headers) => {
    const shown = routeOf(path);
    const answer = await engine.renderShared(null, {
      build: BUILD,
      generation: headers[GENERATION_HEADER],
      props: propsOf(path),
      route: shown.route,
    });
    if (answer.kind !== 'shared') {
      return new Response('rendered dynamically', { status: 422 });
    }
    rendered?.(answer.view);
    const capture = {
      cacheControl: { expire: null, revalidate: false },
      headers: { 'content-type': 'text/html; charset=utf-8', 'x-nextjs-deployment-id': DEPLOYMENT },
      html: `<html>${JSON.stringify(answer.result.tree)}</html>`,
      postponed: `state:${String(answer.view.generation)}`,
      rsc: null,
      segments: [],
      status: 200,
      v: 1,
    };
    return Response.json(capture, {
      headers: { 'cache-control': 'private, no-store', 'content-type': CAPTURE_TYPE },
    });
  };
}

export interface ShellsOpened {
  readonly engine: Engine;
  /** Closes the engine, once: when the test finishes, unless the test closed it before. */
  readonly close: () => Promise<void>;
  readonly sessions: Readonly<Record<'alice' | 'bob' | 'carol', string>>;
  /** Each page the site was asked for. */
  readonly asked: string[];
  readonly operate: (name: string, ...args: readonly unknown[]) => Promise<void>;
  readonly ask: (
    url: string,
    options?: {
      readonly session?: string | null;
      readonly headers?: Readonly<Record<string, string>>;
      readonly method?: 'GET' | 'HEAD';
      /** Whether the request is a browser's navigation, which the edge serves a shell for. */
      readonly navigation?: boolean;
      /** The deployment whose edge asks: the fixture's own unless said. */
      readonly deployment?: string;
      /** Whether the visitor still waits for the answer: always, unless said. */
      readonly alive?: () => boolean;
    },
  ) => Promise<GateAnswer>;
  readonly resume: (
    shell: ShellAnswer,
    url: string,
    session: string | null,
    alive?: () => boolean,
  ) => Promise<ShellResumeAnswer>;
}

/**
 * The application's engine over the tables of `backEnd`, its site, and a session of each of its
 * users; its clock, where given.
 */
export async function openShells(
  backEnd: ShellBackEnd,
  options: {
    readonly site?: (engine: Engine) => SiteFetch;
    readonly clock?: () => number;
    /** What measures how long a request waited, apart from the clock: the clock unless given. */
    readonly monotonic?: () => number;
    readonly shareViews?: boolean;
    readonly timeoutMs?: number;
    /** How long work behind a navigation waits for its page's render: none unless said. */
    readonly pageWaitMs?: number;
    /** The database file (`databaseFile`); in memory unless given. */
    readonly filename?: string;
    /** Whether the public hub is under a middleware whose guard reads the database. */
    readonly guarded?: boolean;
    /** The application's hook for what the authority meets: none unless given. */
    readonly onError?: EngineOptions['onError'];
    /** How often the authority reads the log of tables it follows: the back end's own unless given. */
    readonly externalPollMs?: number;
  } = {},
): Promise<ShellsOpened> {
  const { admin, guard, programs } = applicationOf(backEnd);
  const engine = await backEnd.open({
    buildId: BUILD,
    operations: { 'actions/admin': admin },
    programs,
    routes: options.guarded === true ? GUARDED_ROUTES : ROUTES,
    ...(options.guarded === true && { middleware: { [guard.id]: guard } }),
    ...(options.clock !== undefined && { clock: options.clock }),
    ...(options.monotonic !== undefined && { monotonic: options.monotonic }),
    ...(options.shareViews !== undefined && { shareViews: options.shareViews }),
    ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
    ...(options.filename !== undefined && { filename: options.filename }),
    ...(options.onError !== undefined && { onError: options.onError }),
    ...(options.externalPollMs !== undefined && { externalPollMs: options.externalPollMs }),
    pageWaitMs: options.pageWaitMs ?? 0,
  });
  let closed: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closed ??= engine.close();
    return closed;
  };
  onTestFinished(async () => {
    ENDED.tests += 1;
    await close();
  });
  const asked: string[] = [];
  const render = options.site?.(engine) ?? captureOf(engine);
  engine.site(async (path, headers, signal) => {
    asked.push(path);
    return render(path, headers, signal);
  });
  const sessions = {
    alice: (await engine.login('alice')).sessionId,
    bob: (await engine.login('bob')).sessionId,
    carol: (await engine.login('carol')).sessionId,
  };
  let operations = 0;
  return {
    ask: async (url, asking = {}) => {
      const { headers = {}, method = 'GET', navigation = true, session = null } = asking;
      // A browser's navigation, as the edge tells the gate it takes a shell (`GATE_ACCEPT_HEADER`).
      const told = navigation && method === 'GET' ? { [GATE_ACCEPT_HEADER]: GATE_SHELL } : {};
      const route = routeOf(url).route;
      const request = {
        deployment: asking.deployment ?? DEPLOYMENT,
        headers: { ...told, ...headers },
        method,
        route,
        url,
      };
      return engine.gate(request, session, asking.alive);
    },
    asked,
    close,
    engine,
    operate: async (name, ...args) => {
      operations += 1;
      await engine.operate(sessions.alice, {
        args: args.map((json) => ({ json: json as never })),
        build: BUILD,
        module: 'actions/admin',
        name,
        operationId: `op-${String(operations)}`,
      });
    },
    resume: async (shell, url, session, alive) => {
      const request = {
        build: BUILD,
        deployment: DEPLOYMENT,
        props: propsOf(url),
        route: routeOf(url).route,
        token: shell.resume,
      };
      return engine.shellResume(session, request, alive);
    },
    sessions,
  };
}

/**
 * What `asks` answers, asked as the operation `committed` answers: behind the commit of what it
 * wrote, and before the evaluation the commit has made behind it. The operation runs apart from the
 * authority's queue, and what it wrote is a commit once the authority has read the log it is in,
 * which the operation's answer waits for, a second at most: what is asked as the operation runs is
 * decided ahead of that commit, of what the log told last, and what is asked as it answers is
 * behind it.
 */
export async function behindCommit<T>(
  committed: Promise<void>,
  asks: () => Promise<T>,
): Promise<T> {
  await committed;
  return asks();
}

/** A file in a directory of the test's own under the system's, removed when the test finishes. */
export async function databaseFile(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'reactive-state-shells-'));
  onTestFinished(async () => {
    await rm(dir, { force: true, recursive: true });
  });
  return join(dir, 'authority.sqlite');
}

/** The last access epoch the database in `filename` gave (`nextEpoch`), of an authority closed. */
export function epochIn(filename: string): number {
  using sqlite = new DatabaseSync(filename, { readOnly: true });
  const row = sqlite.prepare("SELECT value FROM meta WHERE key = 'epoch'").get();
  return Number(row?.['value'] ?? 0);
}

/** Lets the engine's timers run: what a commit schedules, a generation made, a shell captured. */
export async function quiet(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, QUIET_MS);
  });
}

/** The shell `answer` holds; a failure of the test where it holds none. */
export function shellOf(answer: GateAnswer): ShellAnswer {
  if (answer.kind !== 'shell') {
    throw new Error(`The gate answered ${answer.kind}, not a shell.`);
  }
  return answer.shell;
}
