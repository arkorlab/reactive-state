import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { SharedStore } from '../src/authority/shared-store.ts';
import {
  CAPTURE_TYPE,
  GATE_ACCEPT_HEADER,
  GATE_SHELL,
  type GateAnswer,
  GENERATION_HEADER,
} from '../src/routing.ts';
import { SHELL_BACK_ENDS } from './support/back-ends.ts';
import { follow } from './support/shared-fixture.ts';
import {
  ASIDES,
  STYLED,
  behindCommit,
  BUILD,
  captureOf,
  databaseFile,
  DELAYS,
  epochIn,
  FAULTS,
  LAUNCH,
  LOBBY_NAME,
  OPEN_NOTE,
  openShells,
  quiet,
  shellOf,
  type ShellsOpened,
} from './support/shell-fixture.ts';

/** Resolves `ms` on, as the timers measure it: past a wait the authority arms. */
async function pause(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * The shells of shell routes, as the gate answers them and a resume completes them: a visitor the
 * route's guards admit is answered the shell once it is made — every visitor's, of no session — and
 * its parts come from the visitor's resume, for the visitor alone; a visitor they refuse is let
 * through to the page, nothing of the shell read for it; a commit makes the shell again behind it,
 * with nobody asking, and a resume of a shell no more current renders no part.
 */

/** A pass of a shell route's gate, which decides a request that takes a shell alone. */
const PASS = { documents: true, kind: 'pass' } as const;
/**
 * An authority's allowance for one call, and how long each of two steps of one takes: within it
 * alone, past it together.
 */
const SLOW = { allowance: 200, step: 130, settled: 600 } as const;
/** A site whose Function refuses every capture, as it refuses a page it does not capture. */
function refuseAll(): Promise<Response> {
  return Promise.resolve(new Response('a page the Function does not capture', { status: 422 }));
}

/** Longer than a view is kept with nobody asking for it, and a sweep of the views besides. */
const PAST_RETENTION_MS = 2 * 86_400_000;
/** Longer than the gate's host waits for its answer. */
const PAST_GATE_WAIT_MS = 20_001;
/** Longer than a view that is no shell is left so before a navigation has it evaluated again. */
const PAST_PRIVATE_MS = 300_001;
/** Longer than a resume's host waits for its answer. */
const PAST_RESUME_WAIT_MS = 15_001;
/** Longer than an artifact holds its place against a question of another deployment. */
const PAST_DEPLOYMENT_HOLD_MS = 60_001;
/** Longer than the views nobody asked for are looked for after the last look. */
const PAST_SWEEP_MS = 60_001;
/** How long the edge takes to reach the route's Function after the gate's answer, here. */
const HOP_MS = 20;
/** How often a generation's capture is asked for before it is given up (`SharedJobs`). */
const ATTEMPTS = 3;
/** Longer than a shell whose making was given up is held back, the first time and the second. */
const PAST_FIRST_HOLD_MS = 1001;
/** Longer than the first wait before a followed view is tried again, as the timers measure it. */
const PAST_FIRST_RETRY_MS = 1500;
const PAST_SECOND_HOLD_MS = 2001;
/** An hour, which a clock goes back by. */
const PAST_HOUR_MS = 3_600_000;

/** The public hub's page rendered for `session`, as the Function renders it past the gate. */
async function hubPage(engine: ShellsOpened['engine'], session: string): Promise<void> {
  await engine.renderShared(session, {
    build: BUILD,
    props: { projectId: 'p1' },
    route: '/hubs/[projectId]',
  });
}

/** A site whose Function answers each capture 500 while `failing` says so, and captures otherwise. */
function failingWhile(failing: () => boolean): Parameters<typeof openShells>[1] {
  return {
    site: (own) => {
      const capture = captureOf(own);
      return async (path, headers, signal) => {
        return failing()
          ? new Response('the render of the page failed', { status: 500 })
          : capture(path, headers, signal);
      };
    },
  };
}

/** What a token the authority signed says: its claims, read as the host reads them, unchecked. */
function claimsIn(token: string): Readonly<Record<string, unknown>> {
  const [encoded = ''] = token.split('.', 1);
  return JSON.parse(Buffer.from(encoded, 'base64url').toString()) as Record<string, unknown>;
}

describe.each(SHELL_BACK_ENDS)('a shell route’s gate, of $name', (backEnd) => {
  it('answers an admitted visitor the shell once it is made, and the page before', async () => {
    const { ask, asked } = await openShells(backEnd);

    await expect(ask('/hubs/p1')).resolves.toStrictEqual(PASS);

    await quiet();
    const shell = shellOf(await ask('/hubs/p1'));

    expect(asked).toStrictEqual(['/hubs/p1']);
    expect(shell.html).toContain('開発');
    expect(shell.html).not.toContain('PRIVATE_P1');
    expect(shell).toMatchObject({ postponed: 'state:1', route: '/hubs/[projectId]', seq: 1 });
  });

  it('counts the shell it answered, and the page it let through before', async () => {
    const { ask, engine } = await openShells(backEnd);
    await ask('/hubs/p1');
    await quiet();
    shellOf(await ask('/hubs/p1'));

    await expect(engine.stats()).resolves.toMatchObject({
      shellCaptures: 1,
      shellFallbacks: 1,
      shellHits: 1,
      shellPublished: 1,
    });
  });

  it('serves a ready shell with no evaluation of the board', async () => {
    const { ask, engine } = await openShells(backEnd);
    await ask('/hubs/p1');
    await quiet();
    shellOf(await ask('/hubs/p1'));
    const before = await engine.stats();

    for (let index = 0; index < 5; index += 1) {
      shellOf(await ask('/hubs/p1'));
    }
    const after = await engine.stats();

    expect(after.evaluationsByComponent['components/board']).toBe(
      before.evaluationsByComponent['components/board'],
    );
    expect(after.shellEvaluations).toBe(before.shellEvaluations);
    expect(after.shellHits - before.shellHits).toBe(5);
    expect(after.authReads).toBeGreaterThan(before.authReads);
  });

  it('counts the reads of the guard of the middleware its route is under as the gate’s', async () => {
    const { ask, engine, sessions } = await openShells(backEnd, { guarded: true });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const before = await engine.stats();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const after = await engine.stats();

    expect(after.middlewareReads).toBeGreaterThan(before.middlewareReads);
    expect(after.authReads - before.authReads).toBeGreaterThanOrEqual(
      after.middlewareReads - before.middlewareReads + 1,
    );
  });

  it('counts none of what a shell made behind a commit reads of the middleware’s guard as the gate’s', async () => {
    const { ask, engine, operate, sessions } = await openShells(backEnd, { guarded: true });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const before = await engine.stats();

    await operate('addTodo', 'p1', '追加');
    await quiet();
    const after = await engine.stats();

    expect(after.shellEvaluations).toBeGreaterThan(before.shellEvaluations);
    expect(after.middlewareReads).toBeGreaterThan(before.middlewareReads);
    expect(after.authReads).toBe(before.authReads);
  });

  it('lets a refused visitor through to the page, nothing of the shell read for it', async () => {
    const { ask, engine, sessions } = await openShells(backEnd);

    await expect(ask('/teams/p1/hub', { session: sessions.carol })).resolves.toStrictEqual(PASS);
    await expect(ask('/teams/p1/hub')).resolves.toStrictEqual(PASS);
    await expect(ask(`/hubs/${backEnd.projects.unpublished}`)).resolves.toStrictEqual(PASS);

    await quiet();
    const stats = await engine.stats();

    expect(stats.shellEvaluations).toBe(0);
    expect(stats.sharedViews).toBe(0);
    expect(stats.evaluationsByComponent['components/board']).toBeUndefined();
  });

  it('decides each member of the team hub alike, and answers each the same shell', async () => {
    const { ask, sessions } = await openShells(backEnd);
    await ask('/teams/p1/hub', { session: sessions.alice });
    await quiet();

    const alice = shellOf(await ask('/teams/p1/hub', { session: sessions.alice }));
    const bob = shellOf(await ask('/teams/p1/hub', { session: sessions.bob }));

    expect(bob.html).toBe(alice.html);
    expect(bob.id).toBe(alice.id);
    expect(bob.resume).not.toBe(alice.resume);
    expect(alice.html).not.toMatch(/ALICE_NOTE|BOB_NOTE|alice|bob/u);
  });

  it('lets the router’s payload, a prefetch and another spelling through, undecided', async () => {
    const { ask, engine } = await openShells(backEnd);

    await expect(ask('/hubs/p1', { headers: { rsc: '1' } })).resolves.toStrictEqual(PASS);
    await expect(
      ask('/hubs/p1', { headers: { 'next-router-prefetch': '1', rsc: '1' } }),
    ).resolves.toStrictEqual(PASS);
    await expect(ask('/hubs/%70%31')).resolves.toStrictEqual(PASS);
    await expect(engine.stats()).resolves.toMatchObject({ shellDecisions: 0 });
  });

  it('lets a HEAD, and a request the edge serves no shell for, through undecided', async () => {
    const { ask, engine } = await openShells(backEnd);
    await ask('/hubs/p1');
    await quiet();
    const before = await engine.stats();

    await expect(ask('/hubs/p1', { method: 'HEAD' })).resolves.toStrictEqual(PASS);
    await expect(ask('/hubs/p1', { navigation: false })).resolves.toStrictEqual(PASS);
    await expect(
      ask(`/hubs/${backEnd.projects.unpublished}`, { navigation: false }),
    ).resolves.toStrictEqual(PASS);
    await expect(engine.stats()).resolves.toMatchObject({
      sharedViews: before.sharedViews,
      shellDecisions: before.shellDecisions,
    });
  });

  it('has the shell captured where the site of the request’s deployment serves the page', async () => {
    const { asked, engine } = await openShells(backEnd);
    const question = { headers: { [GATE_ACCEPT_HEADER]: GATE_SHELL }, method: 'GET' } as const;

    // A deployment whose site serves the page under a base path, with its trailing slash, asks
    // first; then another of the same build, as the build itself spells it, before the shell is made.
    await engine.gate({
      ...question,
      deployment: 'dpl_docs',
      route: '/hubs/[projectId]',
      site: { basePath: '/docs', trailingSlash: true },
      url: '/docs/hubs/p1/',
    });
    await engine.gate({
      ...question,
      deployment: 'dpl_plain',
      route: '/hubs/[projectId]',
      site: { basePath: '', trailingSlash: false },
      url: `/hubs/${backEnd.projects.unpublished}`,
    });
    await quiet();

    expect(asked).toStrictEqual(['/docs/hubs/p1/']);
  });

  it('answers no shell of a view that leaves no part to come, and asks for none', async () => {
    const { ask, asked, engine } = await openShells(backEnd);
    await ask(`/hubs/${backEnd.projects.bare}`);
    await quiet();

    await expect(ask(`/hubs/${backEnd.projects.bare}`)).resolves.toStrictEqual(PASS);
    expect(asked).toStrictEqual([]);
    await expect(engine.stats()).resolves.toMatchObject({ shellCaptures: 0, shellHits: 0 });
  });

  it('makes a shell of a view once a commit gives it a part to come', async () => {
    const { ask, asked, operate } = await openShells(backEnd);
    const path = `/hubs/${backEnd.projects.bare}`;
    await ask(path);
    await quiet();

    await operate('setNote', backEnd.projects.bare, OPEN_NOTE);
    await quiet();

    expect(asked).toStrictEqual([path]);
    expect(shellOf(await ask(path)).html).toContain('告知');
  });

  it('makes a shell anew, in a generation of its own, of a view that was none in between', async () => {
    const captured: string[] = [];
    const { ask, operate } = await openShells(backEnd, {
      site: (engine) => {
        const capture = captureOf(engine);
        return async (path, headers, signal) => {
          captured.push(headers[GENERATION_HEADER] ?? '');
          return capture(path, headers, signal);
        };
      },
    });
    const path = `/hubs/${backEnd.projects.bare}`;
    await operate('setNote', backEnd.projects.bare, OPEN_NOTE);
    await ask(path);
    await quiet();
    const first = shellOf(await ask(path));
    await operate('setNote', backEnd.projects.bare, '');
    await quiet();

    await expect(ask(path)).resolves.toStrictEqual(PASS);

    await operate('setNote', backEnd.projects.bare, OPEN_NOTE);
    await quiet();
    const second = shellOf(await ask(path));
    const made = claimsIn(captured.at(-1) ?? '');

    expect(second.seq).toBeGreaterThan(first.seq);
    expect(claimsIn(second.resume)).toMatchObject({
      capture: made['capture'],
      epoch: made['epoch'],
      generation: second.seq,
    });
  });

  it('answers no shell to a visitor of no session its parts refuse, as the page refuses one', async () => {
    const { ask, sessions } = await openShells(backEnd);
    const path = `/hubs/${backEnd.projects.signed}`;
    await ask(path, { session: sessions.alice });
    await quiet();

    await expect(ask(path)).resolves.toStrictEqual(PASS);
    expect(shellOf(await ask(path, { session: sessions.alice })).html).toContain('会員限定');
  });

  it('answers a visitor of no session a shell once a commit lets its parts render for one', async () => {
    const { ask, asked, operate } = await openShells(backEnd);
    const path = `/hubs/${backEnd.projects.gated}`;
    await ask(path);
    await quiet();

    await expect(ask(path)).resolves.toStrictEqual(PASS);

    // The project's last member leaves: its part asks for a signed-in visitor no more.
    await operate('leave', backEnd.members.last);
    await quiet();

    expect(shellOf(await ask(path)).html).toContain('会員がいる間');
    expect(asked.length).toBeGreaterThan(0);
  });

  it('renders no part for a visitor of no session where the gate lets none past', async () => {
    const { ask, engine, operate, sessions } = await openShells(backEnd);
    const path = `/teams/${backEnd.projects.gated}/hub`;
    await ask(path, { session: sessions.alice });
    await quiet();
    shellOf(await ask(path, { session: sessions.alice }));
    const made = await engine.stats();

    // What the part reads for a visitor of no session alone: the project's members.
    await operate('leave', backEnd.members.last);
    await quiet();
    const after = await engine.stats();

    expect({
      again: after.shellEvaluations - made.shellEvaluations,
      parts: made.evaluationsByComponent['components/gated-workspace'],
    }).toStrictEqual({ again: 0, parts: undefined });
  });

  it('asks the parts for a visitor of no session once a commit lets one past the gate', async () => {
    const { ask, operate, sessions } = await openShells(backEnd);
    const path = `/guests/${backEnd.projects.gated}/hub`;
    await ask(path, { session: sessions.alice });
    await quiet();
    shellOf(await ask(path, { session: sessions.alice }));

    await expect(ask(path)).resolves.toStrictEqual(PASS);

    // The project takes guests: its gate lets a visitor of no session past, whom its part refuses.
    await operate('takeGuests', backEnd.projects.gated);
    await quiet();

    await expect(ask(path)).resolves.toStrictEqual(PASS);
    expect(shellOf(await ask(path, { session: sessions.alice })).html).toContain('会員がいる間');
  });

  it('lets a visitor of no session through whom the gate lets past since, by nothing a commit says', async () => {
    const { ask, engine, sessions } = await openShells(backEnd);
    const path = `/launches/${backEnd.projects.gated}/hub`;
    onTestFinished(() => {
      LAUNCH.open = false;
    });
    await ask(path, { session: sessions.alice });
    await quiet();
    shellOf(await ask(path, { session: sessions.alice }));

    await expect(ask(path)).resolves.toStrictEqual(PASS);

    const before = await engine.stats();

    // The launch opens, which no commit says; the part refuses a visitor of no session still.
    LAUNCH.open = true;

    await expect(ask(path)).resolves.toStrictEqual(PASS);

    await quiet();

    await expect(ask(path)).resolves.toStrictEqual(PASS);
    expect((await engine.stats()).shellEvaluations).toBe(before.shellEvaluations + 1);
  });

  it('answers a visitor of no session the shell once it is evaluated again for one', async () => {
    const { ask, sessions } = await openShells(backEnd);
    const path = '/launches/p1/hub';
    onTestFinished(() => {
      LAUNCH.open = false;
    });
    await ask(path, { session: sessions.alice });
    await quiet();
    shellOf(await ask(path, { session: sessions.alice }));
    LAUNCH.open = true;

    await expect(ask(path)).resolves.toStrictEqual(PASS);

    await quiet();

    expect(shellOf(await ask(path)).html).toContain('開発');
  });

  it('answers every signed-in visitor the shell while a gate flips for one of no session', async () => {
    const { ask, engine, sessions } = await openShells(backEnd);
    const path = `/launches/${backEnd.projects.gated}/hub`;
    await ask(path, { session: sessions.alice });
    await quiet();
    shellOf(await ask(path, { session: sessions.alice }));
    const before = await engine.stats();
    // A gate whose answer for a visitor of no session flips each time it is asked.
    let asked = 0;
    Object.defineProperty(LAUNCH, 'open', {
      configurable: true,
      get: () => {
        asked += 1;
        return asked % 2 === 1;
      },
    });
    onTestFinished(() => {
      Object.defineProperty(LAUNCH, 'open', { configurable: true, value: false, writable: true });
    });

    for (let index = 0; index < 5; index += 1) {
      await ask(path);
      shellOf(await ask(path, { session: sessions.alice }));
      await quiet();
    }

    expect((await engine.stats()).shellEvaluations - before.shellEvaluations).toBeLessThanOrEqual(
      1,
    );
  });

  it('keeps the shell whose evaluation again for a visitor of no session faults', async () => {
    const { ask, resume, sessions } = await openShells(backEnd);
    const path = '/launches/p1/hub';
    vi.spyOn(console, 'error').mockImplementation(() => {
      // The faulted evaluation's report, which the test expects.
    });
    onTestFinished(() => {
      LAUNCH.open = false;
      FAULTS.contents = 0;
    });
    await ask(path, { session: sessions.alice });
    await quiet();
    const made = shellOf(await ask(path, { session: sessions.alice }));
    LAUNCH.open = true;
    FAULTS.contents = 1;

    await expect(ask(path)).resolves.toStrictEqual(PASS);

    await quiet();
    const kept = shellOf(await ask(path, { session: sessions.alice }));

    expect({ epoch: claimsIn(kept.resume)['epoch'], seq: kept.seq }).toStrictEqual({
      epoch: claimsIn(made.resume)['epoch'],
      seq: made.seq,
    });
    await expect(resume(kept, path, sessions.alice)).resolves.toMatchObject({ kind: 'parts' });
  });

  it('evaluates a view again for a visitor of no session once a while passed, or its clock went back', async () => {
    let now = 1_000_000;
    const { ask, engine, sessions } = await openShells(backEnd, { clock: () => now });
    const path = '/launches/p1/hub';
    await ask(path, { session: sessions.alice });
    await quiet();
    shellOf(await ask(path, { session: sessions.alice }));
    // The launch lets in the next visitor of no session the gate decides, and nobody after.
    let opens = 0;
    Object.defineProperty(LAUNCH, 'open', {
      configurable: true,
      get: () => {
        opens -= 1;
        return opens >= 0;
      },
    });
    onTestFinished(() => {
      Object.defineProperty(LAUNCH, 'open', { configurable: true, value: false, writable: true });
    });
    const evaluated = async (): Promise<number> => (await engine.stats()).shellEvaluations;
    const admitOne = async (): Promise<void> => {
      opens = 1;

      await expect(ask(path)).resolves.toStrictEqual(PASS);

      await quiet();
    };
    const first = await evaluated();

    await admitOne();

    await expect(evaluated()).resolves.toBe(first + 1);

    now += 1000;
    await admitOne();

    await expect(evaluated()).resolves.toBe(first + 1);

    // The clock goes back past the evaluation: the while is taken to have passed.
    now -= 5000;
    await admitOne();

    await expect(evaluated()).resolves.toBe(first + 2);
  });

  it('makes the shell at once of what an evaluation again for a visitor of no session finds otherwise', async () => {
    const { ask, sessions } = await openShells(backEnd);
    const path = '/launches/p1/hub';
    onTestFinished(() => {
      LAUNCH.open = false;
      ASIDES.text = '';
    });
    await ask(path, { session: sessions.alice });
    await quiet();
    shellOf(await ask(path, { session: sessions.alice }));
    LAUNCH.open = true;
    // What no commit announces changes the contents as well.
    ASIDES.text = 'launched';

    await expect(ask(path)).resolves.toStrictEqual(PASS);

    await quiet();

    expect(shellOf(await ask(path)).html).toContain('launched');
  });

  it('asks the parts for a visitor of no session within the evaluation’s one allowance', async () => {
    const { ask, sessions } = await openShells(backEnd, { timeoutMs: SLOW.allowance });
    onTestFinished(() => {
      DELAYS.gate = 0;
      DELAYS.part = 0;
    });
    // The gate asked for a visitor of no session, and the part for one: each within the allowance,
    // the two past it — which takes the part for one that refuses such a visitor.
    DELAYS.gate = SLOW.step;
    DELAYS.part = SLOW.step;
    await ask('/hubs/p1', { session: sessions.alice });
    await new Promise((resolve) => {
      setTimeout(resolve, SLOW.settled);
    });
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));

    await expect(ask('/hubs/p1')).resolves.toStrictEqual(PASS);
  });

  it('resumes the parts within one allowance with the visitor’s admission', async () => {
    const { ask, resume, sessions } = await openShells(backEnd, { timeoutMs: SLOW.allowance });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    onTestFinished(() => {
      DELAYS.gate = 0;
      DELAYS.part = 0;
    });
    DELAYS.gate = SLOW.step;
    DELAYS.part = SLOW.step;

    // Past it, the page renders the root for the visitor itself: the shell moved, no fault.
    await expect(resume(shell, '/hubs/p1', sessions.alice)).resolves.toStrictEqual({
      kind: 'moved',
    });
  });

  it('answers the shell moved where the allowance cuts the visitor’s admission short', async () => {
    const { ask, resume, sessions } = await openShells(backEnd, { timeoutMs: SLOW.allowance });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    DELAYS.gate = SLOW.settled;

    await expect(resume(shell, '/hubs/p1', sessions.alice)).resolves.toStrictEqual({
      kind: 'moved',
    });
  });

  it('keeps the shell of every visitor where one resume’s allowance cut its evaluation short', async () => {
    const { ask, operate, resume, sessions } = await openShells(backEnd, {
      timeoutMs: SLOW.allowance,
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const alice = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const bob = shellOf(await ask('/hubs/p1', { session: sessions.bob }));
    onTestFinished(() => {
      DELAYS.contents = 0;
      DELAYS.gate = 0;
    });
    // Alice's admission and the evaluation she makes of the view a commit made dirty: each within
    // the allowance, the two past it.
    DELAYS.contents = SLOW.step;
    DELAYS.gate = SLOW.step;
    const resumed = behindCommit(operate('setNote', 'p1', 'changed'), async () =>
      resume(alice, '/hubs/p1', sessions.alice),
    );

    await expect(resumed).resolves.toStrictEqual({ kind: 'moved' });

    DELAYS.contents = 0;
    DELAYS.gate = 0;
    await quiet();

    // The view evaluated with an allowance of its own: Bob's shell is still the view's.
    await expect(resume(bob, '/hubs/p1', sessions.bob)).resolves.toMatchObject({ kind: 'parts' });
  });

  it('answers the shell moved where a commit’s evaluation took the resume’s allowance', async () => {
    const { ask, operate, resume, sessions } = await openShells(backEnd, {
      timeoutMs: SLOW.allowance,
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    // The visitor's admission, and the gate the view's evaluation asks for a visitor of no session:
    // each within the allowance, the two past it — the evaluation in the resume, the commit's.
    DELAYS.gate = SLOW.step;
    // Asked as the commit is: queued behind it, before the evaluation the commit has made behind it.
    const resumed = behindCommit(operate('setNote', 'p1', 'changed'), async () =>
      resume(shell, '/hubs/p1', sessions.alice),
    );

    await expect(resumed).resolves.toStrictEqual({ kind: 'moved' });
  });

  it('asks a visitor of no session’s parts again where the evaluation’s allowance cut them short', async () => {
    const { ask, sessions } = await openShells(backEnd, { timeoutMs: SLOW.allowance });
    onTestFinished(() => {
      DELAYS.gate = 0;
      DELAYS.part = 0;
    });
    DELAYS.gate = SLOW.step;
    DELAYS.part = SLOW.step;
    await ask('/hubs/p1', { session: sessions.alice });
    await new Promise((resolve) => {
      setTimeout(resolve, SLOW.settled);
    });
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    DELAYS.gate = 0;
    DELAYS.part = 0;

    await expect(ask('/hubs/p1')).resolves.toStrictEqual(PASS);

    await quiet();

    expect(shellOf(await ask('/hubs/p1')).html).toContain('開発');
  });

  it('lets the page decide a navigation of a view that is no shell, its guards run for none', async () => {
    const { ask, engine, sessions } = await openShells(backEnd);
    const path = `/hubs/${backEnd.projects.bare}`;
    await ask(path, { session: sessions.alice });
    await quiet();
    const before = await engine.stats();

    for (let index = 0; index < 3; index += 1) {
      await expect(ask(path, { session: sessions.alice })).resolves.toStrictEqual(PASS);
    }

    const after = await engine.stats();

    expect({
      authReads: after.authReads - before.authReads,
      decisions: after.shellDecisions - before.shellDecisions,
    }).toStrictEqual({ authReads: 0, decisions: 0 });
  });

  it('lets a navigation through to the page where the guards fault as they decide it', async () => {
    const { ask, sessions } = await openShells(backEnd);
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    vi.spyOn(console, 'error').mockImplementation(() => {
      // The fault's report, which the test expects.
    });
    onTestFinished(() => {
      FAULTS.gate = 0;
    });
    FAULTS.gate = 1;

    await expect(ask('/hubs/p1', { session: sessions.alice })).resolves.toStrictEqual(PASS);
  });

  it('answers no shell where its authority shares no view, rendering each for the request', async () => {
    const { ask, asked } = await openShells(backEnd, { shareViews: false });
    await ask('/hubs/p1');
    await quiet();

    await expect(ask('/hubs/p1')).resolves.toStrictEqual({ kind: 'pass' });
    expect(asked).toStrictEqual([]);
  });

  it('answers no shell of more parts than a shell leaves to come', async () => {
    const { ask, asked, engine } = await openShells(backEnd);
    await ask(`/hubs/${backEnd.projects.crowded}`);
    await quiet();

    await expect(ask(`/hubs/${backEnd.projects.crowded}`)).resolves.toStrictEqual(PASS);

    await quiet();

    expect(asked).toStrictEqual([]);
    await expect(engine.stats()).resolves.toMatchObject({
      generationFailures: 0,
      shellCaptures: 0,
      shellHits: 0,
    });
  });

  it('lets a visitor through whose token would be too long to resume the shell with', async () => {
    const { ask, asked, engine } = await openShells(backEnd);
    const path = `/lobbies/${LOBBY_NAME}`;
    await ask(path);
    await quiet();

    await expect(ask(path)).resolves.toStrictEqual(PASS);
    expect(asked).toStrictEqual([path]);
    await expect(engine.stats()).resolves.toMatchObject({
      shellCaptures: 1,
      shellFallbacks: 2,
      shellHits: 0,
    });
  });

  it('names the view’s epoch in its shell’s tokens, anew where it is taken in again', async () => {
    let now = Date.now();
    const captured: string[] = [];
    const { ask } = await openShells(backEnd, {
      clock: () => now,
      site: (engine) => {
        const capture = captureOf(engine);
        return async (path, headers, signal) => {
          captured.push(headers[GENERATION_HEADER] ?? '');
          return capture(path, headers, signal);
        };
      },
    });
    await ask('/hubs/p1');
    await quiet();
    const first = shellOf(await ask('/hubs/p1'));
    // Asked for by nobody for longer than a view is kept: let go of, and taken in again.
    now += PAST_RETENTION_MS;
    await ask('/hubs/p1');
    await quiet();
    const second = shellOf(await ask('/hubs/p1'));

    const [before, after] = captured.map((token) => claimsIn(token));

    expect(captured).toHaveLength(2);
    expect(before).toMatchObject({ epoch: expect.any(Number) as unknown, generation: 1 });
    expect(after).toMatchObject({ epoch: expect.any(Number) as unknown, generation: 1 });
    expect(after?.['epoch']).not.toBe(before?.['epoch']);
    expect(claimsIn(first.resume)).toMatchObject({ epoch: before?.['epoch'], generation: 1 });
    expect(claimsIn(second.resume)).toMatchObject({ epoch: after?.['epoch'], generation: 1 });
  });

  it('makes a shell where a capture a commit outran left its rendering kept', async () => {
    // What Next.js keeps of the shell's cached component, by its key (`shell-outer.tsx`): a capture
    // of a key it keeps answers with no render of what the authority asks.
    const kept = new Map<string, string>();
    let outrun: (() => Promise<void>) | undefined;
    const { ask, engine, operate } = await openShells(backEnd, {
      site: (opened) => {
        const capture = captureOf(opened);
        return async (path, headers, signal) => {
          const {
            capture: name,
            epoch,
            generation,
            view,
          } = claimsIn(headers[GENERATION_HEADER] ?? '');
          const key = JSON.stringify([view, epoch, generation, name, path]);
          const hit = kept.get(key);
          if (hit !== undefined) {
            return new Response(hit, { headers: { 'content-type': CAPTURE_TYPE } });
          }
          const answer = await capture(path, headers, signal);
          const body = await answer.text();
          kept.set(key, body);
          // A commit lands as the capture's answer is on its way to the authority, once.
          const commit = outrun;
          outrun = undefined;
          await commit?.();
          return new Response(body, { headers: answer.headers, status: answer.status });
        };
      },
    });
    await ask('/hubs/p1');
    await quiet();
    shellOf(await ask('/hubs/p1'));

    outrun = async () => operate('addTodo', 'p1', '二つ目');
    await operate('addTodo', 'p1', '一つ目');
    await vi.waitFor(async () => {
      await expect(engine.stats()).resolves.toMatchObject({ shellPublished: 2 });
    });

    expect(shellOf(await ask('/hubs/p1')).html).toContain('二つ目');
    await expect(engine.stats()).resolves.toMatchObject({ generationFailures: 0 });
  });

  it('lets the shell’s own request through to be captured, and no other token', async () => {
    const answers: GateAnswer[] = [];
    const { ask } = await openShells(backEnd, {
      site: (engine) => {
        return async (path, headers, signal) => {
          // The capture's own request, as the edge asks the gate of it.
          answers.push(
            await engine.gate({
              deployment: 'dpl_shells',
              headers: { [GENERATION_HEADER]: headers[GENERATION_HEADER] ?? '' },
              method: 'GET',
              route: '/hubs/[projectId]',
              url: path,
            }),
          );
          return captureOf(engine)(path, headers, signal);
        };
      },
    });

    await expect(
      ask('/hubs/p1', { headers: { [GENERATION_HEADER]: 'forged.token' } }),
    ).resolves.toStrictEqual(PASS);

    await quiet();

    expect(answers).toStrictEqual([{ capture: true, kind: 'pass' }]);
  });

  it('renders a shell’s generation for its capture alone, not for its token after', async () => {
    const tokens: string[] = [];
    const { ask, engine, sessions } = await openShells(backEnd, {
      site: (own) => {
        return async (path, headers, signal) => {
          tokens.push(headers[GENERATION_HEADER] ?? '');
          return captureOf(own)(path, headers, signal);
        };
      },
    });
    await ask('/teams/p1/hub', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/teams/p1/hub', { session: sessions.alice }));
    const [generation] = tokens;
    // The capture's token, replayed — read off a log, say — by somebody the guards refuse.
    const replayed = {
      build: BUILD,
      generation,
      props: { projectId: 'p1' },
      route: '/teams/[projectId]/hub',
    };

    await expect(engine.renderShared(sessions.carol, replayed)).rejects.toMatchObject({
      code: 'NOT_A_GENERATION',
      status: 403,
    });
    await expect(engine.renderShared(null, replayed)).rejects.toMatchObject({
      code: 'NOT_A_GENERATION',
      status: 403,
    });
  });

  it('lets a navigation of a view that is no shell through at once, past what the queue holds', async () => {
    const { ask, sessions } = await openShells(backEnd);
    const path = `/hubs/${backEnd.projects.bare}`;
    await ask(path, { session: sessions.alice });
    await quiet();
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    DELAYS.gate = SLOW.settled;
    const order: string[] = [];
    const noted = async (name: string, asked: Promise<GateAnswer>): Promise<GateAnswer> => {
      const answer = await asked;
      order.push(name);
      return answer;
    };

    // Another navigation, whose guards hold the queue a while.
    const held = noted('held', ask('/hubs/p1', { session: sessions.alice }));
    const passed = noted('passed', ask(path, { session: sessions.alice }));

    await expect(passed).resolves.toStrictEqual(PASS);

    await held;

    expect(order).toStrictEqual(['passed', 'held']);
  });

  it('answers 503 where the guards run past the allowance as they decide a navigation', async () => {
    const { ask, engine, sessions } = await openShells(backEnd, { timeoutMs: SLOW.allowance });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {
      // The report the test expects.
    });
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    DELAYS.gate = SLOW.settled;

    // Not the page, whose render would run them past it again: the gate's own answer, at once —
    // said, and counted.
    await expect(ask('/hubs/p1', { session: sessions.alice })).resolves.toMatchObject({
      kind: 'respond',
      status: 503,
    });
    expect(reported).toHaveBeenCalledWith(expect.stringContaining('/hubs/[projectId]'));
    expect(reported.mock.calls.flat().join('\n')).not.toContain('    at ');
    await expect(engine.stats()).resolves.toMatchObject({ shellTimeouts: 1 });
  });

  it('answers 503, deciding nothing, a navigation its host gave up on as it waited in the queue', async () => {
    let now = 1_000_000;
    const { ask, engine, sessions } = await openShells(backEnd, { clock: () => now });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    DELAYS.gate = SLOW.settled;
    const before = await engine.stats();

    // A navigation whose guards hold the queue, and one behind it, which its host gives up on.
    const held = ask('/hubs/p1', { session: sessions.alice });
    const behind = ask('/hubs/p1', { session: sessions.bob });
    await new Promise((resolve) => {
      setTimeout(resolve, SLOW.step);
    });
    now += PAST_GATE_WAIT_MS;
    await held;

    await expect(behind).resolves.toMatchObject({ kind: 'respond', status: 503 });

    const after = await engine.stats();

    expect(after.shellDecisions - before.shellDecisions).toBe(1);
    expect(after.shellTimeouts - before.shellTimeouts).toBe(1);
  });

  it('answers 503 a navigation its host gave up on in the queue though the clock went back', async () => {
    let now = 1_000_000;
    let elapsed = 0;
    const { ask, engine, sessions } = await openShells(backEnd, {
      clock: () => now,
      monotonic: () => elapsed,
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    DELAYS.gate = SLOW.settled;
    const before = await engine.stats();

    // A navigation whose guards hold the queue, and one behind it, which its host gives up on while
    // the authority's clock is set back an hour.
    const held = ask('/hubs/p1', { session: sessions.alice });
    const behind = ask('/hubs/p1', { session: sessions.bob });
    await new Promise((resolve) => {
      setTimeout(resolve, SLOW.step);
    });
    now -= PAST_HOUR_MS;
    elapsed += PAST_GATE_WAIT_MS;
    await held;

    await expect(behind).resolves.toMatchObject({ kind: 'respond', status: 503 });

    const after = await engine.stats();

    expect(after.shellTimeouts - before.shellTimeouts).toBe(1);
  });

  it('answers a resume its host gave up on in the queue moved though the clock went back', async () => {
    let now = 1_000_000;
    let elapsed = 0;
    const { ask, resume, sessions } = await openShells(backEnd, {
      clock: () => now,
      monotonic: () => elapsed,
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const alice = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const bob = shellOf(await ask('/hubs/p1', { session: sessions.bob }));
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    DELAYS.gate = SLOW.settled;

    const held = resume(alice, '/hubs/p1', sessions.alice);
    const behind = resume(bob, '/hubs/p1', sessions.bob);
    await new Promise((resolve) => {
      setTimeout(resolve, SLOW.step);
    });
    now -= PAST_HOUR_MS;
    elapsed += PAST_RESUME_WAIT_MS;
    await held;

    await expect(behind).resolves.toStrictEqual({ kind: 'moved' });
  });

  it('decides a navigation that waited in the queue within what its host still waits for', async () => {
    let now = 1_000_000;
    const { ask, engine, sessions } = await openShells(backEnd, { clock: () => now });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    DELAYS.gate = SLOW.settled;
    const before = await engine.stats();
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {
      // The report the test expects.
    });

    // A navigation whose guards hold the queue, and one behind it whose host waits a moment more.
    const held = ask('/hubs/p1', { session: sessions.alice });
    const behind = ask('/hubs/p1', { session: sessions.bob });
    await new Promise((resolve) => {
      setTimeout(resolve, SLOW.step);
    });
    now += PAST_GATE_WAIT_MS - SLOW.allowance;
    await held;

    // Its guards run past what its host still waits for: decided not in time, the queue let go.
    await expect(behind).resolves.toMatchObject({ kind: 'respond', status: 503 });

    const after = await engine.stats();

    expect(after.shellDecisions - before.shellDecisions).toBe(2);
    expect(after.shellTimeouts - before.shellTimeouts).toBe(1);
    // Said of the while it was allowed: what its host still waited for, not the whole allowance.
    expect(reported.mock.calls.flat().join('\n')).toMatch(/did not settle within \d{1,3} ms/u);
  });

  it('resumes a visitor that waited in the queue within what its host still waits for', async () => {
    let now = 1_000_000;
    const { ask, resume, sessions } = await openShells(backEnd, { clock: () => now });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const alice = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const bob = shellOf(await ask('/hubs/p1', { session: sessions.bob }));
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    DELAYS.gate = SLOW.settled;

    // A resume whose admission holds the queue, and one behind it whose host waits a moment more.
    const held = resume(alice, '/hubs/p1', sessions.alice);
    const behind = resume(bob, '/hubs/p1', sessions.bob);
    await new Promise((resolve) => {
      setTimeout(resolve, SLOW.step);
    });
    now += PAST_RESUME_WAIT_MS - SLOW.allowance;
    await held;

    // Its admission runs past what its host still waits for: the page renders the root again.
    await expect(behind).resolves.toStrictEqual({ kind: 'moved' });
  });

  it('captures again, a while on, the shell of a view whose capture its Function refused', async () => {
    let now = 1_000_000;
    let refusals = 1;
    const { ask, asked, sessions } = await openShells(backEnd, {
      clock: () => now,
      site: (own) => {
        const capture = captureOf(own);
        return async (path, headers, signal) => {
          if (refusals > 0) {
            refusals -= 1;
            // A capture whose render failed a moment — the authority out of reach, say — which the
            // Function refuses as it refuses a page it does not capture.
            return new Response('the render of the page answered 500', { status: 422 });
          }
          return capture(path, headers, signal);
        };
      },
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();

    await expect(ask('/hubs/p1', { session: sessions.alice })).resolves.toStrictEqual(PASS);

    await quiet();

    expect(asked).toStrictEqual(['/hubs/p1']);

    // A while on, a navigation has it evaluated and captured again behind it.
    now += PAST_PRIVATE_MS;

    await expect(ask('/hubs/p1', { session: sessions.alice })).resolves.toStrictEqual(PASS);

    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));

    expect(asked).toStrictEqual(['/hubs/p1', '/hubs/p1']);
  });

  it('captures again at its first navigation a view a restarted authority took in as no shell', async () => {
    let now = 1_000_000;
    const filename = await databaseFile();
    const first = await openShells(backEnd, { clock: () => now, filename, site: () => refuseAll });
    await first.ask('/hubs/p1', { session: first.sessions.alice });
    await quiet();

    await expect(first.ask('/hubs/p1', { session: first.sessions.alice })).resolves.toStrictEqual(
      PASS,
    );

    expect(first.asked).toStrictEqual(['/hubs/p1']);

    await first.close();
    // Restarted a moment on — an object idle a while, say — far sooner than the view would wait.
    now += 1000;
    const reopened = await openShells(backEnd, { clock: () => now, filename });

    await expect(
      reopened.ask('/hubs/p1', { session: reopened.sessions.alice }),
    ).resolves.toStrictEqual(PASS);

    await quiet();
    shellOf(await reopened.ask('/hubs/p1', { session: reopened.sessions.alice }));

    // Its first navigation had it evaluated and captured again behind it: how long it was no shell
    // before the restart is not known.
    expect(reopened.asked).toStrictEqual(['/hubs/p1']);
  });

  it('captures a view a restarted authority took in as no shell where its navigation’s deployment serves it', async () => {
    let now = 1_000_000;
    const filename = await databaseFile();
    const question = { headers: { [GATE_ACCEPT_HEADER]: GATE_SHELL }, method: 'GET' } as const;
    const docs = {
      ...question,
      deployment: 'dpl_docs',
      route: '/hubs/[projectId]',
      site: { basePath: '/docs', trailingSlash: true },
      url: '/docs/hubs/p1/',
    } as const;
    const first = await openShells(backEnd, { clock: () => now, filename, site: () => refuseAll });
    await first.engine.gate(docs);
    await quiet();
    await first.close();
    now += 1000;
    const reopened = await openShells(backEnd, { clock: () => now, filename, pageWaitMs: 60_000 });

    // The view's first navigation, of a deployment serving the page under a base path; then
    // another deployment's, as the build itself spells its pages, before the navigation's page.
    await expect(reopened.engine.gate(docs)).resolves.toStrictEqual(PASS);

    await reopened.engine.gate({
      ...question,
      deployment: 'dpl_plain',
      route: '/hubs/[projectId]',
      site: { basePath: '', trailingSlash: false },
      url: `/hubs/${backEnd.projects.unpublished}`,
    });
    await hubPage(reopened.engine, reopened.sessions.alice);
    await quiet();

    // Captured where the deployment of the navigation that had it captured serves its page.
    expect(first.asked).toStrictEqual(['/docs/hubs/p1/']);
    expect(reopened.asked).toStrictEqual(['/docs/hubs/p1/']);
  });

  it('ends nothing of any page as a restarted authority finds a view it took in as no shell none again', async () => {
    let now = 1_000_000;
    const filename = await databaseFile();
    const first = await openShells(backEnd, { clock: () => now, filename, site: () => refuseAll });
    await first.ask('/hubs/p1', { session: first.sessions.alice });
    await quiet();
    await first.close();
    const before = epochIn(filename);
    now += 1000;
    const reopened = await openShells(backEnd, {
      clock: () => now,
      filename,
      site: () => refuseAll,
    });
    await reopened.ask('/hubs/p1', { session: reopened.sessions.alice });
    await quiet();
    await reopened.close();

    // Evaluated and captured again behind its first navigation, and refused again: shown by no page
    // since it was found none, it is revoked no more — no epoch of the database's taken for it.
    expect(reopened.asked).toStrictEqual(['/hubs/p1']);
    expect(epochIn(filename)).toBe(before);
  });

  it('captures a page its Function always refuses again less often each time', async () => {
    let now = 1_000_000;
    const { ask, asked, sessions } = await openShells(backEnd, {
      clock: () => now,
      site: () => refuseAll,
    });
    const navigate = async (): Promise<void> => {
      await expect(ask('/hubs/p1', { session: sessions.alice })).resolves.toStrictEqual(PASS);

      await quiet();
    };
    await navigate();
    await navigate();
    now += PAST_PRIVATE_MS;
    await navigate();
    await navigate();
    now += PAST_PRIVATE_MS;

    await navigate();

    // Refused again, the view waits twice as long before it is captured again.
    expect(asked).toHaveLength(2);

    now += PAST_PRIVATE_MS;
    await navigate();

    expect(asked).toHaveLength(3);
  });

  it('captures a page again as soon as at first once a shell was made of it since it was none', async () => {
    let now = 1_000_000;
    let refusing = true;
    const { ask, asked, operate, sessions } = await openShells(backEnd, {
      clock: () => now,
      site: (own) => {
        const capture = captureOf(own);
        return async (path, headers, signal) =>
          refusing ? refuseAll() : capture(path, headers, signal);
      },
    });
    const navigate = async (): Promise<void> => {
      await ask('/hubs/p1', { session: sessions.alice });
      await quiet();
    };
    // Refused twice: the view no shell, its capture held back twice as long the second time.
    await navigate();
    await navigate();
    now += PAST_PRIVATE_MS;
    await navigate();
    await navigate();
    // Made a shell at last, which nobody is answered; then no shell again, of a commit.
    refusing = false;
    now += 2 * PAST_PRIVATE_MS;
    await navigate();
    refusing = true;
    await operate('setTitle', 'p1', 'Renamed');
    await quiet();
    await navigate();
    const before = asked.length;

    now += PAST_PRIVATE_MS;
    await navigate();

    expect(asked).toHaveLength(before + 1);
  });

  it('keeps the shell of a view it captured again after a day it was none', async () => {
    let now = 1_000_000;
    let refusals = 1;
    const { ask, asked, sessions } = await openShells(backEnd, {
      clock: () => now,
      site: (own) => {
        const capture = captureOf(own);
        return async (path, headers, signal) => {
          if (refusals > 0) {
            refusals -= 1;
            return new Response('the render of the page answered 500', { status: 422 });
          }
          return capture(path, headers, signal);
        };
      },
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    now += PAST_RETENTION_MS;
    await ask('/hubs/p1', { session: sessions.alice });
    now += PAST_PRIVATE_MS;
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    now += PAST_SWEEP_MS;

    // Asked for as it was evaluated again: no sweep lets go of it, nor of its shell.
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));

    expect(asked).toHaveLength(2);
  });

  it('makes the shell of a view asked for anew once the view the work behind its page was of was let go of', async () => {
    let now = 1_000_000;
    const { ask, engine, sessions } = await openShells(backEnd, {
      clock: () => now,
      pageWaitMs: 60_000,
    });

    // Asked for: its evaluation waits behind its page, which renders not yet.
    await expect(ask('/hubs/p1', { session: sessions.alice })).resolves.toStrictEqual(PASS);

    // Nobody asked for it since: let go of as it is asked for again, and kept anew.
    now += PAST_RETENTION_MS;

    await expect(ask('/hubs/p1', { session: sessions.alice })).resolves.toStrictEqual(PASS);

    // Its page renders: the work behind both navigations runs, of the view its key holds now.
    await hubPage(engine, sessions.alice);
    await quiet();

    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
  });

  it('evaluates a view behind a navigation after the navigation’s page, not ahead of it', async () => {
    const { ask, engine, sessions } = await openShells(backEnd, { pageWaitMs: 60_000 });
    onTestFinished(() => {
      DELAYS.contents = 0;
    });
    DELAYS.contents = SLOW.step;
    const before = (await engine.stats()).shellEvaluations;

    await expect(ask('/hubs/p1', { session: sessions.alice })).resolves.toStrictEqual(PASS);

    // The page asks a moment on, as the edge reaches the route's Function: rendered at once.
    await new Promise((resolve) => {
      setTimeout(resolve, HOP_MS);
    });
    await engine.renderShared(sessions.alice, {
      build: BUILD,
      props: { projectId: 'p1' },
      route: '/hubs/[projectId]',
    });

    await expect(engine.stats()).resolves.toMatchObject({ shellEvaluations: before });

    await new Promise((resolve) => {
      setTimeout(resolve, SLOW.settled);
    });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
  });

  it('decides nothing of a navigation whose visitor left as it waited its turn', async () => {
    const { ask, engine, sessions } = await openShells(backEnd);
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    DELAYS.gate = SLOW.settled;
    const before = await engine.stats();
    let left = false;

    const held = ask('/hubs/p1', { session: sessions.alice });
    const gone = ask('/hubs/p1', { alive: () => !left, session: sessions.bob });
    left = true;
    await held;

    await expect(gone).resolves.toMatchObject({ kind: 'respond', status: 503 });

    const after = await engine.stats();

    expect(after.shellDecisions - before.shellDecisions).toBe(1);
  });

  it('keeps a deployment’s shell where its page refuses to be captured for another', async () => {
    let now = 1_000_000;
    let captures = 0;
    const { ask, sessions } = await openShells(backEnd, {
      clock: () => now,
      site: (own) => {
        const capture = captureOf(own);
        return async (path, headers, signal) => {
          captures += 1;
          // The next deployment's page, a moment after it went live: its render answered 5xx.
          return captures > 1
            ? new Response('the render of the page answered 500', { status: 422 })
            : capture(path, headers, signal);
        };
      },
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    now += PAST_DEPLOYMENT_HOLD_MS;

    await expect(
      ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice }),
    ).resolves.toStrictEqual(PASS);

    await quiet();

    expect(captures).toBe(2);

    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
  });
});

describe.each(SHELL_BACK_ENDS)('a shell made behind a navigation, of $name', (backEnd) => {
  it('is made again for another deployment after the navigation’s page, not ahead of it', async () => {
    let now = 1_000_000;
    const { ask, asked, engine, sessions } = await openShells(backEnd, {
      clock: () => now,
      pageWaitMs: 60_000,
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await hubPage(engine, sessions.alice);
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const made = asked.length;
    now += PAST_DEPLOYMENT_HOLD_MS;

    await expect(
      ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice }),
    ).resolves.toStrictEqual(PASS);

    await quiet();

    expect(asked).toHaveLength(made);

    await hubPage(engine, sessions.alice);
    await quiet();

    expect(asked).toHaveLength(made + 1);
  });

  it('counts a shell made again for another deployment kept, each capture decided', async () => {
    let now = 1_000_000;
    const { ask, engine, sessions } = await openShells(backEnd, { clock: () => now });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    now += PAST_DEPLOYMENT_HOLD_MS;

    await ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice });
    await quiet();
    const stats = await engine.stats();

    expect(stats).toMatchObject({ shellCaptures: 2, shellKept: 1, shellPublished: 1 });
    expect(stats.shellCaptures).toBe(stats.shellPublished + stats.shellDiscarded + stats.shellKept);
  });

  it('counts no shell kept that the store failed to keep', async () => {
    let now = 1_000_000;
    const { ask, engine, sessions } = await openShells(backEnd, { clock: () => now });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    now += PAST_DEPLOYMENT_HOLD_MS;
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {
      // The store's fault, reported as the jobs report one.
    });
    vi.spyOn(SharedStore.prototype, 'putArtifact').mockImplementationOnce(() => {
      throw new Error('the disk is full');
    });

    await ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice });
    await quiet();

    await expect(engine.stats()).resolves.toMatchObject({
      shellCaptures: 2,
      shellKept: 0,
      shellPublished: 1,
    });
    expect(reported).toHaveBeenCalledWith(expect.stringContaining('the disk is full'));
  });

  it('is held back once its making for another deployment was given up, twice as long each time', async () => {
    let now = 1_000_000;
    let failing = false;
    const { ask, asked, sessions } = await openShells(backEnd, {
      clock: () => now,
      ...failingWhile(() => failing),
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    failing = true;
    now += PAST_DEPLOYMENT_HOLD_MS;
    const made = asked.length;
    const navigate = async (): Promise<void> => {
      await ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice });
      await quiet();
    };

    await navigate();
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS);
    });
    await quiet();
    await navigate();

    expect(asked).toHaveLength(made + ATTEMPTS);

    now += PAST_FIRST_HOLD_MS;
    await navigate();
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + 2 * ATTEMPTS);
    });
    await quiet();
    now += PAST_FIRST_HOLD_MS;
    await navigate();

    expect(asked).toHaveLength(made + 2 * ATTEMPTS);

    now += PAST_SECOND_HOLD_MS;
    await navigate();

    expect(asked.length).toBeGreaterThan(made + 2 * ATTEMPTS);
  });

  it('is held back once the making of its generation was given up, behind navigations', async () => {
    let now = 1_000_000;
    let failing = false;
    const { ask, asked, operate, sessions } = await openShells(backEnd, {
      clock: () => now,
      ...failingWhile(() => failing),
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    failing = true;
    const made = asked.length;

    // The commit's own making of the generation it leaves pending: given up after its attempts.
    await operate('setTitle', 'p1', 'Renamed');
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS);
    });
    await quiet();
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();

    expect(asked).toHaveLength(made + ATTEMPTS);

    now += PAST_FIRST_HOLD_MS;
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();

    expect(asked.length).toBeGreaterThan(made + ATTEMPTS);
  });

  it('is made once its hold is past where a page follows it, its retry fired while it was held', async () => {
    let now = 1_000_000;
    let failing = false;
    let token: string | undefined;
    const { ask, asked, engine, operate, sessions } = await openShells(backEnd, {
      clock: () => now,
      site: (own) => {
        const capture = captureOf(own, (view) => {
          token = view.token;
        });
        return async (path, headers, signal) => {
          return failing
            ? new Response('the render of the page failed', { status: 500 })
            : capture(path, headers, signal);
        };
      },
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    // A page of the shell follows its view, with the token its capture rendered it of.
    await follow(engine, token ?? '');
    failing = true;
    const made = asked.length;

    // The commit's making of the generation it leaves pending: given up after its attempts, and the
    // view tried again behind a backoff — which fires while the clock says the making is held.
    await operate('setTitle', 'p1', 'Renamed');
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS);
    });
    await pause(PAST_FIRST_RETRY_MS);

    expect(asked).toHaveLength(made + ATTEMPTS);

    // Past the hold, with nobody asking: the retry the held making armed makes it.
    failing = false;
    now += PAST_FIRST_HOLD_MS;
    await vi.waitFor(
      () => {
        expect(asked.length).toBeGreaterThan(made + ATTEMPTS);
      },
      { timeout: PAST_FIRST_RETRY_MS * 2 },
    );
  });

  it('is asked for behind a navigation after its page’s answer, not before it', async () => {
    let now = 1_000_000;
    const { ask, asked, engine, sessions } = await openShells(backEnd, {
      clock: () => now,
      pageWaitMs: 60_000,
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await hubPage(engine, sessions.alice);
    await quiet();
    const made = asked.length;
    now += PAST_DEPLOYMENT_HOLD_MS;
    await ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice });

    await hubPage(engine, sessions.alice);

    expect(asked).toHaveLength(made);

    await quiet();

    expect(asked).toHaveLength(made + 1);
  });

  it('is made again for another deployment once its hold is past where a page follows it, nobody navigating', async () => {
    let now = 1_000_000;
    let failing = false;
    let token: string | undefined;
    const { ask, asked, engine, sessions } = await openShells(backEnd, {
      clock: () => now,
      site: (own) => {
        const capture = captureOf(own, (view) => {
          token = view.token;
        });
        return async (path, headers, signal) => {
          return failing
            ? new Response('the render of the page failed', { status: 500 })
            : capture(path, headers, signal);
        };
      },
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    // A page of the shell follows its view, with the token its capture rendered it of.
    await follow(engine, token ?? '');
    failing = true;
    now += PAST_DEPLOYMENT_HOLD_MS;
    const made = asked.length;

    // A navigation of another deployment: the shell made again behind it, given up after its attempts.
    await ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice });
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS);
    });

    // Past the hold, with nobody asking: the retry makes it again.
    failing = false;
    now += PAST_FIRST_HOLD_MS;
    await vi.waitFor(
      () => {
        expect(asked.length).toBeGreaterThan(made + ATTEMPTS);
      },
      { timeout: PAST_FIRST_RETRY_MS * 2 },
    );
  });

  it('is not made again behind a navigation where its making published it meanwhile', async () => {
    let blocked = false;
    const held = Promise.withResolvers<undefined>();
    const { ask, asked, engine, operate, sessions } = await openShells(backEnd, {
      pageWaitMs: 60_000,
      site: (own) => {
        const capture = captureOf(own);
        return async (path, headers, signal) => {
          if (blocked) {
            await held.promise;
          }
          return capture(path, headers, signal);
        };
      },
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await hubPage(engine, sessions.alice);
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const made = asked.length;
    blocked = true;
    // A commit's own making of its generation, held at the Function as a navigation comes.
    await operate('setTitle', 'p1', 'Renamed');
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + 1);
    });

    await expect(ask('/hubs/p1', { session: sessions.alice })).resolves.toStrictEqual(PASS);

    blocked = false;
    held.resolve(undefined);
    await quiet();
    await hubPage(engine, sessions.alice);

    await quiet();

    expect(asked).toHaveLength(made + 1);
  });

  it('is made at once of a generation evaluated again though a shell made again was refused', async () => {
    let now = 1_000_000;
    let captures = 0;
    const { ask, sessions } = await openShells(backEnd, {
      clock: () => now,
      site: (own) => {
        const capture = captureOf(own);
        return async (path, headers, signal) => {
          captures += 1;
          return captures === 2
            ? new Response('the render of the page answered 500', { status: 422 })
            : capture(path, headers, signal);
        };
      },
    });
    const path = '/launches/p1/hub';
    onTestFinished(() => {
      LAUNCH.open = false;
      ASIDES.text = '';
    });
    await ask(path, { session: sessions.alice });
    await quiet();
    shellOf(await ask(path, { session: sessions.alice }));
    now += PAST_DEPLOYMENT_HOLD_MS;
    await ask(path, { deployment: 'dpl_next', session: sessions.alice });
    await quiet();
    LAUNCH.open = true;
    // What no commit announces changes the contents as well.
    ASIDES.text = 'launched';

    await expect(ask(path)).resolves.toStrictEqual(PASS);

    await quiet();

    expect(shellOf(await ask(path)).html).toContain('launched');
  });

  it('is held back as the first in a row once one was made since one was given up', async () => {
    let now = 1_000_000;
    let failing = false;
    const { ask, asked, sessions } = await openShells(backEnd, {
      clock: () => now,
      ...failingWhile(() => failing),
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const made = asked.length;
    // Made again for one deployment: given up, then made.
    failing = true;
    now += PAST_DEPLOYMENT_HOLD_MS;
    await ask('/hubs/p1', { deployment: 'dpl_b', session: sessions.alice });
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS);
    });
    await quiet();
    failing = false;
    now += PAST_FIRST_HOLD_MS;
    await ask('/hubs/p1', { deployment: 'dpl_b', session: sessions.alice });
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS + 1);
    });
    await quiet();
    // Made again for another: given up, and held back a second, not two.
    failing = true;
    now += PAST_DEPLOYMENT_HOLD_MS;
    await ask('/hubs/p1', { deployment: 'dpl_c', session: sessions.alice });
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + 2 * ATTEMPTS + 1);
    });
    await quiet();
    now += PAST_FIRST_HOLD_MS;
    await ask('/hubs/p1', { deployment: 'dpl_c', session: sessions.alice });
    await quiet();

    expect(asked.length).toBeGreaterThan(made + 2 * ATTEMPTS + 1);
  });

  it('is made again behind a navigation once the clock went back past a making given up', async () => {
    let now = 1_000_000;
    let failing = false;
    const { ask, asked, operate, sessions } = await openShells(backEnd, {
      clock: () => now,
      ...failingWhile(() => failing),
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    failing = true;
    const made = asked.length;
    await operate('setTitle', 'p1', 'Renamed');
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS);
    });
    await quiet();
    // The clock gone back an hour: the while counts as gone by.
    now -= PAST_HOUR_MS;

    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();

    expect(asked.length).toBeGreaterThan(made + ATTEMPTS);
  });

  it('is held back once given up though a commit kept its generation since', async () => {
    let now = 1_000_000;
    let failing = false;
    const { ask, asked, operate, sessions } = await openShells(backEnd, {
      clock: () => now,
      ...failingWhile(() => failing),
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    failing = true;
    now += PAST_DEPLOYMENT_HOLD_MS;
    const made = asked.length;
    await ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice });
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS);
    });
    await quiet();
    // A commit of what the shell read but shows nothing of: evaluated again, the same generation.
    await operate('setNote', 'p1', 'changed');
    await quiet();

    await ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice });
    await quiet();

    expect(asked).toHaveLength(made + ATTEMPTS);
  });

  it('is held back once given up though a commit kept its generation pending since', async () => {
    const now = 1_000_000;
    let failing = false;
    const { ask, asked, operate, sessions } = await openShells(backEnd, {
      clock: () => now,
      ...failingWhile(() => failing),
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    failing = true;
    const made = asked.length;
    await operate('setTitle', 'p1', 'Renamed');
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS);
    });
    await quiet();

    // A commit of what the pending generation read but shows nothing of: the same generation.
    await operate('setNote', 'p1', 'changed');
    await quiet();

    expect(asked).toHaveLength(made + ATTEMPTS);
  });

  it('is held back once given up though an evaluation that faulted since found it again', async () => {
    const now = 1_000_000;
    let failing = false;
    const { ask, asked, operate, sessions } = await openShells(backEnd, {
      clock: () => now,
      ...failingWhile(() => failing),
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    failing = true;
    const made = asked.length;
    await operate('setTitle', 'p1', 'Renamed');
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS);
    });
    await quiet();
    onTestFinished(() => {
      FAULTS.contents = 0;
    });
    // A commit whose evaluation faults: the view revoked, and evaluated again behind a navigation.
    FAULTS.contents = 1;
    await operate('setNote', 'p1', 'changed');
    await quiet();

    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();

    expect(asked).toHaveLength(made + ATTEMPTS);
  });

  it('is held back once given up behind a navigation that found its view changed', async () => {
    let failing = false;
    const { ask, asked, engine, operate, sessions } = await openShells(backEnd, {
      pageWaitMs: 60_000,
      ...failingWhile(() => failing),
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await hubPage(engine, sessions.alice);
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    failing = true;
    const made = asked.length;
    // A navigation as a commit lands: the view evaluated behind it, after its page.
    await operate('setTitle', 'p1', 'Renamed');
    await ask('/hubs/p1', { session: sessions.alice });
    await vi.waitFor(() => {
      expect(asked).toHaveLength(made + ATTEMPTS);
    });
    await quiet();

    await hubPage(engine, sessions.alice);
    await quiet();

    expect(asked).toHaveLength(made + ATTEMPTS);
  });

  it('is made again for another deployment once the clock went back past its shell’s making', async () => {
    let now = 1_000_000;
    const { ask, asked, sessions } = await openShells(backEnd, { clock: () => now });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const made = asked.length;
    // The clock gone back an hour: the shell made a moment ago no more.
    now -= PAST_HOUR_MS;

    await ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice });
    await quiet();

    expect(asked).toHaveLength(made + 1);
  });

  it('is made again for another deployment once the clock went back past its refusal', async () => {
    let now = 1_000_000;
    let captures = 0;
    const { ask, sessions } = await openShells(backEnd, {
      clock: () => now,
      site: (own) => {
        const capture = captureOf(own);
        return async (path, headers, signal) => {
          captures += 1;
          return captures === 2
            ? new Response('the render of the page answered 500', { status: 422 })
            : capture(path, headers, signal);
        };
      },
    });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    now += PAST_DEPLOYMENT_HOLD_MS;
    await ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice });
    await quiet();
    // The clock gone back an hour: the minute the refusal holds the view back counts as gone by.
    now -= PAST_HOUR_MS;

    await ask('/hubs/p1', { deployment: 'dpl_next', session: sessions.alice });
    await quiet();

    expect(captures).toBe(3);
  });
});

