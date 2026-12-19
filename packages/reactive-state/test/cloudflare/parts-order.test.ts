import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { PartsAnswer, Result } from '../../src/program.ts';
import { type AuthorityStub, COUNTER, inObject, opened, signIn, valueOf } from './helpers.ts';
import { happened, sharedSlowRoot, slowRoot } from './slow-parts.ts';

/**
 * A render's answer and its parts on the Durable Object's RPC: the answer reaches its caller before
 * the parts' step begins — a step that never yields keeps everything else of the object waiting
 * until it is over, the answer's way out among it — whatever the object does once it answered, and
 * though its first step wrote the object's SQLite, whose output gate holds an answer until what was
 * written before it is confirmed. Local workerd confirms a write at once: what the object waits on
 * is held back here by the test, as the network holds it back on Cloudflare. Of the test
 * application of Drizzle in D1, made anew for each test.
 */

/** How long the slow part's step works without yielding. */
const STEP_MS = 300;
const SHARED_STEPS = 1_000_000;
/** How long a held storage call takes. */
const HELD_MS = 20;

/** Waits as long as a held storage call takes, on a timer, as one that waits on the network does. */
async function held(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, HELD_MS);
  });
}

/** An object of its own of the application that shares no view, of the suite's D1 made anew. */
async function unshared(): Promise<AuthorityStub> {
  return opened(env.UNSHARED);
}

/**
 * What the object is handed to keep from now on (`waitUntil`), of a function that waits until all of
 * it has settled: the work after a render's answer, the arming of the poll among it — a render of a
 * root that reads the application's tables arms the poll once it answered, and the arming asks for a
 * confirmation of its own (`scheduleExternalAlarm`), which is no turn's. A test that holds back
 * confirmations holds them back once this has settled, so none of the arming's lands among what it
 * reads, or among the next test's.
 */
async function keptBy(stub: AuthorityStub): Promise<() => Promise<void>> {
  const kept: Promise<unknown>[] = [];
  await inObject(stub, (_instance, state) => {
    const waitUntil = state.waitUntil.bind(state);
    state.waitUntil = (work) => {
      kept.push(work);
      waitUntil(work);
    };
  });
  return async () => allSettled(kept);
}

/**
 * Waits until every work of `kept` has settled, and every work one of them handed the object as it
 * ran: the check of what a render retains arms the poll a turn later.
 */
async function allSettled(kept: readonly Promise<unknown>[]): Promise<void> {
  let seen: number;
  do {
    seen = kept.length;
    await Promise.allSettled(kept);
  } while (kept.length > seen);
}

/** The parts a render's stream carries, read whole. */
async function partsOn(stream: ReadableStream<Uint8Array> | undefined): Promise<PartsAnswer> {
  if (stream === undefined) {
    throw new Error('The render deferred nothing.');
  }
  return valueOf(JSON.parse(await new Response(stream).text()) as Result<PartsAnswer>);
}

