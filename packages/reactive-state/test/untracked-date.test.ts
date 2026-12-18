import { types } from 'node:util';

import { pgTable, timestamp } from 'drizzle-orm/pg-core';
import { integer, sqliteTable } from 'drizzle-orm/sqlite-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { type Evaluation, evaluate } from '../src/server/context.ts';
import { ownNow, watchUntracked } from '../src/server/untracked.ts';

/**
 * The global `Date` as the watch of what is untracked leaves it (`watchUntracked`), which notes a
 * date made of no argument in a session's render: every name of it kept — what it makes, its
 * statics, its prototype and the `constructor` each date names — so that the application's code,
 * a library's, a subclass, a clone and a test's fake clock or spy read it as they read the
 * platform's own. Installed once for the isolate, whichever copy of the module installs it.
 */

/** The platform's own, read before the watch: what the watched one is held against. */
const NATIVE = Date;
const NATIVE_KEYS = Reflect.ownKeys(Date);
const NATIVE_PROTOTYPE = Object.getOwnPropertyDescriptor(Date, 'prototype');
const NATIVE_GLOBAL = Object.getOwnPropertyDescriptor(globalThis, 'Date');
/** 2026-01-01T00:00:00Z, in epoch milliseconds. */
const NEW_YEAR = 1_767_225_600_000;

/** What a session's render of `body` noted that times it. */
async function timedBy(body: () => unknown): Promise<readonly string[]> {
  const noted: string[] = [];
  const evaluation = {
    untracked: {
      readUntracked: (what: string) => {
        noted.push(what);
      },
    },
  } as unknown as Evaluation;
  await evaluate(evaluation, async () => {
    await body();
  });
  return noted;
}

/** A subclass of the platform's `Date`, made before the watch, as a library loaded first may. */
class Stamp extends Date {
  label(): string {
    return `at ${String(this.getTime())}`;
  }
}

