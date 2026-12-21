import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assert, describe, expect, it, onTestFinished, vi } from 'vitest';

import { INTERNAL_HEADER, SESSION_COOKIE } from '../src/program.ts';

/**
 * The authority's process whole (`src/cli/authority.ts`), as the fixtures' tool starts it: of an
 * application of Drizzle in D1 as it is committed, `fixtures/next-reactive-d1`, what its compile
 * wrote, its migrations and its seed. Each start is a process of a database of memory alone, so
 * nothing is written under the fixture. What `reactive dev` does around the process is
 * `cli-run.test.ts`'s to show, and what the process reads of its arguments,
 * `cli-authority-start.test.ts`'s.
 */

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const ENTRY = path.join(PACKAGE, 'src/cli/authority.ts');
const FIXTURE = fileURLToPath(new URL('../../../fixtures/next-reactive-d1/', import.meta.url));
const TOKEN = 'token-of-the-test';
/** A start loads Node, the application and its database, as long as seconds under load. */
const TEST_TIMEOUT_MS = 60_000;
const WAIT = { interval: 50, timeout: 30_000 } as const;
/** The root of the fixture's first page, and what it shows Alice of the seed's projects. */
const PROJECTS = 'reactive/projects';
const SEEDED = 'Launch — 2 open (owner)Roadmap — 1 open (owner)';

