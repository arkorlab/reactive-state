import { pgTable, text as column } from 'drizzle-orm/pg-core';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { ExternalTail } from '../src/authority/external-tail.ts';
import { type ExternalChange, TAIL } from '../src/authority/external.ts';
import { definitionOf } from '../src/server/schema.ts';
import { followDrizzle, followedDb } from '../src/sql/index.ts';
import { logStore } from './support/follow-store.ts';

/**
 * The tickets of the logs' tail (`ExternalTail.ticket`): one counter orders what asks for a read
 * and the reads' starts. A read counts — `currentSince` a ticket taken before it began, within a
 * bound of now — once it ended with no fault, every log read to the head it told of; one that
 * failed, or stopped short of the head, counts not. `readSince` waits for the read under way where
 * it began after the ticket, and for one after it otherwise.
 */

const items = pgTable('items', { id: column().primaryKey(), title: column().notNull() });
const follow = followDrizzle({ items }, { store: 'remote' });
const tables = definitionOf(followedDb(follow)).tables;
const START = 1000;

/** A log the test writes, whose reads it counts, fails and holds back. */
function log() {
  const changes: ExternalChange[] = [];
  const state = { fail: false, held: undefined as Promise<void> | undefined };
  const changesOf = vi.fn(async (since: number, limit: number) => {
    await state.held;
    if (state.fail) throw new Error('The log could not be read.');
    return {
      changes: changes.filter((change) => change.seq > since).slice(0, limit),
      epoch: 'one',
      floor: 0,
      head: changes.at(-1)?.seq ?? 0,
    };
  });
  return { changes, changesOf, state, store: logStore(changesOf) };
}

/** A tail of `source`'s log on a clock the test moves, which has read it once. */
async function tailOf(source: ReturnType<typeof log>) {
  const clock = { now: START };
  const tail = new ExternalTail({
    clock: () => clock.now,
    ingest: () => Promise.resolve(),
    stores: new Map([['items', source.store]]),
    tables,
  });
  onTestFinished(() => {
    tail.stop();
  });
  await tail.read();
  source.changesOf.mockClear();
  return { clock, tail };
}

/** Holds every read of `source` back until the returned function is called. */
function holdReads(source: ReturnType<typeof log>): () => void {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  source.state.held = promise;
  const release = () => {
    source.state.held = undefined;
    resolve(undefined);
  };
  onTestFinished(release);
  return release;
}

describe('the tickets of the logs’ tail', () => {
  it('count a read that began after a ticket, within a bound of now', async () => {
    const source = log();
    const { clock, tail } = await tailOf(source);
    const before = tail.ticket();
    const unread = tail.currentSince(before, Infinity);

    await tail.read();
    const read = tail.currentSince(before, 0);
    const after = tail.ticket();
    clock.now += 10;

    expect({ after: tail.currentSince(after, Infinity), read, unread }).toStrictEqual({
      after: false,
      read: true,
      unread: false,
    });
    expect({
      late: tail.currentSince(before, 9),
      within: tail.currentSince(before, 10),
    }).toStrictEqual({ late: false, within: true });
  });

  it('count no read that failed', async () => {
    const source = log();
    const { tail } = await tailOf(source);
    const ticket = tail.ticket();
    source.state.fail = true;

    await expect(tail.read()).rejects.toThrow('could not be read');

    expect(tail.currentSince(ticket, Infinity)).toBe(false);
  });

  it('count no read that stopped short of the head, and the read that reached it', async () => {
    const source = log();
    const { tail } = await tailOf(source);
    const more = TAIL.pageSize * TAIL.pagesAtOnce + 1;
    for (let seq = 1; seq <= more; seq += 1) {
      source.changes.push({ id: `item-${String(seq)}`, seq, table: 'items' });
    }
    const ticket = tail.ticket();

    await tail.read();
    const short = tail.currentSince(ticket, Infinity);
    await tail.read();

    expect(source.changesOf).toHaveBeenCalledTimes(TAIL.pagesAtOnce + 1);
    expect({ reached: tail.currentSince(ticket, Infinity), short }).toStrictEqual({
      reached: true,
      short: false,
    });
  });

  it('have readSince wait for the read under way where it began after the ticket, and for one after it otherwise', async () => {
    const source = log();
    const { tail } = await tailOf(source);
    const ticket = tail.ticket();
    let release = holdReads(source);
    const underWay = tail.read();

    const joined = tail.readSince(ticket, Infinity);
    release();
    await Promise.all([underWay, joined]);
    const once = source.changesOf.mock.calls.length;
    release = holdReads(source);
    const begunBefore = tail.read();
    const after = tail.ticket();
    const following = tail.readSince(after, Infinity);
    release();
    await Promise.all([begunBefore, following]);

    expect({ once, twice: source.changesOf.mock.calls.length - once }).toStrictEqual({
      once: 1,
      twice: 2,
    });
    expect(tail.currentSince(after, Infinity)).toBe(true);
  });
});