describe.each(SHELL_BACK_ENDS)('a shell’s resume, of $name', (backEnd) => {
  it('renders the parts for the visitor alone, in the frame of the visitor’s session', async () => {
    const { ask, resume, sessions } = await openShells(backEnd);
    await ask('/teams/p1/hub', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/teams/p1/hub', { session: sessions.alice }));

    const answer = await resume(shell, '/teams/p1/hub', sessions.alice);
    const text = JSON.stringify(answer);

    expect(answer).toMatchObject({ kind: 'parts' });
    expect(text).toContain('ALICE_NOTE');
    expect(text).not.toContain('BOB_NOTE');
    expect(answer).toMatchObject({
      frame: { shell: expect.any(String) as unknown },
      parts: expect.any(Object) as unknown,
    });
    expect(answer).not.toMatchObject({ frame: { subscription: '' } });
    expect(answer).not.toMatchObject({ frame: { deferred: true } });
  });

  it('renders an anonymous visitor’s parts of the public hub', async () => {
    const { ask, resume } = await openShells(backEnd);
    await ask('/hubs/p1');
    await quiet();
    const shell = shellOf(await ask('/hubs/p1'));

    const answer = await resume(shell, '/hubs/p1', null);

    expect(answer).toMatchObject({ kind: 'parts' });
    expect(JSON.stringify(answer)).toContain('signed out');
  });

  it('denies another session’s resume, and refuses a token of another root', async () => {
    const { ask, resume, sessions } = await openShells(backEnd);
    await ask('/teams/p1/hub', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/teams/p1/hub', { session: sessions.alice }));

    await expect(resume(shell, '/teams/p1/hub', sessions.bob)).resolves.toStrictEqual({
      kind: 'denied',
    });
    await expect(resume(shell, '/hubs/p1', sessions.alice)).rejects.toMatchObject({
      code: 'NOT_A_SHELL',
    });
    await expect(
      resume({ ...shell, resume: `${shell.resume}x` }, '/teams/p1/hub', sessions.alice),
    ).rejects.toMatchObject({ code: 'NOT_A_SHELL' });
  });

  it('denies a member removed since the gate answered', async () => {
    const { ask, operate, resume, sessions } = await openShells(backEnd);
    await ask('/teams/p1/hub', { session: sessions.bob });
    await quiet();
    const shell = shellOf(await ask('/teams/p1/hub', { session: sessions.bob }));

    await operate('leave', backEnd.members.bob);

    await expect(resume(shell, '/teams/p1/hub', sessions.bob)).resolves.toStrictEqual({
      kind: 'denied',
    });
    await expect(ask('/teams/p1/hub', { session: sessions.bob })).resolves.toStrictEqual(PASS);
    await expect(ask('/teams/p1/hub', { session: sessions.alice })).resolves.toMatchObject({
      kind: 'shell',
    });
  });

  it('makes another generation of a shell whose style is its members in another order alone', async () => {
    onTestFinished(() => {
      STYLED.style = undefined;
    });
    STYLED.style = { margin: 0, marginLeft: 8 };
    const { ask, operate, resume, sessions } = await openShells(backEnd);
    await ask('/teams/p1/hub', { session: sessions.alice });
    await quiet();
    const first = shellOf(await ask('/teams/p1/hub', { session: sessions.alice }));

    // The same members in another order, which the browser applies so: another rendering.
    STYLED.style = { marginLeft: 8, margin: 0 };
    await operate('setNote', 'p1', 'changed');

    await expect(resume(first, '/teams/p1/hub', sessions.alice)).resolves.toStrictEqual({
      kind: 'moved',
    });
  });

  it('renders no part of a shell a commit moved past, and keeps one it left as it was', async () => {
    const { ask, operate, resume, sessions } = await openShells(backEnd);
    await ask('/teams/p1/hub', { session: sessions.alice });
    await quiet();
    const first = shellOf(await ask('/teams/p1/hub', { session: sessions.alice }));

    // What the board does not show: the same generation, read anew.
    await operate('setNote', 'p1', 'changed');

    await expect(resume(first, '/teams/p1/hub', sessions.alice)).resolves.toMatchObject({
      kind: 'parts',
    });

    // What it shows: another generation, which the old shell's resume renders no part of.
    await operate('setTitle', 'p1', '改名');

    await expect(resume(first, '/teams/p1/hub', sessions.alice)).resolves.toStrictEqual({
      kind: 'moved',
    });
  });
});

describe.each(SHELL_BACK_ENDS)('a shell’s resume, its host gone, of $name', (backEnd) => {
  it('renders no part for a visitor who left before its turn', async () => {
    const { ask, engine, resume, sessions } = await openShells(backEnd);
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    const before = await engine.stats();

    await expect(resume(shell, '/hubs/p1', sessions.alice, () => false)).resolves.toStrictEqual({
      kind: 'moved',
    });

    const after = await engine.stats();

    expect(after.authReads).toBe(before.authReads);
  });

  it('renders no part of a resume that waited its turn past what its host waits', async () => {
    let now = 1_000_000;
    const { ask, engine, resume, sessions } = await openShells(backEnd, { clock: () => now });
    await ask('/hubs/p1', { session: sessions.alice });
    await quiet();
    const shell = shellOf(await ask('/hubs/p1', { session: sessions.alice }));
    onTestFinished(() => {
      DELAYS.gate = 0;
    });
    DELAYS.gate = SLOW.settled;
    const before = await engine.stats();

    const held = ask('/hubs/p1', { session: sessions.bob });
    // The navigation's turn taken first: the resume waits behind it.
    await new Promise((resolve) => {
      setTimeout(resolve, HOP_MS);
    });
    const resumed = resume(shell, '/hubs/p1', sessions.alice);
    await new Promise((resolve) => {
      setTimeout(resolve, SLOW.step);
    });
    now += PAST_RESUME_WAIT_MS;
    await held;

    await expect(resumed).resolves.toStrictEqual({ kind: 'moved' });

    const after = await engine.stats();

    expect(after.shellDecisions - before.shellDecisions).toBe(1);
    expect(after.shellMoved - before.shellMoved).toBe(1);
  });
});

describe.each(SHELL_BACK_ENDS)('a shell made behind a commit, of $name', (backEnd) => {
  it('is made again with nobody asking, and answered at once after', async () => {
    const { ask, asked, engine, operate } = await openShells(backEnd);
    await ask('/hubs/p1');
    await quiet();
    shellOf(await ask('/hubs/p1'));

    await operate('addTodo', 'p1', '追加');
    await quiet();
    const before = await engine.stats();
    const shell = shellOf(await ask('/hubs/p1'));

    expect(asked).toStrictEqual(['/hubs/p1', '/hubs/p1']);
    expect(shell.seq).toBe(2);
    expect(shell.html).toContain('追加');
    await expect(engine.stats()).resolves.toMatchObject({
      shellEvaluations: before.shellEvaluations,
    });
  });

  it('is kept where a commit left its output as it was, evaluated again', async () => {
    const { ask, engine, operate } = await openShells(backEnd);
    await ask('/hubs/p1');
    await quiet();
    const first = shellOf(await ask('/hubs/p1'));
    const before = await engine.stats();

    // What the board reads and does not show.
    await operate('setNote', 'p1', 'changed');
    await quiet();
    const after = await engine.stats();

    expect(after.shellEvaluations - before.shellEvaluations).toBe(1);
    expect(after.shellEvaluationsKept - before.shellEvaluationsKept).toBe(1);
    expect(after.shellCaptures).toBe(before.shellCaptures);
    expect(shellOf(await ask('/hubs/p1')).seq).toBe(first.seq);
  });

  it('is made of no project a commit did not change', async () => {
    const { ask, asked, operate } = await openShells(backEnd);
    await ask('/hubs/p1');
    await quiet();

    await operate('addTodo', 'p2', 'elsewhere');
    await quiet();

    expect(asked).toStrictEqual(['/hubs/p1']);
    await expect(ask('/hubs/p1')).resolves.toMatchObject({ kind: 'shell' });
  });

  it('answers a dirty shell’s visitor with the page, never the shell a commit changed', async () => {
    const { ask, operate } = await openShells(backEnd, {
      site: (engine) => {
        let captures = 0;
        return async (path, headers, signal) => {
          captures += 1;
          // The second capture never answers: the shell stays the one before the commit.
          if (captures > 1) {
            await new Promise((resolve) => {
              signal?.addEventListener('abort', resolve);
            });
          }
          return captureOf(engine)(path, headers, signal);
        };
      },
    });
    await ask('/hubs/p1');
    await quiet();
    const first = shellOf(await ask('/hubs/p1'));

    await operate('setTitle', 'p1', '改名');

    await expect(ask('/hubs/p1')).resolves.toStrictEqual(PASS);
    expect(first.html).toContain('開発');
  });
});
