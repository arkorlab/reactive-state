import { evictDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { AssertedSession } from '../../src/asserted.ts';
import type { RootRequest } from '../../src/program.ts';
import { BUILD, IDLE_POLL_MS } from '../support/todo-app/build.ts';
import { type AuthorityStub, inObject, opened, valueOf } from './helpers.ts';

/**
 * The pump of personal views of an object (`personal-jobs.ts`): a view a commit or an expiry made
 * dirty is evaluated behind it, its alarm the backstop while the evaluation is due later — which
 * starts the object again where it was let go of meanwhile, whose views its storage holds dirty, of
 * users whose views were used within the day, are due 2 s after it starts: evaluated with no
 * request, and no alarm of the pump's armed again once nothing is due. The object is of the test
 * application's tables in D1, which it follows: the alarm it holds after a kept view's answer is
 * its log's next read, an interval on.
 */

/**
 * The pump's times the suite reads (`PUMP_TIMES`, `personal-jobs.ts`): how long after the mark of a
 * user not seen of late it evaluates the view, and how far past that its backstop is armed.
 */
const PUMP = { backstopMs: 2000, unseenMs: 2000 } as const;

/**
 * How far past its bound an alarm's time may be: the pump counts from `performance.now()`, a
 * fraction of a millisecond the clock does not show, the alarm is a time of day, and a loaded
 * runner may take seconds between an answer and the arming. Still far short of the log's next read,
 * an interval on (`IDLE_POLL_MS`), which the backstop is told from.
 */
const ALARM_SLACK_MS = 10_000;

/** The counters' board of the counter `main`, which reads the counter alone, kept. */
const BOARD: RootRequest = {
  build: BUILD,
  component: 'components/counter-board',
  kept: true,
  props: { id: 'main' },
};

function alice(): AssertedSession {
  return { expires: Date.now() + 3_600_000, id: 'k-alice', user: 'alice' };
}

/** Where `at` falls of the times from `from` to `to`: before them, among them, after them, or none. */
function placeOf(at: number | null, from: number, to: number): 'after' | 'before' | 'in' | 'none' {
  if (at === null) return 'none';
  if (at < from) return 'before';
  return at > to ? 'after' : 'in';
}

/** When the object's alarm is due; none where none is armed. */
async function alarmOf(stub: AuthorityStub): Promise<number | null> {
  return inObject(stub, async (_object, state) => state.storage.getAlarm());
}

/** What the object's alarm was before Alice's views expired, and after: when each was due. */
interface Armed {
  /** The alarm the object held before the expiry: its log's next read, or none. */
  readonly poll: number | null;
  /** The alarm the expiry armed, earlier than the one before it. */
  readonly backstop: number;
  /** When the expiry was asked, and when it was answered. */
  readonly expiring: number;
  readonly expired: number;
}

/**
 * Alice's views expired (`expireKept`), the alarm the expiry arms awaited, and the object let go
 * of, the runtime's timers held meanwhile. An eviction waits for the pump's timer, and the pump
 * would evaluate the view before the object is let go of: the timer is the test's, which never
 * fires, so that the object is let go of with the view dirty in its storage, and the alarm alone
 * starts it again.
 */
async function expiredAndLetGo(stub: AuthorityStub): Promise<Armed> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const poll = await alarmOf(stub);
    const expiring = Date.now();
    valueOf(await stub.expireKept({ user: 'alice' }));
    const expired = Date.now();
    // Armed after the answer, once the marks are written: earlier than the alarm the object held.
    const backstop = await vi.waitFor(async () => {
      const alarm = await alarmOf(stub);

      expect(alarm).toBeLessThan(poll ?? Infinity);

      return alarm ?? NaN;
    });
    await evictDurableObject(stub);
    return { backstop, expired, expiring, poll };
  } finally {
    vi.useRealTimers();
  }
}

/**
 * An object of the suite's, of its D1 made anew (`opened`), its alarm deleted and the object let go
 * of as the test ends.
 */