describe('a render’s answer and its parts, on the Durable Object’s RPC', () => {
  it('answers before a cold shareable child starts synchronous work inside its boundary', async () => {
    const stub = await unshared();
    const alice = await signIn(stub, 'alice');
    happened.length = 0;

    const rendered = valueOf(await stub.render(alice, sharedSlowRoot(SHARED_STEPS)));
    happened.push('answer reached its caller');

    expect(rendered.frame.deferred).toBe(true);
    expect(JSON.stringify(rendered.tree)).toContain('Loading shared child');

    await partsOn(rendered.partsStream);

    expect(happened).toStrictEqual(['answer reached its caller', 'shared step began']);
    await expect(stub.stats()).resolves.toMatchObject({ childGenerations: 1 });
  });

  it('begins the parts once what the first step wrote is confirmed, which its answer waits on', async () => {
    const stub = await opened();
    const alice = await signIn(stub, 'alice');
    // The poll of the application's tables armed first, by a root that reads them, and its arming
    // let finish.
    const settled = await keptBy(stub);
    valueOf(await stub.render(alice, COUNTER));
    await settled();
    // The object's writes confirmed only a while on, as the network confirms them.
    await inObject(stub, (_instance, state) => {
      const sync = state.storage.sync.bind(state.storage);
      state.storage.sync = async () => {
        await held();
        await sync();
        happened.push('writes confirmed');
      };
    });
    happened.length = 0;

    const rendered = valueOf(await stub.render(alice, slowRoot(STEP_MS)));
    happened.push('answer reached its caller');
    await partsOn(rendered.partsStream);

    // Here, where nothing holds the answer, it may reach its caller before the confirmation or
    // after it: the step comes after both.
    expect(happened.slice(0, -1).toSorted((a, b) => a.localeCompare(b))).toStrictEqual([
      'answer reached its caller',
      'writes confirmed',
    ]);
    expect(happened.at(-1)).toBe('step began');
  });

  it('waits for no confirmation where its turn wrote nothing: a call queued behind it is not held for one', async () => {
    const stub = await unshared();
    const alice = await signIn(stub, 'alice');
    // A first render writes the board's generation, and has it confirmed; it arms the poll of the
    // application's tables, which the board reads, and the arming is let finish.
    const settled = await keptBy(stub);
    const first = valueOf(await stub.render(alice, slowRoot(0)));
    await partsOn(first.partsStream);
    await settled();
    // Writes confirmed only a while on, as the network confirms them: a turn that waited on them
    // would hold every call queued behind it as long.
    await inObject(stub, (_instance, state) => {
      const sync = state.storage.sync.bind(state.storage);
      state.storage.sync = async () => {
        happened.push('confirmation waited for');
        await held();
        await sync();
      };
    });
    happened.length = 0;

    // A part the memo holds nothing of, beside the board whose generation is kept: the turn
    // writes nothing.
    const rendering = stub.render(alice, slowRoot(1));
    const queued = (async (): Promise<void> => {
      await stub.stats();
      happened.push('queued call answered');
    })();
    const rendered = valueOf(await rendering);
    happened.push('answer reached its caller');
    await partsOn(rendered.partsStream);
    await queued;

    expect(happened).toStrictEqual([
      'answer reached its caller',
      'step began',
      'queued call answered',
    ]);
    await expect(stub.stats()).resolves.toMatchObject({ childGenerations: 1 });
  });

  it('keeps the work after an answer from being let go of, through the object’s own `waitUntil`', async () => {
    const stub = await unshared();
    const alice = await signIn(stub, 'alice');
    const kept: Promise<unknown>[] = [];
    /** How many of the parts' steps had begun as each work the object was handed settled. */
    const settled: Promise<number>[] = [];
    await inObject(stub, (_instance, state) => {
      const waitUntil = state.waitUntil.bind(state);
      state.waitUntil = (work) => {
        kept.push(work);
        settled.push(
          (async (): Promise<number> => {
            try {
              await work;
            } catch {
              // Settled all the same: what counts is when.
            }
            return happened.length;
          })(),
        );
        waitUntil(work);
      };
    });
    happened.length = 0;

    // A render that defers nothing, its work after the answer let finish, then one that defers its
    // part.
    valueOf(await stub.render(alice, slowRoot(0, false)));
    await allSettled(kept);
    const whole = kept.length;
    const rendered = valueOf(await stub.render(alice, slowRoot(1)));
    await partsOn(rendered.partsStream);
    await Promise.all(kept);
    const begunAt = await Promise.all(settled);

    // The engine keeps each render's turn; an engine of followed tables also hands the object,
    // after each render, its check of what the render retains (`ExternalTail.refreshLater`), and
    // after the first the arming of its poll, which that check makes a turn later.
    expect(whole).toBe(3);
    expect(kept).toHaveLength(5);
    expect(happened).toStrictEqual(['step began', 'step began']);
    // The deferring render's part is work after its answer: a work the object was handed for that
    // render settles only once the part's step has begun.
    expect(begunAt.slice(whole)).toContain(2);
  });
});
