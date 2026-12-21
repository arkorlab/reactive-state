import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { ASSERTED_SESSION_HEADER } from '../src/asserted.ts';
import { Database } from '../src/authority/database.ts';
import { HOLD, Holds } from '../src/authority/holds.ts';
import { createAuthorityServer } from '../src/authority/index.ts';
import type { EngineOptions, Stats } from '../src/authority/model.ts';
import { nodeSql } from '../src/authority/node-sql.ts';
import { PUMP } from '../src/authority/personal-jobs.ts';
import { backgroundSession } from '../src/authority/personal-viewer.ts';
import { Sessions } from '../src/authority/sessions.ts';
import { nextTurn } from '../src/authority/turns.ts';
import { INTERNAL_HEADER } from '../src/program.ts';
import { clientOf } from './support/frames.ts';
import {
  asserted,
  BUILD,
  counted,
  flaky,
  gate,
  gated,
  guarded,
  ManualTimers,
  moduleState,
  note,
  numbered,
  openedOf,
  pair,
  refusing,
  shifting,
  shown,
  sited,
  START,
  tallied,
  tally,
  unnoted,
} from './support/personal-views.ts';

/**
 * The pump of personal views (`personal-jobs.ts`, `personal-render.ts`): a view a commit made dirty
 * is evaluated again behind it, with no request, and the next kept render evaluates nothing — 10 ms
 * after the first mark of a user seen within five minutes, 2 s after it otherwise, one evaluation
 * for a burst of marks; never while a call waits in the queue, one view a turn, so that no call
 * waits for more than one evaluation; as the user with no live session, whose guards and code run
 * as for a request — a view the user may see no more kept forbidden — and which no request can
 * present; keeping no rendering of the memo's and moving no use of the view's. An event stream's
 * render of a watched root is taken as the view. A view used 20 s or more after its evaluation is
 * answered at once and checked once behind the answer; none is answered 30 s or more after it,
 * which the render that asks evaluates in its turn — counted where its check was not done. A fault
 * backs off and lets
 * the view go at the third, a refusal at once. The uses are written at most hourly; a view unused
 * for seven days goes. A new build evaluates the last one's 500 views used last under its own keys.
 * Nothing is scheduled where nothing is due, and closing waits for a turn under way.
 */

const NOTE_A = { id: 'a' };
const NOTE_B = { id: 'b' };
const HOUR = 3_600_000;
const DAY = 86_400_000;
/** The pump's period: the least from one evaluation's start to the next. */
const PERIOD_MS = 50;

/** A file for an authority's database, removed as the test ends. */
async function databaseFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'personal-views-pump-'));
  onTestFinished(async () => {
    await rm(directory, { force: true, recursive: true });
  });
  return path.join(directory, 'authority.sqlite');
}

/** What the rows of `filename` say of Alice's views: when each was used last, and its status. */
function rowsOf(filename: string): readonly unknown[] {
  const raw = new DatabaseSync(filename, { readOnly: true });
  const rows = raw
    .prepare("SELECT observed, status FROM personal_views WHERE user = 'alice' ORDER BY key")
    .all()
    .map((row) => ({ ...row }));
  raw.close();
  return rows;
}

/** How many times `component` was evaluated between `before` and `after`. */
function evaluated(before: Stats, after: Stats, component: string): number {
  return (
    (after.evaluationsByComponent[component] ?? 0) - (before.evaluationsByComponent[component] ?? 0)
  );
}

/** Opens the gate as the test ends, whatever it left closed. */
function gateOpenedAtEnd(): number {
  onTestFinished(() => {
    gate.open();
  });
  return gate.reached;
}

/** Keeps what the authority tells of a render's fault out of the test's output. */
/** Settles with `'queued'` after `ms`: what a render that waits in the queue loses a race to. */
async function queuedAfter(ms: number): Promise<'queued'> {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve('queued');
    }, ms);
  });
}

function quietLog(): void {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {
    /* The test asserts the fault by what is counted. */
  });
  onTestFinished(() => {
    errors.mockRestore();
  });
}