async function objectOf(): Promise<AuthorityStub> {
  const stub = await opened(env.ASSERTED);
  onTestFinished(async () => {
    await inObject(stub, async (_object, state) => {
      await state.storage.deleteAlarm();
    });
    await evictDurableObject(stub);
  });
  return stub;
}

describe('the pump of an object', () => {
  it('evaluates a view its storage holds dirty once its alarm starts it again, and the pump arms no alarm after', async () => {
    const stub = await objectOf();
    const session = alice();
    const first = valueOf(await stub.render(session, BOARD));
    // After the render's turn, which wrote the view after its answer.
    await stub.stats();
    await evictDurableObject(stub);
    // Of an object started again, which has seen no session of Alice's: her view is due 2 s after
    // the expiry, and the pump's backstop 2 s past that, which replaces the alarm the first life
    // left — its log's next read, an interval on.
    const armed = await expiredAndLetGo(stub);

    // The first call since the object was let go of: the backstop's turn starts it again.
    const ran = await runDurableObjectAlarm(stub);
    // Of a user whose view was used within the day, due 2 s after the start, as a mark of a user
    // not seen in this life is: the alarm's turn starts the object, its timer evaluates the view.
    await vi.waitFor(
      async () => {
        expect((await stub.stats()).personalPumped).toBe(1);
      },
      { timeout: 5000 },
    );
    const pumped = await stub.stats();
    const answered = valueOf(await stub.render(session, BOARD));
    const after = await stub.stats();
    // The backstop the start armed rings, and finds nothing due: the pump arms nothing again. The
    // log's next read is armed again behind the alarm's turn (`ExternalTail.run`), of the object's
    // `waitUntil`, which the alarm's call does not wait for: awaited.
    await runDurableObjectAlarm(stub);
    const alarm = await vi.waitFor(
      async () => {
        const next = await alarmOf(stub);

        expect(next).not.toBeNull();

        return next;
      },
      { timeout: 5000 },
    );
    const ended = Date.now();

    const due = PUMP.unseenMs + PUMP.backstopMs;

    // The alarm the first life left is its log's next read, an interval on, and the one the expiry
    // armed is the pump's backstop: 2 s past the view's due, 2 s after the expiry. The alarm left is
    // the log's next read again, an interval after a read of the last life's: an engine of followed
    // tables arms its poll while a kept view is in use, and the pump arms nothing.
    expect({
      backstop: placeOf(armed.backstop, armed.expiring + due, armed.expired + due + ALARM_SLACK_MS),
      left: placeOf(alarm, ended + IDLE_POLL_MS / 2, ended + IDLE_POLL_MS),
      // Armed before the expiry was asked, an interval on: no later, which the startup's prune,
      // ten minutes on, is.
      poll: placeOf(armed.poll, armed.expiring + IDLE_POLL_MS / 2, armed.expiring + IDLE_POLL_MS),
    }).toStrictEqual({ backstop: 'in', left: 'in', poll: 'in' });
    expect(ran).toBe(true);
    expect({ pumped: pumped.personalPumped, renders: pumped.renders }).toStrictEqual({
      pumped: 1,
      renders: 1,
    });
    expect({
      answers: after.personalAnswers - pumped.personalAnswers,
      renders: after.renders - pumped.renders,
    }).toStrictEqual({ answers: 1, renders: 0 });
    expect(answered.frame.digest).toBe(first.frame.digest);
  });

  it('is presented by no call of the object’s RPC', async () => {
    const stub = await objectOf();
    const session = alice();
    valueOf(await stub.render(session, BOARD));

    const presented = [
      { expires: Number.MAX_SAFE_INTEGER, id: '\0background', userId: 'alice' },
      { expires: session.expires, id: '\0background', user: 'alice' },
    ];
    const answers = [];
    for (const each of presented) {
      answers.push(valueOf(await stub.render(each as unknown as AssertedSession, BOARD)));
    }

    expect(answers.map(({ status, tree }) => ({ status, tree }))).toStrictEqual([
      { status: 'unauthenticated', tree: null },
      { status: 'unauthenticated', tree: null },
    ]);
  });
});