describe('the watched `Date`', () => {
  beforeAll(() => {
    watchUntracked();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('stands in the platform’s place, under the same global', () => {
    expect(Date).not.toBe(NATIVE);
    expect(Object.getOwnPropertyDescriptor(globalThis, 'Date')).toStrictEqual({
      ...NATIVE_GLOBAL,
      value: Date,
    });
    expect(Function.prototype.toString.call(Date)).toContain('[native code]');
  });

  it('makes dates that are the platform’s, of its prototype and naming it', () => {
    const made = new Date();

    expect(made).toBeInstanceOf(Date);
    expect(made).toBeInstanceOf(NATIVE);
    expect(made.constructor).toBe(Date);
    expect(Object.getPrototypeOf(made)).toBe(Date.prototype);
    expect(Date.prototype).toBe(NATIVE.prototype);
    expect(Date.prototype.constructor).toBe(Date);
    expect(types.isDate(made)).toBe(true);
    expect(Object.prototype.toString.call(made)).toBe('[object Date]');
  });

  it('answers as the platform’s does, of each form of a value', () => {
    expect(new Date(0).getTime()).toBe(0);
    expect(new Date('2026-01-01T00:00:00Z').getTime()).toBe(NEW_YEAR);
    expect(new Date(2026, 0, 1).getFullYear()).toBe(2026);
    expect(new Date(new Date(5)).getTime()).toBe(5);
    expect(Number.isNaN(new Date(undefined as unknown as number).getTime())).toBe(true);
    expect(JSON.stringify(new Date(0))).toBe('"1970-01-01T00:00:00.000Z"');
  });

  it('answers the time as the platform’s does, of no argument and called', () => {
    const made = new Date();

    expect(Math.abs(made.getTime() - Date.now())).toBeLessThan(1000);
    // eslint-disable-next-line unicorn/new-for-builtins -- the call itself, as code may write it
    expect(Date()).toBeTypeOf('string');
    expect(Reflect.apply(Date, null, [0])).toBeTypeOf('string');
  });

  it('reads each static of the platform’s, its own properties, inherited', () => {
    expect(Date).toHaveLength(7);
    expect(Date.name).toBe('Date');
    expect(Object.getOwnPropertyDescriptor(Date, 'prototype')).toStrictEqual(NATIVE_PROTOTYPE);
    expect(Date.now).toBe(NATIVE.now);
    expect(Date.parse).toBe(NATIVE.parse);
    expect(Date.UTC).toBe(NATIVE.UTC);
    expect(Date.parse('2026-01-01T00:00:00Z')).toBe(NEW_YEAR);
    expect(Date.UTC(2026, 0, 1)).toBe(NEW_YEAR);
  });

  it('is told apart from the platform’s by reflection alone', () => {
    // The platform's statics are not its own keys, but its prototype's: the platform's `Date`.
    expect(NATIVE_KEYS).toStrictEqual(['length', 'name', 'prototype', 'now', 'parse', 'UTC']);
    expect(Reflect.ownKeys(Date)).toStrictEqual(['length', 'name', 'prototype']);
    expect(Object.getPrototypeOf(Date)).toBe(NATIVE);
    expect(Date.call).toBeTypeOf('function');
  });

  it('keeps a write of a static its own, the platform’s left as it was', () => {
    const watched = Date.now;
    Date.now = () => 1;

    expect(Date.now()).toBe(1);
    expect(NATIVE.now).toBe(watched);

    Reflect.deleteProperty(Date, 'now');

    expect(Date.now).toBe(watched);
  });

  it('is installed once, whichever copy of the module asks again', async () => {
    const watched = Date;
    watchUntracked();
    vi.resetModules();
    const another = await import('../src/server/untracked.ts');
    another.watchUntracked();

    expect(Date).toBe(watched);
    expect(new Date(0).constructor).toBe(watched);
  });

  it('is subclassed as the platform’s is', () => {
    /** A subclass of the watched `Date`, as the application's modules, loaded after it, write. */
    class Later extends Date {
      label(): string {
        return `at ${String(this.getTime())}`;
      }
    }
    const made = new Later(0);

    expect(made).toBeInstanceOf(Later);
    expect(made).toBeInstanceOf(Date);
    expect(made.constructor).toBe(Later);
    expect(made.label()).toBe('at 0');
    expect(Reflect.construct(Date, [5], Later)).toBeInstanceOf(Later);
    expect(Reflect.get(Later, 'now')).toBe(Reflect.get(Date, 'now'));
    expect(Later.parse('2026-01-01T00:00:00Z')).toBe(NEW_YEAR);
  });

  it('notes a subclass’s date of no argument, and not of a value', async () => {
    class Later extends Date {}

    await expect(timedBy(() => new Later())).resolves.toStrictEqual(['new Date()']);
    await expect(timedBy(() => new Later(0))).resolves.toStrictEqual([]);
  });

  it('is the prototype of what a subclass made before it, of the platform’s, makes', () => {
    const made = new Stamp(0);

    expect(made).toBeInstanceOf(Stamp);
    expect(made).toBeInstanceOf(Date);
    expect(made.constructor).toBe(Stamp);
    expect(made.label()).toBe('at 0');
  });

  it('notes nothing of a subclass made before it, of the platform’s: a known limit', async () => {
    await expect(timedBy(() => new Stamp())).resolves.toStrictEqual([]);
  });

  it('is cloned as the platform’s is', () => {
    const cloned = structuredClone(new Date(5));

    expect(cloned).toBeInstanceOf(Date);
    expect(cloned.constructor).toBe(Date);
    expect(cloned.getTime()).toBe(5);
  });

  it('makes the dates of Drizzle’s columns, as no read of the clock', async () => {
    const at = timestamp({ mode: 'date', withTimezone: true });
    const pg = pgTable('stamped', { at });
    const seconds = integer({ mode: 'timestamp' });
    const sqlite = sqliteTable('stamped', { seconds });
    let read: readonly unknown[] = [];

    const noted = await timedBy(() => {
      read = [
        pg.at.mapFromDriverValue('2026-01-01 00:00:00+00'),
        sqlite.seconds.mapFromDriverValue(NEW_YEAR / 1000),
      ];
    });

    expect(noted).toStrictEqual([]);
    expect(read.map((each) => (each instanceof Date ? each.getTime() : each))).toStrictEqual([
      NEW_YEAR,
      NEW_YEAR,
    ]);
  });

  it('gives way to a fake clock of a test, and comes back after it', async () => {
    const watched = Date;
    vi.useFakeTimers();
    vi.setSystemTime(NEW_YEAR);

    const made = new Date();

    expect(Date.now()).toBe(NEW_YEAR);
    expect(made.getTime()).toBe(NEW_YEAR);
    expect(made).toBeInstanceOf(watched);
    expect(new Date(0).getTime()).toBe(0);
    // The fake's clock is read through none of the watch: a known limit of a test's fake clock.
    // eslint-disable-next-line unicorn/new-for-builtins -- the call itself, as code may write it
    await expect(timedBy(() => [new Date(), Date.now(), Date()])).resolves.toStrictEqual([]);

    vi.useRealTimers();

    expect(Date).toBe(watched);
    expect(new Date().constructor).toBe(watched);
    await expect(timedBy(() => new Date())).resolves.toStrictEqual(['new Date()']);
  });

  it('answers a test’s spy of `Date.now`, and the watch after it is restored', async () => {
    const watched = Date.now;
    vi.spyOn(Date, 'now').mockReturnValue(1234);

    expect(Date.now()).toBe(1234);
    expect(ownNow()).toBe(1234);

    vi.restoreAllMocks();

    expect(Date.now).toBe(watched);
    await expect(timedBy(() => Date.now())).resolves.toStrictEqual(['Date.now()']);
  });
});
