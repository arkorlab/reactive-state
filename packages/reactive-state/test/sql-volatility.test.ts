import { describe, expect, it, vi } from 'vitest';

import type { Plans } from '../src/sql/client-plans.ts';
import { sendingTo } from '../src/sql/client-writes.ts';
import { namesCalled, volatileOf } from '../src/sql/volatility.ts';

/**
 * What a statement says of the volatile functions of the application's own it calls: the names a
 * text calls, and the set of those the catalog holds, asked once for a generation of the schema.
 */

/** The order the names of a text are compared in. */
function byName(first: string, second: string): number {
  return first.localeCompare(second);
}

describe('the names a text calls', () => {
  it.each([
    ['select bump()', ['bump']],
    ['select public.bump(1)', ['bump']],
    ['select "Bump"()', ['Bump']],
    ['select count(*), lower(title) from tasks where id in (1, 2)', ['count', 'lower', 'in']],
    ['values (bump())', ['values', 'bump']],
    ['with r as (select bump()) select * from r', ['as', 'bump']],
    ['select a.b.c.fn ( 1 )', ['fn']],
    ['select 1', []],
    ['select name from tasks', []],
    ["select 'bump(' as note -- bump(\n, /* bump( */ 1", []],
    ['select $$ bump() $$', []],
    [String.raw`select U&"b\0075mp"()`, ['\0']],
  ])('is read: `%s`', (statement, names) => {
    expect([...namesCalled(statement)].toSorted(byName)).toStrictEqual([...names].toSorted(byName));
  });
});

/** The catalog's answer of `names`, as a `pg` or a PGlite connection gives it. */
function answer(...names: string[]) {
  return { rows: names.map((name) => ({ name })) };
}

/** The clients of one `plans` that stand at `generation`, whose connection answers `answered`. */
function clientAt(answered: () => unknown) {
  const state = { generation: 0 };
  const plans = { generation: () => state.generation } as unknown as Plans;
  const query = vi.fn(() => Promise.resolve(answered()));
  return {
    move: () => (state.generation += 1),
    plans,
    query,
    volatile: volatileOf(plans, { query }),
  };
}

/** A lookup begun at generation 0 that is held, and the answers of those asked after it. */
function movingAt(...later: (() => unknown)[]) {
  const held = Promise.withResolvers<unknown>();
  const answers: (() => unknown)[] = [() => held.promise, ...later];
  return { ...clientAt(() => answers.shift()?.()), release: held.resolve };
}

describe('the set of volatile functions', () => {
  it('is asked of the catalog once, whatever statements wait for it', async () => {
    const { query, volatile } = clientAt(() => answer('bump'));

    const calls = await Promise.all([
      volatile.calls('select bump()', true),
      volatile.calls('select count(*) from tasks', true),
      volatile.calls('select 1', true),
    ]);
    const after = volatile.calls('select bump()', true);

    expect(calls).toStrictEqual([true, false, false]);
    expect(after).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('is asked of no statement that calls nothing, before it is known', () => {
    const { query, volatile } = clientAt(() => answer('bump'));

    expect(volatile.calls('select 1', true)).toBe(false);
    expect(volatile.calls('select name from tasks', false)).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });

  it('is answered at once, of what calls anything, to a statement that cannot wait, and asked for', async () => {
    const { query, volatile } = clientAt(() => answer());

    expect(volatile.calls('select count(*) from tasks', false)).toBe(true);

    await vi.waitFor(() => {
      expect(query).toHaveBeenCalledTimes(1);
    });
    await vi.waitFor(() => {
      expect(volatile.calls('select count(*) from tasks', false)).toBe(false);
    });
  });

  it('holds a statement behind the one that is asking, though it calls nothing', async () => {
    const { volatile } = clientAt(() => answer('bump'));

    const first = volatile.calls('select bump()', true);
    const second = volatile.calls('select 1', true);

    expect(first).toBeInstanceOf(Promise);
    expect(second).toBeInstanceOf(Promise);
    await expect(Promise.all([first, second])).resolves.toStrictEqual([true, false]);
  });

  it('is asked again as the generation of the schema moves', async () => {
    let held = answer('bump');
    const { move, query, volatile } = clientAt(() => held);

    await expect(volatile.calls('select later()', true)).resolves.toBe(false);

    held = answer('bump', 'later');
    move();

    await expect(volatile.calls('select later()', true)).resolves.toBe(true);
    expect(query).toHaveBeenCalledTimes(2);
  });

  describe('asked while the generation of the schema moves', () => {
    it('is asked again for a statement that waited for a lookup begun before, which holds the names it knew', async () => {
      const { move, query, release, volatile } = movingAt(() => answer('bump', 'later'));
      const before = volatile.calls('select count(*) from tasks', true);
      move();
      const after = volatile.calls('select later()', true);

      release(answer('bump'));

      await expect(before).resolves.toBe(false);
      await expect(after).resolves.toBe(true);
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('is asked again for no statement that calls nothing, which no names change', async () => {
      const { move, query, release, volatile } = movingAt(() => answer('bump', 'later'));
      const before = volatile.calls('select bump()', true);
      move();
      const after = volatile.calls('select 1', true);

      release(answer('bump'));

      await expect(before).resolves.toBe(true);
      await expect(after).resolves.toBe(false);
      expect(query).toHaveBeenCalledTimes(1);
    });

    it('takes a statement for one that calls a function that writes where the lookup it asks again fails', async () => {
      const { move, release, volatile } = movingAt(() =>
        Promise.reject(new Error('The catalog was not answered.')),
      );
      const before = volatile.calls('select count(*) from tasks', true);
      move();
      const after = volatile.calls('select later()', true);

      release(answer('bump'));

      await expect(before).resolves.toBe(false);
      await expect(after).resolves.toBe(true);
    });
  });

  it.each([
    ['a failure', () => Promise.reject(new Error('The catalog was not answered.'))],
    ['an answer of no rows', () => ({})],
    ['a row of no name', () => ({ rows: [{ n: 1 }] })],
  ])(
    'is taken for one that holds every name where the catalog gave %s, and asked again',
    async (_what, given) => {
      const { query, volatile } = clientAt(given);

      await expect(volatile.calls('select count(*) from tasks', true)).resolves.toBe(true);
      expect(volatile.calls('select 1', true)).toBe(false);
      await expect(volatile.calls('select count(*) from tasks', true)).resolves.toBe(true);
      expect(query.mock.calls.length).toBeGreaterThanOrEqual(2);
    },
  );

  it('answers a statement that names a function by Unicode escapes as one that may write, where any is', async () => {
    const some = clientAt(() => answer('bump'));
    const none = clientAt(() => answer());

    await expect(some.volatile.calls(String.raw`select U&"b\0075mp"()`, true)).resolves.toBe(true);
    await expect(none.volatile.calls(String.raw`select U&"b\0075mp"()`, true)).resolves.toBe(false);
  });
});

describe('a statement that is no operation’s', () => {
  it('asks nothing of the functions, and is sent as it is', () => {
    const calls = vi.fn(() => true);
    const run = vi.fn(() => 'answered');

    const answered = sendingTo({ calls })('query', ['select bump()'], run);

    expect(answered).toBe('answered');
    expect(calls).not.toHaveBeenCalled();
  });
});