describe('the pump of personal views, behind a commit', () => {
  it('evaluates a view a commit made dirty with no request, so that the next kept render evaluates nothing', async () => {
    const { elapse, kept, operate, stats, timers } = await openedOf();
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    await operate(alice, 'write', 'a', 'A2');
    const marked = await stats();
    const due = timers.delays();

    await elapse(10);
    const pumped = await stats();
    const answered = await kept(alice, note, NOTE_A);
    const after = await stats();

    // The debounce of a user seen of late: Alice's own operation is a contact of hers.
    expect(due).toStrictEqual([10]);
    expect(counted(marked, pumped, ['evaluations', 'personalPumped', 'renders'])).toStrictEqual({
      evaluations: 1,
      personalPumped: 1,
      renders: 1,
    });
    expect(counted(pumped, after, ['evaluations', 'personalAnswers', 'renders'])).toStrictEqual({
      evaluations: 0,
      personalAnswers: 1,
      renders: 0,
    });
    expect(shown(answered)).toContain('alice: A2');
    expect(timers.delays()).toStrictEqual([]);
  });

  it('evaluates three marks of a user seen of late once, 10 ms after the first', async () => {
    const { elapse, kept, operate, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    await operate(alice, 'write', 'a', 'A2');
    await elapse(4);
    await operate(alice, 'write', 'a', 'A3');
    await elapse(4);
    await operate(alice, 'write', 'a', 'A4');
    const before = await stats();

    await elapse(1);
    const between = await stats();
    await elapse(1);
    const after = await stats();
    const answered = await kept(alice, note, NOTE_A);

    expect(counted(before, between, ['personalPumped'])).toStrictEqual({ personalPumped: 0 });
    expect(counted(between, after, ['personalPumped'])).toStrictEqual({ personalPumped: 1 });
    expect(shown(answered)).toContain('alice: A4');
    expect(counted(after, await stats(), ['evaluations'])).toStrictEqual({ evaluations: 0 });
  });

  it('waits 10 ms after the first mark of a user seen a minute ago, as of one seen now (pin)', async () => {
    const { advance, kept, operate, timers } = await openedOf();
    await kept(asserted(), note, NOTE_A);
    advance(60_000);

    await operate(asserted('bob'), 'write', 'a', 'A2');

    expect(timers.delays()).toStrictEqual([10]);
  });

  it('waits 30 s after the first mark of a user last seen five minutes to an hour ago, later marks putting nothing off', async () => {
    const { advance, elapse, kept, operate, stats, timers } = await openedOf();
    const alice = asserted();
    const bob = asserted('bob');
    await kept(alice, note, NOTE_A);
    advance(300_000);
    await operate(bob, 'write', 'a', 'A2');
    const first = timers.delays();
    await elapse(1000);
    await operate(bob, 'write', 'a', 'A3');
    const later = timers.delays();
    const before = await stats();

    await elapse(28_999);
    const between = await stats();
    await elapse(1);
    const after = await stats();
    const answered = await kept(alice, note, NOTE_A);

    expect({ first, later }).toStrictEqual({ first: [30_000], later: [29_000] });
    expect(counted(before, between, ['personalPumped'])).toStrictEqual({ personalPumped: 0 });
    expect(counted(between, after, ['personalPumped'])).toStrictEqual({ personalPumped: 1 });
    expect(shown(answered)).toContain('alice: A3');
  });

  it('evaluates three commits a minute apart once, five minutes after the first, of a user last seen two hours ago', async () => {
    const { advance, elapse, kept, operate, stats, timers } = await openedOf();
    const alice = asserted('alice', 'k-alice', START + DAY);
    const bob = asserted('bob', 'k-bob', START + DAY);
    await kept(alice, note, NOTE_A);
    advance(2 * HOUR);
    await operate(bob, 'write', 'a', 'A2');
    const first = timers.delays();
    await elapse(60_000);
    await operate(bob, 'write', 'a', 'A3');
    await elapse(60_000);
    await operate(bob, 'write', 'a', 'A4');
    const before = await stats();

    await elapse(179_999);
    const between = await stats();
    await elapse(1);
    const after = await stats();
    const answered = await kept(alice, note, NOTE_A);

    expect(first).toStrictEqual([300_000]);
    expect(counted(before, between, ['personalPumped'])).toStrictEqual({ personalPumped: 0 });
    expect(counted(between, after, ['personalPumped'])).toStrictEqual({ personalPumped: 1 });
    expect(shown(answered)).toContain('alice: A4');
    expect(counted(after, await stats(), ['evaluations'])).toStrictEqual({ evaluations: 0 });
  });

  it('has a user who comes back two minutes into the wait evaluate the view asked for, and the others 2 s on', async () => {
    const { advance, elapse, kept, operate, stats, timers } = await openedOf();
    const alice = asserted('alice', 'k-alice', START + DAY);
    const bob = asserted('bob', 'k-bob', START + DAY);
    await kept(alice, note, NOTE_A);
    await kept(alice, note, NOTE_B);
    advance(2 * HOUR);
    await operate(bob, 'write', 'a', 'A2');
    await operate(bob, 'write', 'b', 'B2');
    await elapse(120_000);
    const before = await stats();

    const asked = await kept(asserted('alice', 'k-alice-back', START + DAY), note, NOTE_A);
    const back = await stats();
    const due = timers.delays();
    await elapse(2000);
    const after = await stats();

    expect(shown(asked)).toContain('alice: A2');
    expect(counted(before, back, ['personalAnswers', 'personalPumped', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      personalPumped: 0,
      renders: 1,
    });
    expect(due).toStrictEqual([2000]);
    expect(counted(back, after, ['personalPumped'])).toStrictEqual({ personalPumped: 1 });
  });
});

describe('the pump of personal views, and the calls of the queue', () => {
  it('evaluates nothing while a call waits in the queue, then one view a turn', async () => {
    const reached = gateOpenedAtEnd();
    const holds = new Holds();
    const { elapse, engine, fresh, kept, operate, timers } = await openedOf({
      [HOLD]: holds.at,
    } as Partial<EngineOptions>);
    const alice = asserted();
    await kept(alice, gated, { id: 'x' });
    await kept(alice, gated, { id: 'y' });
    await operate(alice, 'write', 'g', 'G2');
    const marked = gate.reached;
    holds.hold('outer');
    const holding = engine.render(alice, {
      build: BUILD,
      component: note.component,
      defer: true,
      props: NOTE_B,
    });
    await holds.reached('outer');
    const queued = fresh(alice, numbered, { n: 1 });

    // Due, but a call waits: asked again 25 ms on, then 50.
    await elapse(10);
    await elapse(25);
    const waiting = { evaluated: gate.reached - marked, next: timers.delays() };
    holds.release('outer');
    await holding;
    await queued;
    await elapse(50);
    const one = { evaluated: gate.reached - marked, next: timers.delays() };
    await elapse(50);
    const two = gate.reached - marked;

    expect(marked).toBe(reached + 2);
    expect(waiting).toStrictEqual({ evaluated: 0, next: [50] });
    // One a turn, the next no sooner than 50 ms after it began.
    expect(one).toStrictEqual({ evaluated: 1, next: [50] });
    expect(two).toBe(2);
  });

  it('lets a call that came behind its turn go first, asking again at the start of its turn', async () => {
    gateOpenedAtEnd();
    const holds = new Holds();
    const { elapse, engine, fresh, kept, operate } = await openedOf({
      [HOLD]: holds.at,
    } as Partial<EngineOptions>);
    const alice = asserted();
    await kept(alice, gated);
    await operate(alice, 'write', 'g', 'G2');
    const marked = gate.reached;
    holds.hold('outer');
    const holding = engine.render(alice, {
      build: BUILD,
      component: note.component,
      defer: true,
      props: NOTE_B,
    });
    await holds.reached('outer');
    // Nothing waits as it is due: its turn joins the queue, behind the render held.
    const turn = elapse(10);
    await nextTurn();
    const order: string[] = [];
    const call = (async () => {
      await fresh(alice, numbered, { n: 1 });
      order.push(`the call, after ${String(gate.reached - marked)}`);
    })();
    await nextTurn();
    holds.release('outer');
    await holding;
    await call;
    await turn;
    await elapse(25);

    expect(order).toStrictEqual(['the call, after 0']);
    expect(gate.reached - marked).toBe(1);
  });

  it('has a call that comes as it evaluates wait for that one evaluation alone', async () => {
    gateOpenedAtEnd();
    const { elapse, fresh, kept, operate } = await openedOf();
    const alice = asserted();
    await kept(alice, gated, { id: 'x' });
    await kept(alice, gated, { id: 'y' });
    await operate(alice, 'write', 'g', 'G2');
    const marked = gate.reached;
    gate.close();
    const turn = elapse(10);
    await vi.waitFor(() => {
      expect(gate.reached).toBe(marked + 1);
    });

    const order: string[] = [];
    const call = (async () => {
      await fresh(alice, numbered, { n: 1 });
      order.push(`the call, after ${String(gate.reached - marked)}`);
    })();
    await nextTurn();
    order.push('the gate opens');
    gate.open();
    await turn;
    await call;
    await elapse(50);

    expect(order).toStrictEqual(['the gate opens', 'the call, after 1']);
    expect(gate.reached - marked).toBe(2);
  });

  it('has no call wait for more than one evaluation in a burst of 200 views a commit made dirty', async () => {
    const { elapse, fresh, kept, operate, stats, timers } = await openedOf();
    const users = ['u1', 'u2', 'u3', 'u4'].map((user) => asserted(user));
    for (const user of users) {
      for (let n = 0; n < 50; n += 1) {
        await kept(user, tally, { n });
      }
    }
    const [first = asserted()] = users;
    await operate(first, 'write', 'a', 'A2');
    const marked = tallied.count;
    const waits: number[] = [];

    const calls = (async () => {
      for (let call = 0; call < 40; call += 1) {
        const before = tallied.count;
        await fresh(users[call % users.length], numbered, { n: call });
        waits.push(tallied.count - before);
      }
    })();
    const pumping = (async () => {
      for (let turn = 0; turn < 2000 && timers.delays().length > 0; turn += 1) {
        await elapse(25);
      }
    })();
    await Promise.all([calls, pumping]);
    const after = await stats();
    const answered = await kept(first, tally, { n: 7 });

    expect(waits).toHaveLength(40);
    expect(Math.max(...waits)).toBeLessThanOrEqual(1);
    expect({ evaluated: tallied.count - marked, pumped: after.personalPumped }).toStrictEqual({
      evaluated: 200,
      pumped: 200,
    });
    expect(shown(answered)).toContain('7: A2');
    expect(counted(after, await stats(), ['evaluations'])).toStrictEqual({ evaluations: 0 });
  });
});

describe('an event stream’s render of a kept view', () => {
  it('is taken as the view after a commit: one evaluation in all for a watched root', async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    // As the stream opens.
    await engine.watch(alice, first.frame.subscription);
    const before = await stats();

    await operate(alice, 'write', 'a', 'A2');
    // As the stream renders again on the commit, within microtasks of it: before the debounce.
    const watched = await engine.watch(alice, first.frame.subscription);
    await elapse(10);
    const answered = await kept(alice, note, NOTE_A);
    const after = await stats();

    expect(
      counted(before, after, ['personalAdopted', 'personalAnswers', 'personalPumped']),
    ).toStrictEqual({ personalAdopted: 1, personalAnswers: 1, personalPumped: 0 });
    expect(evaluated(before, after, note.component)).toBe(1);
    expect(shown(answered)).toContain('alice: A2');
    expect(answered.frame.digest).toBe(watched.digest);
  });

  it('is not taken of a page that shows a part otherwise than at first', async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, sited);
    const { instance = '' } = clientOf(first.tree, sited.component).part;
    const otherwise = await engine.view(alice, {
      subscription: first.frame.subscription,
      view: { [instance]: { d0: { choice: 'x' } } },
    });
    await operate(alice, 'write', 'a', 'A2');
    const before = await stats();

    await engine.watch(alice, otherwise.frame.subscription);
    const watched = await stats();
    await elapse(10);
    const after = await stats();

    expect(counted(before, watched, ['personalAdopted'])).toStrictEqual({ personalAdopted: 0 });
    expect(counted(watched, after, ['personalPumped'])).toStrictEqual({ personalPumped: 1 });
  });
});