/** How a process ended. */
interface Ending {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

/** A message of the process that holds the channel: its id, and whatever it says beside. */
type Told = Readonly<Record<string, unknown>> & { readonly id: number };

/** The process, once its authority serves. */
interface Started {
  readonly child: ChildProcess;
  /** Where its authority serves, as it told the process that holds its channel. */
  readonly url: string;
  /** What it printed so far. */
  readonly printed: () => string;
  /** Sends `message`, and answers what the process answered of its id. */
  readonly told: (message: Told) => Promise<unknown>;
  readonly ended: Promise<Ending>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

/** The process of `args` beside the fixture's directories, a database of memory its own. */
function spawned(args: readonly string[]) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    D1_FILE: ':memory:',
    REACTIVE_ENGINE_PORT: '0',
    REACTIVE_ENGINE_TOKEN: TOKEN,
  };
  const child = spawn(process.execPath, [ENTRY, '.reactive', 'src', ...args], {
    cwd: FIXTURE,
    env,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const printed = { err: '', out: '' };
  child.stdout?.on('data', (chunk: Buffer) => {
    printed.out += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    printed.err += chunk.toString('utf8');
  });
  const ended = new Promise<Ending>((resolve) => {
    child.once('exit', (code, signal) => {
      resolve({ code, signal });
    });
  });
  onTestFinished(async () => {
    child.kill('SIGKILL');
    await ended;
  });
  return { child, ended, printed };
}

/** Refused once the process ended, as one that did not start, with what it wrote of why. */
async function endedFirst(
  ended: Promise<Ending>,
  printed: { readonly err: string },
): Promise<never> {
  const { code } = await ended;
  throw new Error(`The process ended as it started (${String(code)}): ${printed.err}`);
}

/** The process of `args`, once it said where its authority serves. */
async function started(args: readonly string[] = ['--memory']): Promise<Started> {
  const { child, ended, printed } = spawned(args);
  const messages: unknown[] = [];
  const { promise, resolve } = Promise.withResolvers<string>();
  child.on('message', (message) => {
    messages.push(message);
    if (isRecord(message) && typeof message['started'] === 'string') resolve(message['started']);
  });
  return {
    child,
    ended,
    printed: () => printed.out,
    told: async (message) => {
      child.send(message);
      return vi.waitFor(() => {
        const answer = messages.find((each) => isRecord(each) && each['heard'] === message.id);

        expect(answer).toBeDefined();

        return answer;
      }, WAIT);
    },
    url: await Promise.race([promise, endedFirst(ended, printed)]),
  };
}

/** Stops `run` by the signal the tool sends, and answers how it ended. */
async function stopped(run: Started): Promise<Ending> {
  run.child.kill('SIGTERM');
  return run.ended;
}

/** The authority's answer to the application's server, as `cookie`'s session. */
async function asked(
  { url }: Started,
  route: string,
  request: { readonly cookie?: string; readonly body?: unknown; readonly drop?: boolean } = {},
): Promise<Response> {
  return fetch(`${url}${route}`, {
    headers: {
      'Content-Type': 'application/json',
      [INTERNAL_HEADER]: TOKEN,
      ...(request.cookie !== undefined && { cookie: request.cookie }),
      ...(request.drop === true && { 'x-test-drop': '1' }),
    },
    ...(request.body !== undefined && { body: JSON.stringify(request.body), method: 'POST' }),
  });
}

/** Signs Alice in, who the seed makes an owner of each project, and answers her session's cookie. */
async function signedIn(run: Started): Promise<string> {
  const answer = await asked(run, '/api/session', { body: { user: 'alice' } });
  const cookie = answer.headers
    .getSetCookie()
    .find((each) => each.startsWith(`${SESSION_COOKIE}=`));
  return cookie?.split(';', 1)[0] ?? '';
}

/** The build the authority runs. */
async function buildOf(run: Started): Promise<string> {
  const { buildId } = (await (await asked(run, '/health')).json()) as { buildId: string };
  return buildId;
}

/** The text of a rendered tree, in order. */
function textOf(tree: unknown): string {
  const texts: string[] = [];
  const pending: unknown[] = [tree];
  while (pending.length > 0) {
    const node = pending.shift();
    if (typeof node === 'string' || typeof node === 'number') texts.push(String(node));
    else if (Array.isArray(node)) pending.unshift(...(node as unknown[]));
    else if (isRecord(node)) pending.unshift(node['children']);
  }
  return texts.join('');
}

/** The tree of `component`'s root as `cookie`'s session renders it. */
async function treeOf(
  run: Started,
  cookie: string,
  component: string,
  props: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const root = { build: await buildOf(run), component, props };
  const answer = await asked(run, '/api/render', { body: { root }, cookie });
  const { tree } = (await answer.json()) as { readonly tree: unknown };
  return tree;
}

/** What the fixture's first page shows `cookie`'s session of its projects. */
async function projectsOf(run: Started, cookie: string): Promise<string> {
  return textOf(await treeOf(run, cookie, PROJECTS, {}));
}

/** What the members of the project `launch` show `cookie`'s session. */
async function membersOf(run: Started, cookie: string): Promise<string> {
  return textOf(await treeOf(run, cookie, 'reactive/member-list', { projectId: 'launch' }));
}

/**
 * Of the project `launch`'s page as `cookie`'s session renders it, each task's id and the key of
 * its assignee's select: the form that assigns it holds both.
 */
async function assigneeKeysOf(run: Started, cookie: string): Promise<Map<string, unknown>> {
  const keys = new Map<string, unknown>();
  const pending: unknown[] = [
    await treeOf(run, cookie, 'reactive/project', { projectId: 'launch' }),
  ];
  while (pending.length > 0) {
    const node = pending.shift();
    if (Array.isArray(node)) pending.unshift(...(node as unknown[]));
    else if (isRecord(node)) {
      const action = isRecord(node['props']) ? node['props']['action'] : undefined;
      if (isRecord(action) && action['name'] === 'assignTask' && Array.isArray(action['bound'])) {
        const select = (node['children'] as unknown[]).find(
          (child) => isRecord(child) && child['type'] === 'select',
        );
        keys.set(String((action['bound'] as unknown[])[1]), (select as { key: unknown }).key);
      }
      pending.unshift(node['children']);
    }
  }
  return keys;
}

/** The operation that invites `userId` to the project `launch` as a viewer. */
function invitation(userId: string) {
  return {
    args: [
      { json: 'launch' },
      {
        form: [
          ['userId', userId],
          ['role', 'viewer'],
        ],
      },
    ],
    module: 'actions/tasks',
    name: 'addMember',
  };
}

/** One server operation as `cookie`'s session: the authority's answer. */
async function operated(
  run: Started,
  cookie: string,
  operation: {
    readonly module: string;
    readonly name: string;
    readonly args: readonly unknown[];
    readonly operationId: string;
    readonly drop?: boolean;
  },
): Promise<Response> {
  const { drop, ...call } = operation;
  const body = { ...call, build: await buildOf(run) };
  return asked(run, '/api/operate', { body, cookie, ...(drop === true && { drop }) });
}

/** A directory of the test's own. */
function directory(): string {
  const made = mkdtempSync(path.join(tmpdir(), 'reactive-authority-'));
  onTestFinished(() => {
    rmSync(made, { force: true, recursive: true });
  });
  return made;
}

describe("the authority's process", () => {
  it(
    'starts twice in a row, each of a database of its own, migrated and seeded once, and stops by its signal',
    async () => {
      const first = await started();
      const alice = await signedIn(first);

      await expect(projectsOf(first, alice)).resolves.toContain(SEEDED);

      const added = await operated(first, alice, {
        args: [{ json: 'launch' }, { form: [['title', 'Of the first start alone']] }],
        module: 'actions/tasks',
        name: 'addTask',
        operationId: 'test-add-task',
      });

      expect(added.status).toBe(200);

      await expect
        .poll(async () => projectsOf(first, alice), WAIT)
        .toContain('Launch — 3 open (owner)');
      await expect(stopped(first)).resolves.toStrictEqual({ code: 0, signal: null });

      const second = await started();

      // The seed's rows, once: neither the first start's write, nor none, nor the seed's twice.
      await expect(projectsOf(second, await signedIn(second))).resolves.toContain(SEEDED);
      await expect(stopped(second)).resolves.toStrictEqual({ code: 0, signal: null });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'tells the process that holds its channel where it serves, as it prints it',
    async () => {
      const run = await started();

      expect(run.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);
      await expect.poll(run.printed, WAIT).toBe(`authority ${run.url}\n`);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'takes the site it is told of, or none, and answers each once the authority has it',
    async () => {
      const run = await started();
      const shape = { basePath: '/docs', skipTrailingSlashRedirect: true, trailingSlash: true };

      await expect(
        run.told({ id: 1, shape, site: 'http://localhost:3000' }),
      ).resolves.toStrictEqual({ heard: 1 });
      await expect(run.told({ id: 2, site: 'http://localhost:3000' })).resolves.toStrictEqual({
        heard: 2,
      });
      await expect(run.told({ id: 3, site: null })).resolves.toStrictEqual({ heard: 3 });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'refuses a site it cannot read, and serves on',
    async () => {
      const run = await started();
      const noSite = { id: 1, site: 3000 };
      const noShape = { id: 2, shape: { basePath: '/docs' }, site: 'http://localhost:3000' };
      const noPath = { basePath: 'docs', trailingSlash: false };
      const noSkip = { basePath: '', skipTrailingSlashRedirect: 1, trailingSlash: false };

      await expect(run.told(noSite)).resolves.toStrictEqual({
        heard: 1,
        refused: expect.stringContaining('names no site') as unknown,
      });
      await expect(run.told(noShape)).resolves.toStrictEqual({
        heard: 2,
        refused: expect.stringContaining('`basePath` and `trailingSlash`') as unknown,
      });

      // A shape of a base path no site serves at, or a skip that is no boolean, is read as none.
      for (const [id, shape] of [
        [3, noPath],
        [4, noSkip],
      ] as const) {
        await expect(run.told({ id, shape, site: 'http://localhost:3000' })).resolves.toStrictEqual(
          {
            heard: id,
            refused: expect.stringContaining('`basePath` and `trailingSlash`') as unknown,
          },
        );
      }

      expect((await asked(run, '/health')).status).toBe(200);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'stops once the process that held its channel is gone, which sent it no signal',
    async () => {
      const run = await started();

      run.child.disconnect();

      await expect(run.ended).resolves.toStrictEqual({ code: 0, signal: null });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "runs a module of operations beside the application's, and drops an answer in test mode",
    async () => {
      const file = path.join(directory(), 'checks.mjs');
      writeFileSync(file, 'export function double(value) {\n  return value * 2;\n}\n');
      const run = await started(['--memory', '--test-mode', `--operations=tests/checks=${file}`]);
      const alice = await signedIn(run);
      const double = {
        args: [{ json: 21 }],
        module: 'tests/checks',
        name: 'double',
        operationId: 'test-double',
      };

      // The first answer is dropped as it comes back, which test mode alone does of the header.
      await expect(operated(run, alice, { ...double, drop: true })).rejects.toThrow('fetch failed');

      const again = await operated(run, alice, double);

      expect(again.status).toBe(200);
      await expect(again.json()).resolves.toMatchObject({ deduplicated: true, result: 42 });
      // The application's own run beside it, as they did.
      await expect(projectsOf(run, alice)).resolves.toContain(SEEDED);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'answers a dropped answer’s header as any request, out of test mode',
    async () => {
      const file = path.join(directory(), 'checks.mjs');
      writeFileSync(file, 'export function double(value) {\n  return value * 2;\n}\n');
      const run = await started(['--memory', `--operations=tests/checks=${file}`]);
      const alice = await signedIn(run);

      const answer = await operated(run, alice, {
        args: [{ json: 21 }],
        drop: true,
        module: 'tests/checks',
        name: 'double',
        operationId: 'test-double',
      });

      await expect(answer.json()).resolves.toMatchObject({ deduplicated: false, result: 42 });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "keeps the authority's database in the directory it is told",
    async () => {
      const state = path.join(directory(), 'state');

      const run = await started([`--state-dir=${state}`]);

      expect(existsSync(path.join(state, 'app.sqlite'))).toBe(true);
      await expect(stopped(run)).resolves.toStrictEqual({ code: 0, signal: null });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'refuses an option it does not know before it loads anything, and says what it takes',
    async () => {
      const { ended, printed } = spawned(['--share-children']);

      await expect(ended).resolves.toStrictEqual({ code: 1, signal: null });
      expect(printed.err).toContain("Unknown option '--share-children'");
      expect(printed.err).toContain('usage: authority.ts <outDir> <srcDir>');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "keeps an owner's role when she invites her own user id, and still changes another member's",
    async () => {
      const run = await started();
      const alice = await signedIn(run);

      await expect(membersOf(run, alice)).resolves.toContain('alice (owner)');
      await expect(membersOf(run, alice)).resolves.toContain('bob (editor)');

      const self = await operated(run, alice, {
        ...invitation('alice'),
        operationId: 'test-invite-self',
      });

      expect(self.status).toBe(200);
      // The owner of the project is the owner of it still: she can invite and remove members.
      await expect(membersOf(run, alice)).resolves.toContain('alice (owner)');
      await expect(projectsOf(run, alice)).resolves.toContain('Launch — 2 open (owner)');

      const other = await operated(run, alice, {
        ...invitation('bob'),
        operationId: 'test-invite-bob',
      });

      expect(other.status).toBe(200);
      await expect.poll(async () => membersOf(run, alice), WAIT).toContain('bob (viewer)');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'keys the assignee select of each task by the assignee it shows, as another browser sets it',
    async () => {
      const run = await started();
      const alice = await signedIn(run);

      const before = await assigneeKeysOf(run, alice);

      expect(new Set(before.values())).toStrictEqual(new Set(['', 'bob']));

      const [unassigned] = [...before].find(([, key]) => key === '') ?? [];
      assert(unassigned !== undefined);
      const assigned = await operated(run, alice, {
        args: [{ json: 'launch' }, { json: unassigned }, { form: [['assignee', 'alice']] }],
        module: 'actions/tasks',
        name: 'assignTask',
        operationId: 'test-assign-task',
      });

      expect(assigned.status).toBe(200);
      await expect
        .poll(async () => (await assigneeKeysOf(run, alice)).get(unassigned), WAIT)
        .toBe('alice');
    },
    TEST_TIMEOUT_MS,
  );
});
