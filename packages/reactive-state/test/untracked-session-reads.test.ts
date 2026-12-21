import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Evaluation, evaluate } from '../src/server/context.ts';
import { ownNow, ownTime, watchUntracked } from '../src/server/untracked.ts';

/**
 * What a session's render reads that no commit announces the change of — the clock, chance, another
 * service — which it notes by the read's name on a channel of its own (`Evaluation.untracked`), apart
 * from what a render every visitor shares notes of the request (`Evaluation.shared`): such a render
 * is timed, as the authority will keep it no longer than a while. A session's render notes besides
 * a date made of no argument, `new Date()`, and `Date()`, which a shared render does not: the compile
 * refuses them there, and a date made of a value reads no clock. The framework's own read of the
 * clock (`ownNow`) is noted by neither.
 */

/** What a render of `body` noted of what it read untracked, in order: on each channel. */
interface Noted {
  /** What a render every visitor shares noted of the request. */
  readonly bound: readonly string[];
  /** What a session's render noted that times it. */
  readonly untracked: readonly string[];
}

/**
 * What a render of `body` notes of what it read untracked, a session's or one every visitor shares,
 * through `opened` — the `evaluate` of this copy of the module where none is given.
 */
async function notedOf(
  body: () => unknown,
  of: 'session' | 'shared' = 'session',
  opened: typeof evaluate = evaluate,
): Promise<Noted> {
  const bound: string[] = [];
  const untracked: string[] = [];
  const channel =
    of === 'session'
      ? {
          untracked: {
            readUntracked: (what: string) => {
              untracked.push(what);
            },
          },
        }
      : {
          shared: {
            boundToRequest: (what: string) => {
              bound.push(what);
            },
          },
        };
  await opened(channel as unknown as Evaluation, async () => {
    await body();
  });
  return { bound, untracked };
}

/** Each read nothing tracks, and the name a render notes it by. */
const READS: readonly (readonly [string, () => unknown])[] = [
  ['Date.now()', () => Date.now()],
  ['new Date()', () => new Date()],
  // eslint-disable-next-line unicorn/new-for-builtins -- the call itself is what is noted
  ['Date()', () => Date()],
  // eslint-disable-next-line sonarjs/pseudo-random -- exercises tracking, not a security value
  ['Math.random()', () => Math.random()],
  ['fetch()', async () => (await fetch('data:text/plain,library')).text()],
  ['crypto.randomUUID()', () => crypto.randomUUID()],
  ['crypto.getRandomValues()', () => crypto.getRandomValues(new Uint8Array(1))],
  ['performance.now()', () => performance.now()],
];

/** Dates of a value, and what reads a date's text or parts: none reads the clock. */
const OF_VALUES: readonly (readonly [string, () => unknown])[] = [
  ['new Date(0)', () => new Date(0)],
  ["new Date('2026-01-01')", () => new Date('2026-01-01')],
  ['new Date(2026, 0, 1)', () => new Date(2026, 0, 1)],
  ['new Date(date)', () => new Date(new Date(0))],
  ['Date.parse(text)', () => Date.parse('2026-01-01T00:00:00Z')],
  ['Date.UTC(parts)', () => Date.UTC(2026, 0, 1)],
];

/** The time by `performance.now()`, as a clock of the framework's own reads it (`ownTime`). */
function ownMonotonic(): number {
  return ownTime(() => performance.timeOrigin + performance.now());
}

/** A clock of the framework's own that reads chance beside the time. */
function ownDrawn(): number {
  // eslint-disable-next-line sonarjs/pseudo-random -- exercises tracking, not a security value
  return ownTime(() => performance.now() + Math.round(Math.random()));
}

describe('what a session’s render reads untracked', () => {
  beforeAll(() => {
    watchUntracked();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // The first read is the one named: Node's `fetch` reads `performance.now()` itself, after.
  it.each(READS)('notes %s, by its name', async (name, read) => {
    const { bound, untracked } = await notedOf(read);

    expect(bound).toStrictEqual([]);
    expect(untracked[0]).toBe(name);
  });

  it('notes `Date` called with a receiver, as `Date()`', async () => {
    await expect(notedOf(() => Reflect.apply(Date, null, []))).resolves.toStrictEqual({
      bound: [],
      untracked: ['Date()'],
    });
  });

  it.each(OF_VALUES)('notes nothing of %s', async (_name, read) => {
    await expect(notedOf(read)).resolves.toStrictEqual({ bound: [], untracked: [] });
  });

  it('notes nothing of the framework’s own read of the clock', async () => {
    await expect(notedOf(() => ownNow())).resolves.toStrictEqual({ bound: [], untracked: [] });
  });

  it('notes nothing of a clock of the framework’s own, of `performance.now()`', async () => {
    await expect(notedOf(ownMonotonic)).resolves.toStrictEqual({ bound: [], untracked: [] });
    await expect(notedOf(ownMonotonic, 'shared')).resolves.toStrictEqual({
      bound: [],
      untracked: [],
    });
  });

  it('notes what a clock of the framework’s own reads beside the time', async () => {
    await expect(notedOf(ownDrawn)).resolves.toStrictEqual({
      bound: [],
      untracked: ['Math.random()'],
    });
  });

  it('notes a read of the application’s right after the framework’s own', async () => {
    const noted = await notedOf(() => {
      ownNow();
      Date.now();
    });

    expect(noted).toStrictEqual({ bound: [], untracked: ['Date.now()'] });
  });

  it('excuses a date of no argument that a clock in `Date.now`’s place makes for the framework', async () => {
    vi.spyOn(Date, 'now').mockImplementation(() => {
      const made = new Date();
      return made.getTime();
    });

    await expect(notedOf(() => ownNow())).resolves.toStrictEqual({ bound: [], untracked: [] });
    await expect(notedOf(() => Date.now())).resolves.toStrictEqual({
      bound: [],
      untracked: ['new Date()'],
    });
  });

  it('notes nothing outside an evaluation, nor once it settled', async () => {
    const later: (() => unknown)[] = [];
    const noted = await notedOf(() => {
      later.push(() => new Date());
    });
    const made = [later[0]?.(), new Date()];

    expect(noted).toStrictEqual({ bound: [], untracked: [] });
    expect(made.every((each) => each instanceof Date)).toBe(true);
  });

  it('notes of another copy of the module, as an application’s bundle may hold', async () => {
    const watched = Date;
    vi.resetModules();
    const context = await import('../src/server/context.ts');
    const another = await import('../src/server/untracked.ts');
    another.watchUntracked();

    expect(context.evaluate).not.toBe(evaluate);
    expect(Date).toBe(watched);
    await expect(notedOf(() => new Date(), 'session', context.evaluate)).resolves.toStrictEqual({
      bound: [],
      untracked: ['new Date()'],
    });
  });
});

describe('what a render every visitor shares reads untracked, as before', () => {
  beforeAll(() => {
    watchUntracked();
  });

  it.each(READS.filter(([name]) => name !== 'new Date()' && name !== 'Date()'))(
    'binds it to the request of %s',
    async (name, read) => {
      const { bound, untracked } = await notedOf(read, 'shared');

      expect(bound[0]).toBe(name);
      expect(untracked).toStrictEqual([]);
    },
  );

  it.each([
    ['new Date()', () => new Date()],
    // eslint-disable-next-line unicorn/new-for-builtins -- the call itself is what is noted
    ['Date()', () => Date()],
  ] as const)('notes nothing of %s', async (_name, read) => {
    await expect(notedOf(read, 'shared')).resolves.toStrictEqual({ bound: [], untracked: [] });
  });
});