describe('the user a view is evaluated as behind a commit', () => {
  it('is the user, though no session of the user’s lasts', async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted('alice', 'k-alice');
    await kept(alice, note, NOTE_A);
    await engine.endSession('k-alice');
    await operate(asserted('bob'), 'write', 'a', 'A2');

    await elapse(10);
    const pumped = await stats();
    const ended = await kept(alice, note, NOTE_A);
    const again = await kept(asserted('alice', 'k-alice-again'), note, NOTE_A);
    const after = await stats();

    expect(pumped.personalPumped).toBe(1);
    expect({ status: ended.status, tree: ended.tree }).toStrictEqual({
      status: 'unauthenticated',
      tree: null,
    });
    expect(counted(pumped, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(shown(again)).toContain('alice: A2');
  });

  it('runs the application’s own access code as the user: a view the user may see no more is kept forbidden, of no tree', async () => {
    const { elapse, kept, operate, stats } = await openedOf();
    const alice = asserted();
    await operate(alice, 'grant', 'alice');
    const granted = await kept(alice, guarded);
    await operate(alice, 'revoke', 'alice');

    await elapse(10);
    const pumped = await stats();
    const refused = await kept(alice, guarded);
    const after = await stats();

    expect(shown(granted)).toContain('granted to alice');
    expect(pumped.personalPumped).toBe(1);
    expect({ status: refused.status, tree: refused.tree }).toStrictEqual({
      status: 'forbidden',
      tree: null,
    });
    expect(counted(pumped, after, ['evaluations', 'personalAnswers', 'renders'])).toStrictEqual({
      evaluations: 0,
      personalAnswers: 1,
      renders: 0,
    });
  });

  it('answers no call, and commits nothing', async () => {
    const { elapse, engine, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const commits: number[] = [];
    engine.onCommit((event) => {
      commits.push(event.revision);
    });
    await kept(alice, note, NOTE_A);
    await operate(alice, 'write', 'a', 'A2');
    const revision = engine.revision();
    const before = await stats();

    await elapse(10);
    const after = await stats();

    expect({ commits: commits.length, revision: engine.revision() }).toStrictEqual({
      commits: 1,
      revision,
    });
    expect(
      counted(before, after, ['personalAnswers', 'personalPumped', 'personalRecorded']),
    ).toStrictEqual({ personalAnswers: 0, personalPumped: 1, personalRecorded: 0 });
  });

  it('is presented by no request: not in the engine, not over HTTP, not as an asserted session', async () => {
    const { engine, kept, stats } = await openedOf();
    const alice = asserted();
    const first = await kept(alice, note, NOTE_A);
    const background = backgroundSession('alice');
    const root = { build: BUILD, component: note.component, kept: true, props: NOTE_A };
    const presented: readonly unknown[] = [
      background,
      { ...background },
      { expires: alice.expires, id: '\0background', user: 'alice' },
      { expires: alice.expires, id: 'app.k-alice.alice', user: 'alice', userId: 'alice' },
      '\0background',
    ];
    const write = {
      args: [{ json: 'a' }, { json: 'forged' }],
      build: BUILD,
      module: 'notes',
      name: 'write',
    };

    for (const [index, session] of presented.entries()) {
      await expect(engine.render(session, root)).resolves.toMatchObject({
        status: 'unauthenticated',
        tree: null,
      });
      await expect(engine.watch(session, first.frame.subscription)).rejects.toMatchObject({
        status: 401,
      });
      await expect(
        engine.operate(session, { ...write, operationId: `op-forged-${String(index)}` }),
      ).rejects.toMatchObject({ status: 401 });
    }
    const token = 'test-token';
    const server = await createAuthorityServer({ engine, internalToken: token });
    onTestFinished(async () => {
      await server.close();
    });
    const over = [
      { expires: alice.expires, id: '\0background', user: 'alice' },
      { expires: alice.expires, id: '\0background', userId: 'alice' },
    ];
    const answers: unknown[] = [];
    for (const session of over) {
      const response = await fetch(`${server.url}/api/render`, {
        body: JSON.stringify({ root }),
        headers: {
          [ASSERTED_SESSION_HEADER]: Buffer.from(JSON.stringify(session)).toString('base64url'),
          'content-type': 'application/json',
          [INTERNAL_HEADER]: token,
        },
        method: 'POST',
      });
      answers.push(await response.json());
    }

    expect(answers).toMatchObject([
      { status: 'unauthenticated', tree: null },
      { status: 'unauthenticated', tree: null },
    ]);
    expect((await stats()).personalAnswers).toBe(0);
  });

  it('is let through by the object alone, never by what it holds', () => {
    const sql = nodeSql(':memory:');
    onTestFinished(() => {
      sql.close();
    });
    const sessions = new Sessions(new Database(sql), () => START, 'asserted');
    const background = backgroundSession('alice');

    expect(sessions.current(background)).toBe(background);
    expect(sessions.current({ ...background })).toBeUndefined();
    expect(sessions.resolve(background)).toBeUndefined();
  });
});

describe('what the pump’s evaluation leaves', () => {
  it('keeps no rendering of the memo’s, and moves no use of the view’s', async () => {
    const filename = await databaseFile();
    const { advance, elapse, engine, kept, operate, stats } = await openedOf({ filename });
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    advance(1000);
    // A use, which the answer writes nothing of.
    await kept(alice, note, NOTE_A);
    await operate(alice, 'write', 'a', 'A2');
    const before = await stats();

    await elapse(10);
    const after = await stats();
    await engine.close();

    expect(counted(before, after, ['personalPumped'])).toStrictEqual({ personalPumped: 1 });
    expect({ after: after.memoEntries, before: before.memoEntries }).toStrictEqual({
      after: 0,
      before: 0,
    });
    // Of Alice's last use, not of the pump's evaluation 10 ms after it.
    expect(rowsOf(filename)).toStrictEqual([{ observed: START + 1000, status: 'ready' }]);
  });

  it('keeps nothing of an evaluation an expiry came during, and evaluates the view again', async () => {
    const reached = gateOpenedAtEnd();
    const { elapse, engine, kept, operate, stats, timers } = await openedOf();
    const alice = asserted();
    await kept(alice, gated);
    await operate(alice, 'write', 'g', 'G2');
    gate.close();
    const turn = elapse(10);
    await vi.waitFor(() => {
      expect(gate.reached).toBe(reached + 2);
    });

    engine.expireKept({ user: 'alice' });
    gate.open();
    await turn;
    const expired = await stats();
    const again = timers.delays();
    await elapse(50);
    const pumped = await stats();
    const answered = await kept(alice, gated);
    const after = await stats();

    expect({ again, views: expired.personalViews }).toStrictEqual({ again: [50], views: 1 });
    expect(counted(expired, pumped, ['personalPumped'])).toStrictEqual({ personalPumped: 1 });
    expect(counted(pumped, after, ['evaluations', 'personalAnswers'])).toStrictEqual({
      evaluations: 0,
      personalAnswers: 1,
    });
    expect(shown(answered)).toContain('alice: G2');
  });
});

describe('a kept view in use, checked behind its answers', () => {
  it('asks for no check of a use 19 s after its evaluation', async () => {
    const { advance, kept, stats, timers } = await openedOf();
    const alice = asserted();
    await kept(alice, unnoted);
    advance(19_000);
    const before = await stats();

    await kept(alice, unnoted);
    const after = await stats();

    expect(counted(before, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(timers.delays()).toStrictEqual([]);
  });

  it('answers a use 21 s after it at once, checks it once behind, and answers the check’s evaluation 29 s on', async () => {
    const { advance, elapse, kept, stats, timers } = await openedOf();
    const alice = asserted();
    await kept(alice, unnoted);
    advance(21_000);
    const before = await stats();

    await kept(alice, unnoted);
    await kept(alice, unnoted);
    const answered = await stats();
    const due = timers.delays();
    await elapse(0);
    const checked = await stats();
    // 29 s after the check, 50 s after the first evaluation.
    advance(29_000);
    await kept(alice, unnoted);
    const after = await stats();

    expect(counted(before, answered, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 2,
      renders: 0,
    });
    expect(due).toStrictEqual([0]);
    expect(
      counted(answered, checked, ['personalPumped', 'personalUnannounced', 'personalVerified']),
    ).toStrictEqual({ personalPumped: 1, personalUnannounced: 0, personalVerified: 1 });
    expect(counted(checked, after, ['personalAnswers', 'personalPumped', 'renders'])).toStrictEqual(
      { personalAnswers: 1, personalPumped: 0, renders: 0 },
    );
  });

  it('answers a use 30 s after its evaluation, and one an hour after the check, at once, each checked behind', async () => {
    const { advance, elapse, kept, stats, timers } = await openedOf();
    const alice = asserted('alice', 'k-alice', START + DAY);
    await kept(alice, unnoted);
    advance(30_000);
    const before = await stats();

    await kept(alice, unnoted);
    const asked = await stats();
    const due = timers.delays();
    await elapse(0);
    const checked = await stats();
    advance(HOUR);
    await kept(alice, unnoted);
    const after = await stats();

    // Where a render past 30 s evaluated it, when an answer was bounded by thirty seconds.
    expect(
      counted(before, asked, ['personalAnswers', 'personalRecorded', 'renders']),
    ).toStrictEqual({ personalAnswers: 1, personalRecorded: 0, renders: 0 });
    expect({ due, verified: checked.personalVerified - asked.personalVerified }).toStrictEqual({
      due: [0],
      verified: 1,
    });
    expect(counted(checked, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(timers.delays()).toStrictEqual([0]);
  });

  it('answers a use where its check could not run yet, at once, and asks for no second check', async () => {
    const holds = new Holds();
    const { advance, elapse, engine, kept, stats, timers } = await openedOf({
      [HOLD]: holds.at,
    } as Partial<EngineOptions>);
    const alice = asserted();
    await kept(alice, unnoted);
    advance(21_000);
    await kept(alice, unnoted);
    const before = await stats();
    holds.hold('outer');
    // A render holds the queue: the check's turn joins it behind.
    const holding = engine.render(alice, {
      build: BUILD,
      component: note.component,
      defer: true,
      props: NOTE_B,
    });
    await holds.reached('outer');
    const turn = elapse(0);
    await nextTurn();
    advance(9000);
    // Answered outside the queue, which the render still holds; where a render past 30 s joined the
    // queue behind it, when an answer was bounded by thirty seconds.
    const asked = await Promise.race([kept(alice, unnoted), queuedAfter(1000)]);
    holds.release('outer');
    await holding;
    await turn;
    for (let left = 0; left < 20 && timers.delays().length > 0; left += 1) {
      await elapse(250);
    }
    const after = await stats();

    expect(asked === 'queued' ? asked : shown(asked)).toContain('A one');
    // One answer, and the one check it found asked for already, once the queue let it run.
    expect(
      counted(before, after, ['personalAnswers', 'personalPumped', 'personalVerified']),
    ).toStrictEqual({ personalAnswers: 1, personalPumped: 1, personalVerified: 1 });
  });

  it('counts a check that shows otherwise though nothing marked the view, and keeps what it shows', async () => {
    onTestFinished(() => {
      moduleState.value = 'one';
    });
    const { advance, elapse, kept, stats } = await openedOf();
    const alice = asserted();
    moduleState.value = 'one';
    await kept(alice, unnoted);
    moduleState.value = 'two';
    advance(21_000);

    const stale = await kept(alice, unnoted);
    await elapse(0);
    const checked = await stats();
    const after = await kept(alice, unnoted);

    expect(shown(stale)).toContain('A one');
    expect({
      unannounced: checked.personalUnannounced,
      verified: checked.personalVerified,
    }).toStrictEqual({ unannounced: 1, verified: 1 });
    expect(shown(after)).toContain('A two');
  });
});

describe('a fault of the pump’s evaluation', () => {
  it('is tried again a second later, then four, and the third lets the view go', async () => {
    quietLog();
    const { elapse, kept, operate, stats, timers } = await openedOf();
    const alice = asserted();
    await kept(alice, shifting);
    await operate(alice, 'write', 'f', 'fault');

    await elapse(10);
    const one = { faults: (await stats()).personalFaults, next: timers.delays() };
    await elapse(1000);
    const two = { faults: (await stats()).personalFaults, next: timers.delays() };
    await elapse(4000);
    const three = await stats();

    expect({ one, two }).toStrictEqual({
      one: { faults: 1, next: [1000] },
      two: { faults: 2, next: [4000] },
    });
    expect({ faults: three.personalFaults, views: three.personalViews }).toStrictEqual({
      faults: 3,
      views: 0,
    });
    expect(timers.delays()).toStrictEqual([]);
  });

  it('lets the view go at once where the root refuses it', async () => {
    const { elapse, kept, operate, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, refusing);
    await operate(alice, 'write', 'a', 'refuse');

    await elapse(10);
    const after = await stats();

    expect({
      faults: after.personalFaults,
      pumped: after.personalPumped,
      views: after.personalViews,
    }).toStrictEqual({ faults: 0, pumped: 1, views: 0 });
  });

  it('lets the view go where it came to bind a field', async () => {
    const { elapse, kept, operate, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, shifting);
    await operate(alice, 'write', 'f', 'field');

    await elapse(10);
    const pumped = await stats();
    const rendered = await kept(alice, shifting);
    const after = await stats();

    expect({ pumped: pumped.personalPumped, views: pumped.personalViews }).toStrictEqual({
      pumped: 1,
      views: 0,
    });
    expect(Object.keys(rendered.frame.fields)).toHaveLength(1);
    expect(counted(pumped, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });
});

describe('the uses of the views, and the views unused', () => {
  it('writes the views’ uses to their rows at most hourly, once nothing is due', async () => {
    const filename = await databaseFile();
    const { advance, elapse, kept, operate, timers } = await openedOf({ filename });
    const alice = asserted('alice', 'k-alice', START + 3 * HOUR);
    const bob = asserted('bob', 'k-bob', START + 3 * HOUR);
    await kept(alice, note, NOTE_A);
    await kept(bob, note, NOTE_B);
    advance(10_000);
    // A use the answer writes nothing of.
    await kept(alice, note, NOTE_A);
    const answered = rowsOf(filename);

    await operate(bob, 'write', 'b', 'B2');
    await elapse(10);
    const withinTheHour = rowsOf(filename);
    advance(HOUR);
    await operate(bob, 'write', 'b', 'B3');
    await elapse(10);
    const pastIt = rowsOf(filename);

    expect({ answered, pastIt, withinTheHour }).toStrictEqual({
      answered: [{ observed: START, status: 'ready' }],
      pastIt: [{ observed: START + 10_000, status: 'ready' }],
      withinTheHour: [{ observed: START, status: 'ready' }],
    });
    expect(timers.delays()).toStrictEqual([]);
  });

  it('lets go of the views unused for seven days as the pump finds them, evaluating none', async () => {
    const { advance, elapse, fresh, kept, operate, stats, timers } = await openedOf();
    await kept(asserted('alice'), note, NOTE_A);
    await kept(asserted('carol'), note, NOTE_B);
    // After the second render's turn, which writes its row after its answer, as of now.
    await stats();
    advance(7 * DAY + 1);
    // Alice is seen now, by a render of another root: her view of the note is unused all the same.
    await fresh(asserted('alice', 'k-alice', START + 8 * DAY), numbered, { n: 1 });
    await operate(asserted('bob', 'k-bob', START + 8 * DAY), 'write', 'a', 'A2');
    const before = await stats();

    await elapse(10);
    const after = await stats();

    expect(before.personalViews).toBe(2);
    // Alice's let go of as the pump came to it, Carol's by the sweep of its idle turn.
    expect({ pumped: after.personalPumped, views: after.personalViews }).toStrictEqual({
      pumped: 0,
      views: 0,
    });
    expect(timers.delays()).toStrictEqual([]);
  });
});

describe('a new build', () => {
  it('evaluates the last build’s 500 views used last under its own keys, and lets go of every other row', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const first = await openedOf({ filename }, clock);
    const users = Array.from({ length: 9 }, (_, index) =>
      asserted(`u${String(index)}`, `k-u${String(index)}`, START + DAY),
    );
    // 540 views, each used once, one millisecond after the one before: the last 500 are taken.
    for (let n = 0; n < 60; n += 1) {
      for (const user of users) {
        await first.kept(user, numbered, { n });
        first.advance(1);
      }
    }
    await first.engine.close();
    const earliest = users.at(0) ?? asserted();
    const latest = users.at(-1) ?? asserted();

    const second = await openedOf({ filename }, clock, 'b_personal_next');
    const started = await second.stats();
    for (let turn = 0; turn < 2000 && second.timers.delays().length > 0; turn += 1) {
      await second.elapse(50);
    }
    const pumped = await second.stats();
    const taken = await second.kept(latest, numbered, { n: 59 });
    const between = await second.stats();
    await second.kept(earliest, numbered, { n: 0 });
    const after = await second.stats();
    await second.engine.close();
    const raw = new DatabaseSync(filename, { readOnly: true });
    const builds = raw
      .prepare('SELECT build, count(*) AS views FROM personal_views GROUP BY build')
      .all();
    const kept = raw
      .prepare("SELECT observed FROM personal_views WHERE user = 'u8' AND props = ?")
      .get(JSON.stringify({ n: 59 }));
    raw.close();

    expect({ pumped: pumped.personalPumped, views: started.personalViews }).toStrictEqual({
      pumped: 500,
      views: 500,
    });
    expect(counted(pumped, between, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(shown(taken)).toContain('59');
    expect(counted(between, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(builds.map((row) => ({ ...row }))).toStrictEqual([
      { build: 'b_personal_next', views: 501 },
    ]);
    // Its last use kept: the last of the 540.
    expect({ ...kept }).toStrictEqual({ observed: START + 539 });
  });
});

describe('a new build’s views not evaluated yet as the authority starts again', () => {
  it('are due at the last still, after the checks of the views in use', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const alice = asserted('alice', 'k-alice', START + DAY);
    const first = await openedOf({ filename }, clock);
    await first.kept(alice, numbered, { n: 1 });
    await first.kept(alice, numbered, { n: 2 });
    await first.engine.close();
    // The new build takes the two, and is let go of before it evaluates either.
    const second = await openedOf({ filename }, clock, 'b_personal_next');
    await second.engine.close();

    const third = await openedOf({ filename }, clock, 'b_personal_next');
    await third.kept(alice, numbered, { n: 8 });
    await third.kept(alice, numbered, { n: 9 });
    third.advance(21_000);
    // Two checks, of the views used 21 s after their evaluation, and the two the build took: four
    // due at once, of one user.
    await third.kept(alice, numbered, { n: 8 });
    await third.kept(alice, numbered, { n: 9 });
    const kinds: string[] = [];
    let before = await third.stats();

    for (const turn of [0, 1, 2, 3]) {
      await third.elapse(turn === 0 ? 0 : PERIOD_MS);
      const after = await third.stats();
      const { personalPumped, personalVerified } = counted(before, after, [
        'personalPumped',
        'personalVerified',
      ]);
      kinds.push(`${String(personalPumped)} ${personalVerified === 1 ? 'check' : 'taken'}`);
      before = after;
    }

    expect(kinds).toStrictEqual(['1 check', '1 check', '1 taken', '1 taken']);
  });
});

describe('closing the authority', () => {
  it('waits for a turn of the pump’s under way, and evaluates nothing after', async () => {
    const reached = gateOpenedAtEnd();
    const { elapse, engine, kept, operate, timers } = await openedOf();
    const alice = asserted();
    await kept(alice, gated, { id: 'x' });
    await kept(alice, gated, { id: 'y' });
    await operate(alice, 'write', 'g', 'G2');
    gate.close();
    const turn = elapse(10);
    await vi.waitFor(() => {
      expect(gate.reached).toBe(reached + 3);
    });

    let closed = false;
    const closing = (async () => {
      await engine.close();
      closed = true;
    })();
    await nextTurn();
    await nextTurn();
    const beforeTheTurn = closed;
    gate.open();
    await turn;
    await closing;
    await elapse(1000);

    expect({ beforeTheTurn, closed, evaluated: gate.reached - reached }).toStrictEqual({
      beforeTheTurn: false,
      closed: true,
      evaluated: 3,
    });
    expect(timers.delays()).toStrictEqual([]);
  });
});

describe('the people the pump evaluates for', () => {
  it('evaluates behind a commit the views of a user seen within 24 hours, and not of one seen 25 hours ago', async () => {
    const { advance, elapse, kept, operate, stats, timers } = await openedOf();
    await kept(asserted('alice', 'k-alice', START + 2 * HOUR), note, NOTE_A);
    advance(2 * HOUR);
    await kept(asserted('bob', 'k-bob', START + 3 * HOUR), note, NOTE_A);
    advance(23 * HOUR);
    const now = START + 25 * HOUR;
    await operate(asserted('carol', 'k-carol', now + HOUR), 'write', 'a', 'A2');
    // Bob's alone, of a user last seen 23 hours ago: five minutes.
    const due = timers.delays();

    // Long enough for every view due to be evaluated, 50 ms apart.
    await elapse(301_000);
    const pumped = await stats();
    const bobs = await kept(asserted('bob', 'k-bob-again', now + HOUR), note, NOTE_A);
    const between = await stats();
    const alices = await kept(asserted('alice', 'k-alice-again', now + HOUR), note, NOTE_A);
    const after = await stats();

    expect({ due, pumped: pumped.personalPumped }).toStrictEqual({ due: [300_000], pumped: 1 });
    expect(counted(pumped, between, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(shown(bobs)).toContain('bob: A2');
    // Alice's view stayed dirty: her render evaluates it.
    expect(counted(between, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    expect(shown(alices)).toContain('alice: A2');
  });

  it('reads who is within the 24 hours of the views’ last uses as it starts again, debounced', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const first = await openedOf({ filename }, clock);
    await first.kept(asserted('old', 'k-old', START + HOUR), note, NOTE_A);
    first.advance(46 * HOUR);
    await first.kept(asserted('recent', 'k-recent', START + 47 * HOUR), note, NOTE_A);
    first.advance(2 * HOUR);
    await first.operate(asserted('writer', 'k-writer', START + 49 * HOUR), 'write', 'a', 'A2');
    await first.engine.close();

    const second = await openedOf({ filename }, clock);
    const started = await second.stats();
    const due = second.timers.delays();
    await second.elapse(0);
    const pumped = await second.stats();
    await second.elapse(300_000);
    const later = await second.stats();
    await second.kept(asserted('old', 'k-old-again', START + 49 * HOUR), note, NOTE_A);
    const after = await second.stats();

    // Two dirty rows: of a user whose view was used 2 h ago, pumped as the authority starts — the
    // five minutes of a user away that long are counted from the view's last evaluation, two hours
    // before, not from the start; of one used 2 days ago, never.
    expect({ due, views: started.personalViews }).toStrictEqual({ due: [0], views: 2 });
    expect([pumped.personalPumped, later.personalPumped]).toStrictEqual([1, 1]);
    expect(counted(pumped, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });

  it('keeps a dirty view’s wait across starts: counted from its last evaluation, which no start puts off', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const writer = asserted('writer', 'k-writer', START + 4 * HOUR);
    const first = await openedOf({ filename }, clock);
    await first.kept(asserted('recent', 'k-recent', START + HOUR), note, NOTE_A);
    first.advance(2 * HOUR);
    // Marked, and evaluated five minutes on, as of a user away two hours; then marked again.
    await first.operate(writer, 'write', 'a', 'A2');
    await first.elapse(300_000);
    const once = await first.stats();
    first.advance(60_000);
    await first.operate(writer, 'write', 'a', 'A3');
    await first.engine.close();

    // A life of two minutes, a minute after the mark: four minutes are left of the five, not five.
    const second = await openedOf({ filename }, clock);
    const left = second.timers.delays();
    await second.elapse(120_000);
    const waited = await second.stats();
    await second.engine.close();

    // The next, begun as that one ended: two minutes are left, and the view is evaluated at them.
    const third = await openedOf({ filename }, clock);
    const leftThen = third.timers.delays();
    await third.elapse(120_000);
    const pumped = await third.stats();

    expect(once.personalPumped).toBe(1);
    expect({ left, leftThen }).toStrictEqual({ left: [240_000], leftThen: [120_000] });
    expect([waited.personalPumped, pumped.personalPumped]).toStrictEqual([0, 1]);
  });

  it('evaluates the dirty views of a user who comes back after two days once a session of theirs is seen', async () => {
    const { advance, elapse, kept, operate, stats, timers } = await openedOf();
    await kept(asserted('alice', 'k-alice', START + HOUR), note, NOTE_A);
    await kept(asserted('alice', 'k-alice', START + HOUR), note, NOTE_B);
    advance(2 * DAY);
    const bob = asserted('bob', 'k-bob', START + 2 * DAY + HOUR);
    await operate(bob, 'write', 'a', 'A2');
    await operate(bob, 'write', 'b', 'B2');
    const away = timers.delays();
    const back = asserted('alice', 'k-alice-back', START + 2 * DAY + HOUR);
    const before = await stats();

    const asked = await kept(back, note, NOTE_A);
    const asked0 = await stats();
    const due = timers.delays();
    await elapse(2000);
    const pumped = await stats();
    const other = await kept(back, note, NOTE_B);
    const after = await stats();

    expect(away).toStrictEqual([]);
    expect(shown(asked)).toContain('alice: A2');
    expect(counted(before, asked0, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
    // Her other dirty view, due 2 s after her first contact.
    expect(due).toStrictEqual([2000]);
    expect(counted(asked0, pumped, ['personalPumped'])).toStrictEqual({ personalPumped: 1 });
    expect(shown(other)).toContain('alice: B2');
    expect(counted(pumped, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
  });

  it('takes, of a new build, the views of users within the 24 hours alone', async () => {
    const filename = await databaseFile();
    const clock = { now: START };
    const first = await openedOf({ filename }, clock);
    const old = asserted('old', 'k-old', START + HOUR);
    await first.kept(old, numbered, { n: 1 });
    await first.kept(old, numbered, { n: 2 });
    first.advance(2 * DAY);
    const recent = asserted('recent', 'k-recent', START + 2 * DAY + HOUR);
    await first.kept(recent, numbered, { n: 1 });
    await first.kept(recent, numbered, { n: 2 });
    first.advance(HOUR);
    await first.engine.close();

    const second = await openedOf({ filename }, clock, 'b_personal_next');
    const started = await second.stats();
    await second.elapse(2000);
    const pumped = await second.stats();
    await second.engine.close();
    const raw = new DatabaseSync(filename, { readOnly: true });
    const users = raw
      .prepare('SELECT user, count(*) AS views FROM personal_views GROUP BY user')
      .all()
      .map((row) => ({ ...row }));
    raw.close();

    expect({ pumped: pumped.personalPumped, views: started.personalViews }).toStrictEqual({
      pumped: 2,
      views: 2,
    });
    expect(users).toStrictEqual([{ user: 'recent', views: 2 }]);
  });
});

describe('the order of the pump’s work', () => {
  it('evaluates the check of a view in use before the marks of users not seen now', async () => {
    const { advance, elapse, kept, operate, stats } = await openedOf();
    const absent = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8'].map((user) =>
      asserted(user, `k-${user}`, START + HOUR),
    );
    for (const user of absent) {
      for (let n = 0; n < 50; n += 1) {
        await kept(user, tally, { n });
      }
    }
    advance(10 * 60_000);
    const alice = asserted('alice', 'k-alice', START + HOUR);
    await kept(alice, numbered, { n: 1 });
    advance(21_000);
    await operate(asserted('writer', 'k-writer', START + HOUR), 'write', 'a', 'A2');
    // The 400 marks are due, of users seen ten minutes ago; then Alice's view is used at 23 s.
    advance(2000);
    await kept(alice, numbered, { n: 1 });
    const before = await stats();

    await elapse(0);
    const after = await stats();

    expect(counted(before, after, ['personalPumped', 'personalVerified'])).toStrictEqual({
      personalPumped: 1,
      personalVerified: 1,
    });
  });

  it('takes a check and a mark in turn where both are due of a user seen now', async () => {
    const { advance, elapse, kept, operate, stats } = await openedOf();
    const alice = asserted();
    const each = [1, 2, 3];
    for (const n of each) await kept(alice, tally, { n });
    for (const n of each) await kept(alice, numbered, { n });
    advance(21_000);
    // A commit marks the three views that read the note, and a use of each of the three that read
    // nothing asks for its check: six due at once, past the marks' 10 ms.
    await operate(alice, 'write', 'a', 'A2');
    for (const n of each) await kept(alice, numbered, { n });
    advance(10);
    const kinds: string[] = [];
    let before = await stats();

    for (const turn of [0, 1, 2, 3, 4, 5]) {
      await elapse(turn === 0 ? 0 : PERIOD_MS);
      const after = await stats();
      const { personalPumped, personalVerified } = counted(before, after, [
        'personalPumped',
        'personalVerified',
      ]);
      kinds.push(`${String(personalPumped)} ${personalVerified === 1 ? 'check' : 'mark'}`);
      before = after;
    }

    expect(kinds).toStrictEqual(['1 check', '1 mark', '1 check', '1 mark', '1 check', '1 mark']);
  });

  it('evaluates first, of two checks, that of the older evaluation', async () => {
    const { advance, elapse, kept } = await openedOf();
    const alice = asserted();
    await kept(alice, tally, { n: 1 });
    advance(5000);
    await kept(alice, numbered, { n: 2 });
    advance(21_000);
    // The tally's view, 26 s old, used before the other, 21 s old: the other used last.
    await kept(alice, tally, { n: 1 });
    advance(1);
    await kept(alice, numbered, { n: 2 });
    const counted0 = tallied.count;

    await elapse(0);

    expect(tallied.count - counted0).toBe(1);
  });
});

describe('the place of a view the pump evaluated', () => {
  it('stays where its last use put it among those the authority lets go of first', async () => {
    const { elapse, kept, operate, stats } = await openedOf();
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    for (let n = 1; n < 64; n += 1) {
      await kept(alice, note, { id: `x${String(n)}` });
    }
    await operate(asserted('bob'), 'write', 'a', 'A2');
    await elapse(10);
    // The 65th: past the 64 a user keeps, the view used longest ago goes, which is `a`.
    await kept(alice, note, { id: 'x64' });
    const before = await stats();

    await kept(alice, note, { id: 'x1' });
    const x1 = await stats();
    await kept(alice, note, NOTE_A);
    const a = await stats();

    expect(before.personalPumped).toBe(1);
    expect(counted(before, x1, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      renders: 0,
    });
    expect(counted(x1, a, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });

  it('is as old as the oldest rendering of the memo’s it took', async () => {
    const { advance, elapse, kept, operate, stats } = await openedOf();
    const alice = asserted('alice', 'k-alice', START + 2 * DAY);
    await kept(alice, pair);
    advance(25_000);
    // The note `a` changes; `b`'s rendering, 25 s old, is the memo's still.
    await operate(alice, 'write', 'a', 'A2');
    await elapse(10);
    const pumped = await stats();
    advance(DAY - 25_010);

    const atDay = await kept(alice, pair);
    const after = await stats();

    expect(pumped.personalPumped).toBe(1);
    expect(shown(atDay)).toContain('alice: A2');
    // A day after the rendering of `b` it shows, 25 s less after its own: evaluated, not answered.
    expect(counted(pumped, after, ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });
});

describe('the pump’s clock', () => {
  it('is no wall clock: one set back an hour puts nothing off', async () => {
    const clock = { now: START };
    const steady = { now: 0 };
    const timers = new ManualTimers(steady);
    const { kept, operate, stats } = await openedOf(
      { monotonic: () => steady.now, [PUMP]: timers } as Partial<EngineOptions>,
      clock,
    );
    const alice = asserted();
    await kept(alice, note, NOTE_A);
    await operate(alice, 'write', 'a', 'A2');
    clock.now -= HOUR;

    await timers.elapse(10);
    const after = await stats();

    expect(after.personalPumped).toBe(1);
    expect(timers.delays()).toStrictEqual([]);
  });
});

describe('a check that faults', () => {
  it('marks the view dirty, answered no more: evaluated again as a mark’s is, and by its next use in its turn, and counted', async () => {
    onTestFinished(() => {
      moduleState.value = 'one';
    });
    const { advance, elapse, kept, stats, timers } = await openedOf();
    const alice = asserted();
    moduleState.value = 'one';
    await kept(alice, flaky);
    advance(21_000);
    moduleState.value = 'fault';
    quietLog();
    await kept(alice, flaky);

    await elapse(0);
    const faulted = await stats();
    const given = timers.delays();
    moduleState.value = 'one';
    // Past the memo's 30 s of the first render's renderings, which an evaluation would take.
    advance(10_000);
    const before = await stats();
    await kept(alice, flaky);
    const once = await stats();
    await kept(alice, flaky);
    const after = await stats();

    expect({
      checkFaults: faulted.personalCheckFaults,
      dirtied: faulted.personalDirtied,
      faults: faulted.personalFaults,
      views: faulted.personalViews,
    }).toStrictEqual({ checkFaults: 1, dirtied: 1, faults: 0, views: 1 });
    // Dirty, not answered a day unchecked: the pump's evaluation of a mark is due, and the next use
    // evaluates it, which keeps it young, whose answer after asks for no check.
    expect(given).toHaveLength(1);
    expect(
      counted(before, once, ['evaluations', 'personalAnswers', 'personalRecorded', 'renders']),
    ).toStrictEqual({ evaluations: 1, personalAnswers: 0, personalRecorded: 1, renders: 1 });
    expect(counted(once, after, ['personalAnswers', 'personalVerified', 'renders'])).toStrictEqual({
      personalAnswers: 1,
      personalVerified: 0,
      renders: 0,
    });
  });

  it('has the next use evaluate in its turn, and fault for its reader, where what faulted faults still', async () => {
    onTestFinished(() => {
      moduleState.value = 'one';
    });
    const { advance, elapse, kept, stats } = await openedOf();
    const alice = asserted();
    moduleState.value = 'one';
    await kept(alice, flaky);
    advance(21_000);
    moduleState.value = 'fault';
    quietLog();
    await kept(alice, flaky);
    await elapse(0);
    // Past the memo's 30 s of the first render's renderings, which an evaluation would take.
    advance(10_000);
    const before = await stats();

    await expect(kept(alice, flaky)).rejects.toThrow('The module says so.');

    expect(counted(before, await stats(), ['personalAnswers'])).toStrictEqual({
      personalAnswers: 0,
    });
  });

  it('marks the view dirty, its row too, so that no life answers it: after a start it is evaluated', async () => {
    onTestFinished(() => {
      moduleState.value = 'one';
    });
    const filename = await databaseFile();
    const clock = { now: START };
    const first = await openedOf({ filename }, clock);
    const alice = asserted();
    moduleState.value = 'one';
    await first.kept(alice, flaky);
    first.advance(21_000);
    // What nothing notes now has the evaluation throw: the answer asks for a check, which faults.
    moduleState.value = 'fault';
    quietLog();
    await first.kept(alice, flaky);
    await first.elapse(0);
    // Past the memo's 30 s of the first render's renderings: the next use faults for its reader.
    first.advance(11_000);

    await expect(first.kept(alice, flaky)).rejects.toThrow('The module says so.');

    await first.engine.close();
    moduleState.value = 'one';

    const second = await openedOf({ filename }, clock);
    const before = await second.stats();
    await second.kept(alice, flaky);

    expect(counted(before, await second.stats(), ['personalAnswers', 'renders'])).toStrictEqual({
      personalAnswers: 0,
      renders: 1,
    });
  });
});
